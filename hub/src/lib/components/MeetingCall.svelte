<script lang="ts">
	import { onDestroy } from 'svelte';
	import { initials } from '$lib/ui';

	export type CallPeerSummary = {
		peerId: string;
		memberId: number;
		name: string;
		mic: boolean;
		cam: boolean;
		screen: boolean;
		hand: boolean;
	};

	type RemotePeer = CallPeerSummary & {
		stream: MediaStream | null;
		connectionState: string;
		speaking: boolean;
	};

	let {
		meetingId,
		meetingTitle,
		viewerName,
		initialPeers = [],
		open = $bindable(false),
		onCountChange
	}: {
		meetingId: number;
		meetingTitle: string;
		viewerName: string;
		initialPeers?: CallPeerSummary[];
		open?: boolean;
		onCountChange?: (count: number) => void;
	} = $props();

	const ICE_SERVERS: RTCIceServer[] = [
		{ urls: 'stun:stun.cloudflare.com:3478' },
		{ urls: 'stun:stun.l.google.com:19302' }
	];

	let stage = $state<'lobby' | 'connecting' | 'live'>('lobby');
	let expanded = $state(false);
	let micOn = $state(true);
	let camOn = $state(true);
	let screenOn = $state(false);
	let handRaised = $state(false);
	let localSpeaking = $state(false);
	let pinnedPeerId = $state<string | null>(null);
	let mediaError = $state('');
	let statusNote = $state('');
	let copiedLink = $state(false);

	let localStream = $state<MediaStream | null>(null);
	let cameraStream: MediaStream | null = null;
	let screenStream: MediaStream | null = null;
	let remotes = $state<RemotePeer[]>([]);

	let myPeerId = '';
	let ws: WebSocket | null = null;
	let pingTimer: ReturnType<typeof setInterval> | null = null;
	let speakTimer: ReturnType<typeof setInterval> | null = null;
	let audioCtx: AudioContext | null = null;
	const pcs = new Map<string, RTCPeerConnection>();
	const pendingIce = new Map<string, RTCIceCandidateInit[]>();
	const analysers = new Map<string, { analyser: AnalyserNode; data: Uint8Array<ArrayBuffer>; source: MediaStreamAudioSourceNode }>();

	const totalCount = $derived(stage === 'live' ? remotes.length + 1 : initialPeers.length);

	/** Svelte action to bind a MediaStream to a <video> element reactively. */
	function srcObject(node: HTMLVideoElement, stream: MediaStream | null) {
		node.srcObject = stream;
		return {
			update(next: MediaStream | null) {
				if (node.srcObject !== next) node.srcObject = next;
			},
			destroy() {
				node.srcObject = null;
			}
		};
	}

	async function startPreview() {
		mediaError = '';
		if (cameraStream) return;
		if (!navigator.mediaDevices?.getUserMedia) {
			camOn = false;
			micOn = false;
			mediaError = 'Camera/microphone unavailable in this browser. You can still join listen-only.';
			return;
		}
		try {
			cameraStream = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
				video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } }
			});
			localStream = cameraStream;
			syncLocalTrackStates();
		} catch {
			// Fallback to audio-only if camera failed or was denied.
			try {
				cameraStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
				camOn = false;
				localStream = cameraStream;
				syncLocalTrackStates();
				mediaError = 'Camera unavailable — joining with audio only.';
			} catch {
				camOn = false;
				micOn = false;
				localStream = null;
				mediaError = 'Mic & camera access denied — you can still join listen-only.';
			}
		}
	}

	function syncLocalTrackStates() {
		if (!cameraStream) return;
		for (const t of cameraStream.getAudioTracks()) t.enabled = micOn;
		for (const t of cameraStream.getVideoTracks()) t.enabled = camOn;
	}

	function attachSpeakingMonitor(key: string, stream: MediaStream | null) {
		detachSpeakingMonitor(key);
		if (!stream || stream.getAudioTracks().length === 0) return;
		try {
			if (!audioCtx) audioCtx = new AudioContext();
			if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
			const source = audioCtx.createMediaStreamSource(stream);
			const analyser = audioCtx.createAnalyser();
			analyser.fftSize = 256;
			source.connect(analyser);
			analysers.set(key, { analyser, data: new Uint8Array(analyser.frequencyBinCount), source });
		} catch {
			// AudioContext may be blocked until gesture; speaking ring is purely decorative.
		}
	}

	function detachSpeakingMonitor(key: string) {
		const entry = analysers.get(key);
		if (!entry) return;
		try {
			entry.source.disconnect();
		} catch {
			// Ignore disconnect errors.
		}
		analysers.delete(key);
	}

	function startSpeakingLoop() {
		if (speakTimer) return;
		speakTimer = setInterval(() => {
			for (const [key, { analyser, data }] of analysers) {
				analyser.getByteFrequencyData(data);
				let sum = 0;
				for (let i = 0; i < data.length; i++) sum += data[i];
				const avg = sum / data.length;
				const active = avg > 16;
				if (key === 'local') {
					localSpeaking = micOn && active;
				} else {
					const idx = remotes.findIndex((r) => r.peerId === key);
					if (idx !== -1 && remotes[idx].speaking !== (remotes[idx].mic && active)) {
						remotes[idx] = { ...remotes[idx], speaking: remotes[idx].mic && active };
					}
				}
			}
		}, 180);
	}

	function sendWs(payload: unknown) {
		if (ws && ws.readyState === WebSocket.OPEN) {
			ws.send(JSON.stringify(payload));
		}
	}

	function broadcastState() {
		sendWs({ type: 'state', mic: micOn, cam: camOn, screen: screenOn, hand: handRaised });
	}

	async function joinCall() {
		stage = 'connecting';
		statusNote = 'Connecting…';
		await startPreview();
		attachSpeakingMonitor('local', cameraStream);
		startSpeakingLoop();

		const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
		const qs = new URLSearchParams({ mic: micOn ? '1' : '0', cam: camOn ? '1' : '0' });
		const socket = new WebSocket(`${proto}//${location.host}/meetings/${meetingId}/call?${qs}`);
		ws = socket;

		socket.onopen = () => {
			stage = 'live';
			statusNote = '';
			onCountChange?.(remotes.length + 1);
			pingTimer = setInterval(() => sendWs({ type: 'ping' }), 25000);
		};

		socket.onmessage = async (event) => {
			let msg: any;
			try {
				msg = JSON.parse(String(event.data));
			} catch {
				return;
			}

			if (msg.type === 'welcome') {
				myPeerId = msg.peerId;
				const list = (msg.peers ?? []) as CallPeerSummary[];
				for (const peer of list) {
					upsertRemote(peer);
					await ensurePeerConnection(peer.peerId, myPeerId < peer.peerId);
				}
				onCountChange?.(remotes.length + 1);
				return;
			}

			if (msg.type === 'peer-joined' && msg.peer) {
				const peer = msg.peer as CallPeerSummary;
				upsertRemote(peer);
				onCountChange?.(remotes.length + 1);
				await ensurePeerConnection(peer.peerId, myPeerId < peer.peerId);
				return;
			}

			if (msg.type === 'peer-left' && msg.peerId) {
				removePeer(msg.peerId);
				onCountChange?.(remotes.length + 1);
				return;
			}

			if (msg.type === 'peer-state' && msg.peerId) {
				const idx = remotes.findIndex((r) => r.peerId === msg.peerId);
				if (idx !== -1) {
					const prevScreen = remotes[idx].screen;
					remotes[idx] = {
						...remotes[idx],
						mic: typeof msg.mic === 'boolean' ? msg.mic : remotes[idx].mic,
						cam: typeof msg.cam === 'boolean' ? msg.cam : remotes[idx].cam,
						screen: typeof msg.screen === 'boolean' ? msg.screen : remotes[idx].screen,
						hand: typeof msg.hand === 'boolean' ? msg.hand : remotes[idx].hand
					};
					if (!prevScreen && msg.screen) pinnedPeerId = msg.peerId;
					if (prevScreen && !msg.screen && pinnedPeerId === msg.peerId) pinnedPeerId = null;
				}
				return;
			}

			if (msg.type === 'offer' && msg.from && msg.sdp) {
				const pc = await ensurePeerConnection(msg.from, false);
				try {
					await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
					await flushPendingIce(msg.from, pc);
					const answer = await pc.createAnswer();
					await pc.setLocalDescription(answer);
					sendWs({ type: 'answer', to: msg.from, sdp: pc.localDescription });
				} catch {
					// Ignore transient negotiation race.
				}
				return;
			}

			if (msg.type === 'answer' && msg.from && msg.sdp) {
				const pc = pcs.get(msg.from);
				if (!pc) return;
				try {
					await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
					await flushPendingIce(msg.from, pc);
				} catch {
					// Ignore duplicate answer.
				}
				return;
			}

			if (msg.type === 'ice' && msg.from && msg.candidate) {
				const pc = pcs.get(msg.from);
				if (pc && pc.remoteDescription) {
					pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
				} else {
					const q = pendingIce.get(msg.from) ?? [];
					q.push(msg.candidate);
					pendingIce.set(msg.from, q);
				}
			}
		};

		socket.onerror = () => {
			statusNote = 'Connection error — try rejoining.';
		};

		socket.onclose = () => {
			if (stage === 'live' || stage === 'connecting') {
				statusNote = 'Disconnected from call.';
			}
		};
	}

	function upsertRemote(peer: CallPeerSummary) {
		if (remotes.some((r) => r.peerId === peer.peerId)) return;
		remotes = [...remotes, { ...peer, stream: null, connectionState: 'connecting', speaking: false }];
		if (peer.screen) pinnedPeerId = peer.peerId;
	}

	function activeVideoTrack(): MediaStreamTrack | null {
		if (screenOn && screenStream) return screenStream.getVideoTracks()[0] ?? null;
		return cameraStream?.getVideoTracks()[0] ?? null;
	}

	function activeAudioTrack(): MediaStreamTrack | null {
		return cameraStream?.getAudioTracks()[0] ?? null;
	}

	async function ensurePeerConnection(remotePeerId: string, initiateOffer: boolean): Promise<RTCPeerConnection> {
		let pc = pcs.get(remotePeerId);
		if (pc) return pc;

		pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
		pcs.set(remotePeerId, pc);

		const audioTrack = activeAudioTrack();
		const videoTrack = activeVideoTrack();
		const outboundStream = new MediaStream();
		if (audioTrack) outboundStream.addTrack(audioTrack);
		if (videoTrack) outboundStream.addTrack(videoTrack);

		if (audioTrack) pc.addTrack(audioTrack, outboundStream);
		else pc.addTransceiver('audio', { direction: 'recvonly' });

		if (videoTrack) pc.addTrack(videoTrack, outboundStream);
		else pc.addTransceiver('video', { direction: 'recvonly' });

		pc.onicecandidate = (e) => {
			if (e.candidate) sendWs({ type: 'ice', to: remotePeerId, candidate: e.candidate.toJSON() });
		};

		pc.ontrack = (e) => {
			const remoteStream = e.streams[0] ?? new MediaStream([e.track]);
			const idx = remotes.findIndex((r) => r.peerId === remotePeerId);
			if (idx !== -1) {
				remotes[idx] = { ...remotes[idx], stream: remoteStream };
			}
			if (e.track.kind === 'audio') attachSpeakingMonitor(remotePeerId, remoteStream);
		};

		pc.onconnectionstatechange = () => {
			const state = pc?.connectionState ?? 'closed';
			const idx = remotes.findIndex((r) => r.peerId === remotePeerId);
			if (idx !== -1) remotes[idx] = { ...remotes[idx], connectionState: state };
			if (state === 'failed' && pc && myPeerId < remotePeerId) {
				pc.createOffer({ iceRestart: true })
					.then((o) => pc!.setLocalDescription(o))
					.then(() => sendWs({ type: 'offer', to: remotePeerId, sdp: pc!.localDescription }))
					.catch(() => {});
			}
		};

		if (initiateOffer) {
			try {
				const offer = await pc.createOffer();
				await pc.setLocalDescription(offer);
				sendWs({ type: 'offer', to: remotePeerId, sdp: pc.localDescription });
			} catch {
				// Ignore transient error.
			}
		}

		return pc;
	}

	async function flushPendingIce(remotePeerId: string, pc: RTCPeerConnection) {
		const q = pendingIce.get(remotePeerId);
		if (!q?.length) return;
		pendingIce.delete(remotePeerId);
		for (const c of q) {
			await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
		}
	}

	function removePeer(remotePeerId: string) {
		const pc = pcs.get(remotePeerId);
		if (pc) {
			pc.close();
			pcs.delete(remotePeerId);
		}
		pendingIce.delete(remotePeerId);
		detachSpeakingMonitor(remotePeerId);
		remotes = remotes.filter((r) => r.peerId !== remotePeerId);
		if (pinnedPeerId === remotePeerId) pinnedPeerId = null;
	}

	async function replaceOutboundVideoTrack(nextTrack: MediaStreamTrack | null) {
		for (const [remotePeerId, pc] of pcs) {
			const sender = pc.getSenders().find((s) => s.track?.kind === 'video') ?? pc.getTransceivers().find((t) => t.receiver.track?.kind === 'video')?.sender;
			if (sender) {
				await sender.replaceTrack(nextTrack).catch(() => {});
			} else if (nextTrack) {
				const s = new MediaStream([nextTrack]);
				pc.addTrack(nextTrack, s);
				try {
					const offer = await pc.createOffer();
					await pc.setLocalDescription(offer);
					sendWs({ type: 'offer', to: remotePeerId, sdp: pc.localDescription });
				} catch {
					// Ignore renegotiation error.
				}
			}
		}
	}

	async function toggleMic() {
		micOn = !micOn;
		if (micOn && !cameraStream?.getAudioTracks().length && navigator.mediaDevices?.getUserMedia) {
			try {
				const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true });
				const track = audioOnly.getAudioTracks()[0];
				if (track) {
					if (!cameraStream) cameraStream = new MediaStream();
					cameraStream.addTrack(track);
					localStream = screenOn && screenStream ? screenStream : cameraStream;
					attachSpeakingMonitor('local', cameraStream);
					for (const [remotePeerId, pc] of pcs) {
						const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
						if (sender) await sender.replaceTrack(track).catch(() => {});
						else {
							pc.addTrack(track, cameraStream);
							const offer = await pc.createOffer();
							await pc.setLocalDescription(offer);
							sendWs({ type: 'offer', to: remotePeerId, sdp: pc.localDescription });
						}
					}
				}
			} catch {
				micOn = false;
				mediaError = 'Could not access microphone.';
				return;
			}
		}
		syncLocalTrackStates();
		if (stage === 'live') broadcastState();
	}

	async function toggleCam() {
		camOn = !camOn;
		if (camOn && !cameraStream?.getVideoTracks().length && navigator.mediaDevices?.getUserMedia) {
			try {
				const vidOnly = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
				const track = vidOnly.getVideoTracks()[0];
				if (track) {
					if (!cameraStream) cameraStream = new MediaStream();
					cameraStream.addTrack(track);
					if (!screenOn) {
						localStream = cameraStream;
						await replaceOutboundVideoTrack(track);
					}
				}
			} catch {
				camOn = false;
				mediaError = 'Could not access camera.';
				return;
			}
		}
		syncLocalTrackStates();
		if (stage === 'live') broadcastState();
	}

	async function toggleScreen() {
		if (screenOn) {
			await stopScreenShare();
			return;
		}
		if (!navigator.mediaDevices?.getDisplayMedia) {
			mediaError = 'Screen sharing is not supported in this browser.';
			return;
		}
		try {
			screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
			const screenTrack = screenStream.getVideoTracks()[0];
			if (!screenTrack) return;
			screenOn = true;
			localStream = screenStream;
			pinnedPeerId = 'local';
			screenTrack.onended = () => {
				stopScreenShare();
			};
			await replaceOutboundVideoTrack(screenTrack);
			broadcastState();
		} catch {
			// User cancelled picker.
		}
	}

	async function stopScreenShare() {
		if (!screenOn) return;
		screenOn = false;
		if (screenStream) {
			for (const t of screenStream.getTracks()) t.stop();
			screenStream = null;
		}
		localStream = cameraStream;
		if (pinnedPeerId === 'local') pinnedPeerId = null;
		await replaceOutboundVideoTrack(cameraStream?.getVideoTracks()[0] ?? null);
		broadcastState();
	}

	function toggleHand() {
		handRaised = !handRaised;
		if (stage === 'live') broadcastState();
	}

	async function copyInviteLink() {
		const link = `${location.origin}/meetings/${meetingId}?join=1`;
		try {
			await navigator.clipboard.writeText(link);
			copiedLink = true;
			setTimeout(() => (copiedLink = false), 1800);
		} catch {
			// Clipboard unavailable.
		}
	}

	function teardown() {
		if (pingTimer) {
			clearInterval(pingTimer);
			pingTimer = null;
		}
		if (speakTimer) {
			clearInterval(speakTimer);
			speakTimer = null;
		}
		if (ws) {
			try {
				ws.close(1000, 'Left call');
			} catch {
				// Ignore.
			}
			ws = null;
		}
		for (const pc of pcs.values()) pc.close();
		pcs.clear();
		pendingIce.clear();
		for (const k of [...analysers.keys()]) detachSpeakingMonitor(k);
		if (audioCtx) {
			audioCtx.close().catch(() => {});
			audioCtx = null;
		}
		if (screenStream) {
			for (const t of screenStream.getTracks()) t.stop();
			screenStream = null;
		}
		if (cameraStream) {
			for (const t of cameraStream.getTracks()) t.stop();
			cameraStream = null;
		}
		localStream = null;
		remotes = [];
		screenOn = false;
		handRaised = false;
		localSpeaking = false;
		pinnedPeerId = null;
		expanded = false;
		stage = 'lobby';
		statusNote = '';
	}

	function leaveCall() {
		const remaining = remotes.length;
		teardown();
		onCountChange?.(remaining);
		open = false;
	}

	$effect(() => {
		if (open && stage === 'lobby') {
			startPreview();
		}
		if (!open) {
			teardown();
		}
	});

	onDestroy(() => {
		teardown();
	});
</script>

<svelte:window onbeforeunload={() => teardown()} />

{#if open}
	<section class="call-shell" class:is-expanded={expanded} aria-label="Meeting video call">
		<header class="call-bar">
			<div class="call-bar-left">
				<span class="call-live-dot" class:is-live={stage === 'live'} aria-hidden="true"></span>
				<strong class="call-title">{meetingTitle}</strong>
				{#if stage === 'live'}
					<span class="call-pill">{totalCount} {totalCount === 1 ? 'person' : 'people'}</span>
				{:else if initialPeers.length}
					<span class="call-pill">{initialPeers.length} in call</span>
				{/if}
				{#if statusNote}
					<span class="hint" style="margin: 0;">{statusNote}</span>
				{/if}
			</div>
			<div class="call-bar-right">
				{#if stage === 'live'}
					<button type="button" class="btn small ghost" onclick={copyInviteLink}>
						{copiedLink ? 'Copied link' : 'Copy link'}
					</button>
					<button type="button" class="btn small ghost" onclick={() => (expanded = !expanded)}>
						{expanded ? 'Dock to page' : 'Expand'}
					</button>
				{:else}
					<button type="button" class="btn small ghost" onclick={leaveCall}>Close</button>
				{/if}
			</div>
		</header>

		{#if mediaError}
			<p class="call-warn">{mediaError}</p>
		{/if}

		{#if stage === 'lobby' || stage === 'connecting'}
			<div class="call-lobby">
				<div class="call-preview-tile">
					{#if localStream && camOn}
						<video class="call-video is-mirror" autoplay playsinline muted use:srcObject={localStream}></video>
					{:else}
						<div class="call-avatar-wrap">
							<span class="call-avatar">{initials(viewerName)}</span>
							<span class="hint" style="margin: 0;">Camera off</span>
						</div>
					{/if}
					<div class="call-preview-controls">
						<button type="button" class="call-ctrl" class:is-off={!micOn} onclick={toggleMic} aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}>
							{micOn ? 'Mic on' : 'Mic muted'}
						</button>
						<button type="button" class="call-ctrl" class:is-off={!camOn} onclick={toggleCam} aria-label={camOn ? 'Turn camera off' : 'Turn camera on'}>
							{camOn ? 'Cam on' : 'Cam off'}
						</button>
					</div>
				</div>
				<div class="call-lobby-info stack">
					<h3 style="margin: 0; font-size: 1.08rem;">Ready to join?</h3>
					{#if initialPeers.length}
						<p class="hint" style="margin: 0;">
							In the call: {initialPeers.map((p) => p.name).join(', ')}
						</p>
					{:else}
						<p class="hint" style="margin: 0;">No one else is in the call yet. You’ll be the first one here.</p>
					{/if}
					<p class="hint" style="margin: 0;">You can keep this call docked at the top while taking notes, checking off items, and logging decisions below.</p>
					<div class="row">
						<button type="button" class="btn primary" disabled={stage === 'connecting'} onclick={joinCall}>
							{stage === 'connecting' ? 'Joining…' : 'Join call'}
						</button>
						<button type="button" class="btn ghost" onclick={leaveCall}>Cancel</button>
					</div>
				</div>
			</div>
		{:else}
			{@const hasPin = pinnedPeerId !== null}
			{@const pinnedRemote = pinnedPeerId && pinnedPeerId !== 'local' ? remotes.find((r) => r.peerId === pinnedPeerId) ?? null : null}
			<div class="call-stage" class:has-pin={hasPin}>
				{#if hasPin}
					<div class="call-spotlight">
						{#if pinnedPeerId === 'local'}
							<div class="call-tile is-spotlight" class:is-speaking={localSpeaking}>
								{#if localStream && (camOn || screenOn)}
									<video class="call-video" class:is-mirror={!screenOn} autoplay playsinline muted use:srcObject={localStream}></video>
								{:else}
									<div class="call-avatar-wrap"><span class="call-avatar">{initials(viewerName)}</span></div>
								{/if}
								<div class="call-tile-bar">
									<span class="call-name">{viewerName} (You){screenOn ? ' · Screen' : ''}</span>
									<span class="call-badges">
										{#if handRaised}<span class="call-badge">✋</span>{/if}
										{#if !micOn}<span class="call-badge is-muted">Muted</span>{/if}
									</span>
								</div>
								<button type="button" class="call-pin-btn" onclick={() => (pinnedPeerId = null)}>Unpin</button>
							</div>
						{:else if pinnedRemote}
							<div class="call-tile is-spotlight" class:is-speaking={pinnedRemote.speaking}>
								{#if pinnedRemote.stream && (pinnedRemote.cam || pinnedRemote.screen)}
									<video class="call-video" autoplay playsinline use:srcObject={pinnedRemote.stream}></video>
								{:else}
									{#if pinnedRemote.stream}
										<video class="call-audio-only" autoplay playsinline use:srcObject={pinnedRemote.stream}></video>
									{/if}
									<div class="call-avatar-wrap"><span class="call-avatar">{initials(pinnedRemote.name)}</span></div>
								{/if}
								<div class="call-tile-bar">
									<span class="call-name">{pinnedRemote.name}{pinnedRemote.screen ? ' · Screen' : ''}</span>
									<span class="call-badges">
										{#if pinnedRemote.hand}<span class="call-badge">✋</span>{/if}
										{#if !pinnedRemote.mic}<span class="call-badge is-muted">Muted</span>{/if}
									</span>
								</div>
								<button type="button" class="call-pin-btn" onclick={() => (pinnedPeerId = null)}>Unpin</button>
							</div>
						{/if}
					</div>
				{/if}

				<div class="call-grid" class:is-strip={hasPin} data-count={Math.min(remotes.length + 1, 6)}>
					{#if pinnedPeerId !== 'local'}
						<div class="call-tile" class:is-speaking={localSpeaking}>
							{#if localStream && (camOn || screenOn)}
								<video class="call-video" class:is-mirror={!screenOn} autoplay playsinline muted use:srcObject={localStream}></video>
							{:else}
								<div class="call-avatar-wrap"><span class="call-avatar">{initials(viewerName)}</span></div>
							{/if}
							<div class="call-tile-bar">
								<span class="call-name">{viewerName} (You){screenOn ? ' · Screen' : ''}</span>
								<span class="call-badges">
									{#if handRaised}<span class="call-badge">✋</span>{/if}
									{#if !micOn}<span class="call-badge is-muted">Muted</span>{/if}
								</span>
							</div>
							<button type="button" class="call-pin-btn" onclick={() => (pinnedPeerId = 'local')}>Pin</button>
						</div>
					{/if}

					{#each remotes as r (r.peerId)}
						{#if pinnedPeerId !== r.peerId}
							<div class="call-tile" class:is-speaking={r.speaking}>
								{#if r.stream && (r.cam || r.screen)}
									<video class="call-video" autoplay playsinline use:srcObject={r.stream}></video>
								{:else}
									{#if r.stream}
										<video class="call-audio-only" autoplay playsinline use:srcObject={r.stream}></video>
									{/if}
									<div class="call-avatar-wrap"><span class="call-avatar">{initials(r.name)}</span></div>
								{/if}
								<div class="call-tile-bar">
									<span class="call-name">{r.name}{r.screen ? ' · Screen' : ''}</span>
									<span class="call-badges">
										{#if r.hand}<span class="call-badge">✋</span>{/if}
										{#if !r.mic}<span class="call-badge is-muted">Muted</span>{/if}
									</span>
								</div>
								<button type="button" class="call-pin-btn" onclick={() => (pinnedPeerId = r.peerId)}>Pin</button>
							</div>
						{/if}
					{/each}
				</div>
			</div>

			<footer class="call-controls">
				<button type="button" class="call-ctrl" class:is-off={!micOn} onclick={toggleMic}>
					{micOn ? 'Mute' : 'Unmute'}
				</button>
				<button type="button" class="call-ctrl" class:is-off={!camOn} onclick={toggleCam}>
					{camOn ? 'Stop video' : 'Start video'}
				</button>
				<button type="button" class="call-ctrl" class:is-active={screenOn} onclick={toggleScreen}>
					{screenOn ? 'Stop share' : 'Share screen'}
				</button>
				<button type="button" class="call-ctrl" class:is-active={handRaised} onclick={toggleHand}>
					{handRaised ? 'Lower hand ✋' : 'Raise hand ✋'}
				</button>
				<button type="button" class="call-ctrl is-leave" onclick={leaveCall}>Leave</button>
			</footer>
		{/if}
	</section>
{/if}

<style>
	.call-shell {
		background: #141211;
		border: 1px solid var(--line-strong);
		border-radius: 16px;
		overflow: hidden;
		margin-bottom: 24px;
		display: flex;
		flex-direction: column;
	}
	.call-shell.is-expanded {
		position: fixed;
		inset: 14px;
		z-index: 90;
		margin: 0;
		box-shadow: 0 24px 80px rgba(0, 0, 0, 0.72);
	}
	.call-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
		padding: 12px 16px;
		border-bottom: 1px solid var(--line);
		background: var(--surface);
	}
	.call-bar-left,
	.call-bar-right {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}
	.call-title {
		font-size: 0.94rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 340px;
	}
	.call-live-dot {
		width: 9px;
		height: 9px;
		border-radius: 999px;
		background: var(--muted);
		flex-shrink: 0;
	}
	.call-live-dot.is-live {
		background: #22c55e;
		box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.22);
	}
	.call-pill {
		font-size: 0.78rem;
		color: var(--muted);
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: 999px;
		padding: 2px 8px;
		white-space: nowrap;
	}
	.call-warn {
		margin: 0;
		padding: 8px 16px;
		font-size: 0.84rem;
		color: #fbbf24;
		background: rgba(251, 191, 36, 0.08);
		border-bottom: 1px solid var(--line);
	}
	.call-lobby {
		display: grid;
		grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
		gap: 20px;
		padding: 18px;
		align-items: center;
	}
	.call-preview-tile {
		position: relative;
		aspect-ratio: 16 / 9;
		background: #0d0c0b;
		border: 1px solid var(--line);
		border-radius: 12px;
		overflow: hidden;
	}
	.call-preview-controls {
		position: absolute;
		left: 12px;
		right: 12px;
		bottom: 12px;
		display: flex;
		justify-content: center;
		gap: 8px;
	}
	.call-lobby-info {
		gap: 10px;
	}
	.call-stage {
		flex: 1;
		min-height: 0;
		padding: 14px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		overflow-y: auto;
		overflow-x: hidden;
	}
	.call-spotlight {
		width: 100%;
	}
	.call-grid {
		display: grid;
		gap: 12px;
		grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
	}
	.call-grid[data-count='1'] {
		max-width: 680px;
		margin-inline: auto;
		width: 100%;
	}
	.call-grid.is-strip {
		grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
	}
	.call-tile {
		position: relative;
		aspect-ratio: 16 / 9;
		background: #0c0b0a;
		border: 1.5px solid var(--line);
		border-radius: 12px;
		overflow: hidden;
		transition: border-color 0.14s ease, box-shadow 0.14s ease;
	}
	.call-tile.is-spotlight {
		aspect-ratio: 16 / 9;
		max-height: 58vh;
		width: 100%;
	}
	.call-shell.is-expanded .call-tile.is-spotlight {
		max-height: 68vh;
	}
	.call-tile.is-speaking {
		border-color: #22c55e;
		box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.25);
	}
	.call-video {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.call-tile.is-spotlight .call-video {
		object-fit: contain;
		background: #080807;
	}
	.call-video.is-mirror {
		transform: scaleX(-1);
	}
	.call-audio-only {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
		pointer-events: none;
	}
	.call-avatar-wrap {
		width: 100%;
		height: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 8px;
	}
	.call-avatar {
		width: 58px;
		height: 58px;
		border-radius: 999px;
		background: var(--surface-3);
		color: var(--fg);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-weight: 700;
		font-size: 1.15rem;
		border: 1px solid var(--line-strong);
	}
	.call-tile-bar {
		position: absolute;
		left: 8px;
		right: 8px;
		bottom: 8px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		pointer-events: none;
	}
	.call-name {
		background: rgba(12, 11, 10, 0.78);
		color: #fff;
		font-size: 0.78rem;
		font-weight: 500;
		padding: 3px 8px;
		border-radius: 8px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 75%;
	}
	.call-badges {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.call-badge {
		background: rgba(12, 11, 10, 0.78);
		color: #fff;
		font-size: 0.72rem;
		padding: 2px 7px;
		border-radius: 8px;
		white-space: nowrap;
	}
	.call-badge.is-muted {
		color: #fca5a5;
	}
	.call-pin-btn {
		position: absolute;
		top: 8px;
		right: 8px;
		background: rgba(12, 11, 10, 0.78);
		color: #fff;
		border: 1px solid rgba(255, 255, 255, 0.16);
		border-radius: 8px;
		padding: 3px 8px;
		font-size: 0.75rem;
		cursor: pointer;
		opacity: 0;
		transition: opacity 0.14s ease;
	}
	.call-tile:hover .call-pin-btn,
	.call-tile:focus-within .call-pin-btn {
		opacity: 1;
	}
	.call-controls {
		display: flex;
		align-items: center;
		justify-content: center;
		flex-wrap: wrap;
		gap: 8px;
		padding: 12px 16px;
		border-top: 1px solid var(--line);
		background: var(--surface);
	}
	.call-ctrl {
		border: 1px solid var(--line-strong);
		background: var(--surface-2);
		color: var(--fg);
		font: 500 0.86rem/1 var(--sans);
		padding: 9px 14px;
		border-radius: 999px;
		cursor: pointer;
		white-space: nowrap;
		transition: background-color 0.12s, border-color 0.12s, color 0.12s;
	}
	.call-ctrl:hover {
		background: var(--surface-3);
	}
	.call-ctrl.is-off {
		background: rgba(239, 68, 68, 0.15);
		border-color: rgba(239, 68, 68, 0.4);
		color: #fca5a5;
	}
	.call-ctrl.is-active {
		background: rgba(34, 197, 94, 0.18);
		border-color: rgba(34, 197, 94, 0.45);
		color: #86efac;
	}
	.call-ctrl.is-leave {
		background: var(--accent);
		border-color: var(--accent);
		color: #fff;
	}
	.call-ctrl.is-leave:hover {
		filter: brightness(1.08);
	}
	@media (max-width: 720px) {
		.call-lobby {
			grid-template-columns: minmax(0, 1fr);
		}
		.call-title {
			max-width: 180px;
		}
		.call-pin-btn {
			opacity: 1;
		}
	}
</style>
