<script lang="ts">
	import { onDestroy } from 'svelte';
	import { initials } from '$lib/ui';

	export type CallPeerSummary = { peerId: string; memberId: number; name: string; mic: boolean; cam: boolean; screen: boolean; hand: boolean };
	type RemotePeer = CallPeerSummary & { stream: MediaStream | null; connectionState: string; speaking: boolean };
	type TileData = { id: string; name: string; stream: MediaStream | null; showVideo: boolean; mirror: boolean; muted: boolean; speaking: boolean; hand: boolean; mic: boolean; screen: boolean };

	let {
		meetingId, meetingTitle, viewerName, initialPeers = [], open = $bindable(false), onCountChange
	}: { meetingId: number; meetingTitle: string; viewerName: string; initialPeers?: CallPeerSummary[]; open?: boolean; onCountChange?: (count: number) => void } = $props();

	const ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }];

	let stage = $state<'lobby' | 'connecting' | 'live'>('lobby');
	let expanded = $state(false), micOn = $state(true), camOn = $state(true), screenOn = $state(false), handRaised = $state(false);
	let localSpeaking = $state(false), pinnedPeerId = $state<string | null>(null);
	let mediaError = $state(''), statusNote = $state(''), copiedLink = $state(false);
	let localStream = $state<MediaStream | null>(null), remotes = $state<RemotePeer[]>([]);
	let cameraStream: MediaStream | null = null, screenStream: MediaStream | null = null, myPeerId = '', ws: WebSocket | null = null;
	let pingTimer: ReturnType<typeof setInterval> | null = null, speakTimer: ReturnType<typeof setInterval> | null = null, audioCtx: AudioContext | null = null;
	const pcs = new Map<string, RTCPeerConnection>();
	const pendingIce = new Map<string, RTCIceCandidateInit[]>();
	const analysers = new Map<string, { analyser: AnalyserNode; data: Uint8Array<ArrayBuffer>; source: MediaStreamAudioSourceNode }>();

	const totalCount = $derived(stage === 'live' ? remotes.length + 1 : initialPeers.length);
	const allTiles = $derived.by((): TileData[] => [
		{ id: 'local', name: `${viewerName} (You)`, stream: localStream, showVideo: !!(localStream && (camOn || screenOn)), mirror: !screenOn, muted: true, speaking: localSpeaking, hand: handRaised, mic: micOn, screen: screenOn },
		...remotes.map((r) => ({ id: r.peerId, name: r.name, stream: r.stream, showVideo: !!(r.stream && (r.cam || r.screen)), mirror: false, muted: false, speaking: r.speaking, hand: r.hand, mic: r.mic, screen: r.screen }))
	]);

	function srcObject(node: HTMLVideoElement, stream: MediaStream | null) {
		node.srcObject = stream;
		return { update(next: MediaStream | null) { if (node.srcObject !== next) node.srcObject = next; }, destroy() { node.srcObject = null; } };
	}

	const syncTracks = () => {
		if (!cameraStream) return;
		cameraStream.getAudioTracks().forEach((t) => (t.enabled = micOn));
		cameraStream.getVideoTracks().forEach((t) => (t.enabled = camOn));
	};
	const sendWs = (payload: unknown) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(payload));
	const broadcastState = () => sendWs({ type: 'state', mic: micOn, cam: camOn, screen: screenOn, hand: handRaised });

	async function startPreview() {
		mediaError = '';
		if (cameraStream) return;
		if (!navigator.mediaDevices?.getUserMedia) return ((camOn = micOn = false), (mediaError = 'Camera/mic unavailable. You can join listen-only.'));
		try {
			cameraStream = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
				video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } }
			});
			localStream = cameraStream;
			syncTracks();
		} catch {
			try {
				cameraStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
				camOn = false;
				localStream = cameraStream;
				syncTracks();
				mediaError = 'Camera unavailable — audio only.';
			} catch {
				camOn = micOn = false;
				localStream = null;
				mediaError = 'Mic & camera denied — listen-only.';
			}
		}
	}

	function detachSpeakingMonitor(key: string) {
		const entry = analysers.get(key);
		if (!entry) return;
		try { entry.source.disconnect(); } catch {}
		analysers.delete(key);
	}

	function attachSpeakingMonitor(key: string, stream: MediaStream | null) {
		detachSpeakingMonitor(key);
		if (!stream?.getAudioTracks().length) return;
		try {
			audioCtx ??= new AudioContext();
			if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
			const source = audioCtx.createMediaStreamSource(stream), analyser = audioCtx.createAnalyser();
			analyser.fftSize = 256;
			source.connect(analyser);
			analysers.set(key, { analyser, data: new Uint8Array(analyser.frequencyBinCount), source });
		} catch {}
	}

	function startSpeakingLoop() {
		if (speakTimer) return;
		speakTimer = setInterval(() => {
			for (const [key, { analyser, data }] of analysers) {
				analyser.getByteFrequencyData(data);
				let sum = 0;
				for (let i = 0; i < data.length; i++) sum += data[i];
				const active = sum / data.length > 16;
				if (key === 'local') localSpeaking = micOn && active;
				else {
					const i = remotes.findIndex((r) => r.peerId === key);
					if (i !== -1 && remotes[i].speaking !== (remotes[i].mic && active)) remotes[i] = { ...remotes[i], speaking: remotes[i].mic && active };
				}
			}
		}, 180);
	}

	async function sendOffer(remotePeerId: string, pc: RTCPeerConnection, opts?: RTCOfferOptions) {
		try {
			await pc.setLocalDescription(await pc.createOffer(opts));
			sendWs({ type: 'offer', to: remotePeerId, sdp: pc.localDescription });
		} catch {}
	}

	async function flushPendingIce(remotePeerId: string, pc: RTCPeerConnection) {
		const q = pendingIce.get(remotePeerId);
		if (!q?.length) return;
		pendingIce.delete(remotePeerId);
		for (const c of q) await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
	}

	function upsertRemote(peer: CallPeerSummary) {
		if (remotes.some((r) => r.peerId === peer.peerId)) return;
		remotes = [...remotes, { ...peer, stream: null, connectionState: 'connecting', speaking: false }];
		if (peer.screen) pinnedPeerId = peer.peerId;
	}

	function removePeer(id: string) {
		pcs.get(id)?.close();
		pcs.delete(id);
		pendingIce.delete(id);
		detachSpeakingMonitor(id);
		remotes = remotes.filter((r) => r.peerId !== id);
		if (pinnedPeerId === id) pinnedPeerId = null;
	}

	async function ensurePeerConnection(remotePeerId: string, initiateOffer: boolean) {
		let pc = pcs.get(remotePeerId);
		if (pc) return pc;
		pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
		pcs.set(remotePeerId, pc);
		const audioTrack = cameraStream?.getAudioTracks()[0] ?? null;
		const videoTrack = (screenOn && screenStream ? screenStream.getVideoTracks()[0] : cameraStream?.getVideoTracks()[0]) ?? null;
		const out = new MediaStream();
		if (audioTrack) (out.addTrack(audioTrack), pc.addTrack(audioTrack, out));
		else pc.addTransceiver('audio', { direction: 'recvonly' });
		if (videoTrack) (out.addTrack(videoTrack), pc.addTrack(videoTrack, out));
		else pc.addTransceiver('video', { direction: 'recvonly' });

		pc.onicecandidate = (e) => e.candidate && sendWs({ type: 'ice', to: remotePeerId, candidate: e.candidate.toJSON() });
		pc.ontrack = (e) => {
			const stream = e.streams[0] ?? new MediaStream([e.track]);
			const i = remotes.findIndex((r) => r.peerId === remotePeerId);
			if (i !== -1) remotes[i] = { ...remotes[i], stream };
			if (e.track.kind === 'audio') attachSpeakingMonitor(remotePeerId, stream);
		};
		pc.onconnectionstatechange = () => {
			const state = pc?.connectionState ?? 'closed', i = remotes.findIndex((r) => r.peerId === remotePeerId);
			if (i !== -1) remotes[i] = { ...remotes[i], connectionState: state };
			if (state === 'failed' && pc && myPeerId < remotePeerId) sendOffer(remotePeerId, pc, { iceRestart: true });
		};
		if (initiateOffer) await sendOffer(remotePeerId, pc);
		return pc;
	}

	async function joinCall() {
		stage = 'connecting';
		statusNote = 'Connecting…';
		await startPreview();
		attachSpeakingMonitor('local', cameraStream);
		startSpeakingLoop();

		const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
		const socket = new WebSocket(`${proto}//${location.host}/meetings/${meetingId}/call?mic=${micOn ? 1 : 0}&cam=${camOn ? 1 : 0}`);
		ws = socket;
		socket.onopen = () => {
			stage = 'live';
			statusNote = '';
			onCountChange?.(remotes.length + 1);
			pingTimer = setInterval(() => sendWs({ type: 'ping' }), 25000);
		};
		socket.onmessage = async (event) => {
			let msg: any;
			try { msg = JSON.parse(String(event.data)); } catch { return; }
			if (msg.type === 'welcome') {
				myPeerId = msg.peerId;
				for (const peer of (msg.peers ?? []) as CallPeerSummary[]) {
					upsertRemote(peer);
					await ensurePeerConnection(peer.peerId, myPeerId < peer.peerId);
				}
				onCountChange?.(remotes.length + 1);
			} else if (msg.type === 'peer-joined' && msg.peer) {
				upsertRemote(msg.peer);
				onCountChange?.(remotes.length + 1);
				await ensurePeerConnection(msg.peer.peerId, myPeerId < msg.peer.peerId);
			} else if (msg.type === 'peer-left' && msg.peerId) {
				removePeer(msg.peerId);
				onCountChange?.(remotes.length + 1);
			} else if (msg.type === 'peer-state' && msg.peerId) {
				const i = remotes.findIndex((r) => r.peerId === msg.peerId);
				if (i !== -1) {
					const prevScreen = remotes[i].screen;
					remotes[i] = {
						...remotes[i],
						mic: typeof msg.mic === 'boolean' ? msg.mic : remotes[i].mic,
						cam: typeof msg.cam === 'boolean' ? msg.cam : remotes[i].cam,
						screen: typeof msg.screen === 'boolean' ? msg.screen : remotes[i].screen,
						hand: typeof msg.hand === 'boolean' ? msg.hand : remotes[i].hand
					};
					if (!prevScreen && msg.screen) pinnedPeerId = msg.peerId;
					if (prevScreen && !msg.screen && pinnedPeerId === msg.peerId) pinnedPeerId = null;
				}
			} else if (msg.type === 'offer' && msg.from && msg.sdp) {
				const pc = await ensurePeerConnection(msg.from, false);
				try {
					await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
					await flushPendingIce(msg.from, pc);
					await pc.setLocalDescription(await pc.createAnswer());
					sendWs({ type: 'answer', to: msg.from, sdp: pc.localDescription });
				} catch {}
			} else if (msg.type === 'answer' && msg.from && msg.sdp) {
				const pc = pcs.get(msg.from);
				if (pc) try { await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp)); await flushPendingIce(msg.from, pc); } catch {}
			} else if (msg.type === 'ice' && msg.from && msg.candidate) {
				const pc = pcs.get(msg.from);
				if (pc?.remoteDescription) pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
				else pendingIce.set(msg.from, [...(pendingIce.get(msg.from) ?? []), msg.candidate]);
			}
		};
		socket.onerror = () => (statusNote = 'Connection error — try rejoining.');
		socket.onclose = () => { if (stage === 'live' || stage === 'connecting') statusNote = 'Disconnected.'; };
	}

	async function replaceTrack(kind: 'audio' | 'video', nextTrack: MediaStreamTrack | null, stream?: MediaStream) {
		for (const [remotePeerId, pc] of pcs) {
			const sender = pc.getSenders().find((s) => s.track?.kind === kind) ?? (kind === 'video' ? pc.getTransceivers().find((t) => t.receiver.track?.kind === 'video')?.sender : undefined);
			if (sender) await sender.replaceTrack(nextTrack).catch(() => {});
			else if (nextTrack) {
				pc.addTrack(nextTrack, stream ?? new MediaStream([nextTrack]));
				await sendOffer(remotePeerId, pc);
			}
		}
	}

	async function toggleTrack(kind: 'audio' | 'video') {
		const isAudio = kind === 'audio';
		const enabling = isAudio ? (micOn = !micOn) : (camOn = !camOn);
		const hasTrack = isAudio ? !!cameraStream?.getAudioTracks().length : !!cameraStream?.getVideoTracks().length;
		if (enabling && !hasTrack && navigator.mediaDevices?.getUserMedia) {
			try {
				const s = await navigator.mediaDevices.getUserMedia(isAudio ? { audio: true } : { video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
				const track = isAudio ? s.getAudioTracks()[0] : s.getVideoTracks()[0];
				if (track) {
					cameraStream ??= new MediaStream();
					cameraStream.addTrack(track);
					if (isAudio) {
						localStream = screenOn && screenStream ? screenStream : cameraStream;
						attachSpeakingMonitor('local', cameraStream);
						await replaceTrack('audio', track, cameraStream);
					} else if (!screenOn) {
						localStream = cameraStream;
						await replaceTrack('video', track);
					}
				}
			} catch {
				isAudio ? (micOn = false) : (camOn = false);
				return void (mediaError = `Could not access ${isAudio ? 'microphone' : 'camera'}.`);
			}
		}
		syncTracks();
		if (stage === 'live') broadcastState();
	}

	async function stopScreenShare() {
		if (!screenOn) return;
		screenOn = false;
		screenStream?.getTracks().forEach((t) => t.stop());
		screenStream = null;
		localStream = cameraStream;
		if (pinnedPeerId === 'local') pinnedPeerId = null;
		await replaceTrack('video', cameraStream?.getVideoTracks()[0] ?? null);
		broadcastState();
	}

	async function toggleScreen() {
		if (screenOn) return stopScreenShare();
		if (!navigator.mediaDevices?.getDisplayMedia) return void (mediaError = 'Screen sharing unsupported.');
		try {
			screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
			const track = screenStream.getVideoTracks()[0];
			if (!track) return;
			screenOn = true;
			localStream = screenStream;
			pinnedPeerId = 'local';
			track.onended = () => stopScreenShare();
			await replaceTrack('video', track);
			broadcastState();
		} catch {}
	}

	function teardown() {
		if (pingTimer) (clearInterval(pingTimer), (pingTimer = null));
		if (speakTimer) (clearInterval(speakTimer), (speakTimer = null));
		try { ws?.close(1000, 'Left call'); } catch {}
		ws = null;
		pcs.forEach((pc) => pc.close());
		pcs.clear();
		pendingIce.clear();
		for (const k of [...analysers.keys()]) detachSpeakingMonitor(k);
		audioCtx?.close().catch(() => {});
		audioCtx = null;
		screenStream?.getTracks().forEach((t) => t.stop());
		cameraStream?.getTracks().forEach((t) => t.stop());
		screenStream = cameraStream = localStream = null;
		remotes = [];
		screenOn = handRaised = localSpeaking = expanded = false;
		pinnedPeerId = null;
		stage = 'lobby';
		statusNote = '';
	}

	function leaveCall() {
		const remaining = remotes.length;
		teardown();
		onCountChange?.(remaining);
		open = false;
	}

	$effect(() => { if (open && stage === 'lobby') startPreview(); if (!open) teardown(); });
	onDestroy(teardown);
</script>

<svelte:window onbeforeunload={teardown} />

{#snippet callTile(t: TileData, spotlight: boolean)}
	<div class="call-tile" class:is-spotlight={spotlight} class:is-speaking={t.speaking}>
		{#if t.showVideo}
			<video class="call-video" class:is-mirror={t.mirror} autoplay playsinline muted={t.muted} use:srcObject={t.stream}></video>
		{:else}
			{#if t.stream && !t.muted}<video class="call-audio-only" autoplay playsinline use:srcObject={t.stream}></video>{/if}
			<div class="call-avatar-wrap"><span class="call-avatar">{initials(t.name)}</span></div>
		{/if}
		<div class="call-tile-bar">
			<span class="call-name">{t.name}{t.screen ? ' · Screen' : ''}</span>
			<span class="call-badges">
				{#if t.hand}<span class="call-badge">Hand</span>{/if}
				{#if !t.mic}<span class="call-badge is-muted">Muted</span>{/if}
			</span>
		</div>
		<button type="button" class="call-pin-btn" onclick={() => (pinnedPeerId = spotlight ? null : t.id)}>{spotlight ? 'Unpin' : 'Pin'}</button>
	</div>
{/snippet}

{#if open}
	<section class="call-shell" class:is-expanded={expanded} aria-label="Meeting video call">
		<header class="call-bar">
			<div class="call-bar-left">
				<span class="call-live-dot" class:is-live={stage === 'live'} aria-hidden="true"></span>
				<strong class="call-title">{meetingTitle}</strong>
				{#if stage === 'live'}<span class="call-pill">{totalCount} {totalCount === 1 ? 'person' : 'people'}</span>
				{:else if initialPeers.length}<span class="call-pill">{initialPeers.length} in call</span>{/if}
				{#if statusNote}<span class="hint" style="margin:0;">{statusNote}</span>{/if}
			</div>
			<div class="call-bar-right">
				{#if stage === 'live'}
					<button type="button" class="btn small ghost" onclick={async () => { try { await navigator.clipboard.writeText(`${location.origin}/meetings/${meetingId}?join=1`); copiedLink = true; setTimeout(() => (copiedLink = false), 1800); } catch {} }}>{copiedLink ? 'Copied' : 'Copy link'}</button>
					<button type="button" class="btn small ghost" onclick={() => (expanded = !expanded)}>{expanded ? 'Dock' : 'Expand'}</button>
				{:else}
					<button type="button" class="btn small ghost" onclick={leaveCall}>Close</button>
				{/if}
			</div>
		</header>

		{#if mediaError}<p class="call-warn">{mediaError}</p>{/if}

		{#if stage !== 'live'}
			<div class="call-lobby">
				<div class="call-preview-tile">
					{#if localStream && camOn}
						<video class="call-video is-mirror" autoplay playsinline muted use:srcObject={localStream}></video>
					{:else}
						<div class="call-avatar-wrap"><span class="call-avatar">{initials(viewerName)}</span><span class="hint" style="margin:0;">Camera off</span></div>
					{/if}
					<div class="call-preview-controls">
						<button type="button" class="call-ctrl" class:is-off={!micOn} onclick={() => toggleTrack('audio')}>{micOn ? 'Mic on' : 'Mic muted'}</button>
						<button type="button" class="call-ctrl" class:is-off={!camOn} onclick={() => toggleTrack('video')}>{camOn ? 'Cam on' : 'Cam off'}</button>
					</div>
				</div>
				<div class="stack" style="gap:10px;">
					<h3 style="margin:0;">Ready to join?</h3>
					<p class="hint" style="margin:0;">{initialPeers.length ? `In call: ${initialPeers.map((p) => p.name).join(', ')}` : 'No one else in the call yet.'}</p>
					<div class="row">
						<button type="button" class="btn primary" disabled={stage === 'connecting'} onclick={joinCall}>{stage === 'connecting' ? 'Joining…' : 'Join call'}</button>
						<button type="button" class="btn ghost" onclick={leaveCall}>Cancel</button>
					</div>
				</div>
			</div>
		{:else}
			{@const spotlightTile = pinnedPeerId ? allTiles.find((t) => t.id === pinnedPeerId) ?? null : null}
			{@const gridTiles = spotlightTile ? allTiles.filter((t) => t.id !== spotlightTile.id) : allTiles}
			<div class="call-stage">
				{#if spotlightTile}{@render callTile(spotlightTile, true)}{/if}
				<div class="call-grid" class:is-strip={!!spotlightTile} data-count={Math.min(allTiles.length, 6)}>
					{#each gridTiles as t (t.id)}{@render callTile(t, false)}{/each}
				</div>
			</div>
			<footer class="call-controls">
				<button type="button" class="call-ctrl" class:is-off={!micOn} onclick={() => toggleTrack('audio')}>{micOn ? 'Mute' : 'Unmute'}</button>
				<button type="button" class="call-ctrl" class:is-off={!camOn} onclick={() => toggleTrack('video')}>{camOn ? 'Stop video' : 'Start video'}</button>
				<button type="button" class="call-ctrl" class:is-active={screenOn} onclick={toggleScreen}>{screenOn ? 'Stop share' : 'Share screen'}</button>
				<button type="button" class="call-ctrl" class:is-active={handRaised} onclick={() => ((handRaised = !handRaised), broadcastState())}>{handRaised ? 'Lower hand' : 'Raise hand'}</button>
				<button type="button" class="call-ctrl is-leave" onclick={leaveCall}>Leave</button>
			</footer>
		{/if}
	</section>
{/if}

<style>
	.call-shell { background: #141211; border: 1px solid var(--line-strong); border-radius: 16px; overflow: hidden; margin-bottom: 24px; display: flex; flex-direction: column; }
	.call-shell.is-expanded { position: fixed; inset: 14px; z-index: 90; margin: 0; box-shadow: 0 24px 80px rgba(0, 0, 0, 0.72); }
	.call-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 12px 16px; border-bottom: 1px solid var(--line); background: var(--surface); }
	.call-bar-left, .call-bar-right { display: flex; align-items: center; gap: 10px; min-width: 0; }
	.call-title { font-size: 0.94rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 340px; }
	.call-live-dot { width: 9px; height: 9px; border-radius: 999px; background: var(--muted); flex-shrink: 0; }
	.call-live-dot.is-live { background: #22c55e; box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.22); }
	.call-pill { font-size: 0.78rem; color: var(--muted); background: var(--bg); border: 1px solid var(--line); border-radius: 999px; padding: 2px 8px; }
	.call-warn { margin: 0; padding: 8px 16px; font-size: 0.84rem; color: #fbbf24; background: rgba(251, 191, 36, 0.08); border-bottom: 1px solid var(--line); }
	.call-lobby { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 20px; padding: 18px; align-items: center; }
	.call-preview-tile, .call-tile { position: relative; aspect-ratio: 16 / 9; background: #0c0b0a; border: 1.5px solid var(--line); border-radius: 12px; overflow: hidden; }
	.call-preview-controls { position: absolute; left: 12px; right: 12px; bottom: 12px; display: flex; justify-content: center; gap: 8px; }
	.call-stage { flex: 1; min-height: 0; padding: 14px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; }
	.call-grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
	.call-grid[data-count='1'] { max-width: 680px; margin-inline: auto; width: 100%; }
	.call-grid.is-strip { grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); }
	.call-tile.is-spotlight { max-height: 58vh; width: 100%; }
	.call-shell.is-expanded .call-tile.is-spotlight { max-height: 68vh; }
	.call-tile.is-speaking { border-color: #22c55e; box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.25); }
	.call-video { width: 100%; height: 100%; object-fit: cover; display: block; }
	.call-tile.is-spotlight .call-video { object-fit: contain; background: #080807; }
	.call-video.is-mirror { transform: scaleX(-1); }
	.call-audio-only { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
	.call-avatar-wrap { width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; }
	.call-avatar { width: 58px; height: 58px; border-radius: 999px; background: var(--surface-3); color: var(--fg); display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-size: 1.15rem; border: 1px solid var(--line-strong); }
	.call-tile-bar { position: absolute; left: 8px; right: 8px; bottom: 8px; display: flex; align-items: center; justify-content: space-between; gap: 6px; pointer-events: none; }
	.call-name, .call-badge { background: rgba(12, 11, 10, 0.78); color: #fff; font-size: 0.76rem; padding: 3px 8px; border-radius: 8px; white-space: nowrap; }
	.call-name { overflow: hidden; text-overflow: ellipsis; max-width: 75%; }
	.call-badges { display: flex; gap: 4px; }
	.call-badge.is-muted { color: #fca5a5; }
	.call-pin-btn { position: absolute; top: 8px; right: 8px; background: rgba(12, 11, 10, 0.78); color: #fff; border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 8px; padding: 3px 8px; font-size: 0.75rem; cursor: pointer; opacity: 0; }
	.call-tile:hover .call-pin-btn, .call-tile:focus-within .call-pin-btn { opacity: 1; }
	.call-controls { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--line); background: var(--surface); }
	.call-ctrl { border: 1px solid var(--line-strong); background: var(--surface-2); color: var(--fg); font: 500 0.86rem/1 var(--sans); padding: 9px 14px; border-radius: 999px; cursor: pointer; }
	.call-ctrl.is-off { background: rgba(239, 68, 68, 0.15); border-color: rgba(239, 68, 68, 0.4); color: #fca5a5; }
	.call-ctrl.is-active { background: rgba(34, 197, 94, 0.18); border-color: rgba(34, 197, 94, 0.45); color: #86efac; }
	.call-ctrl.is-leave { background: var(--accent); border-color: var(--accent); color: #fff; }
	@media (max-width: 720px) {
		.call-lobby { grid-template-columns: 1fr; }
		.call-title { max-width: 180px; }
		.call-pin-btn { opacity: 1; }
	}
</style>
