<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { formatCountdown, type LiveTimerState, type MeetingLiveSnapshot } from '$lib/meetings';

	let {
		meetingId, initialState, inPresent = false, activeTimerVisibleInAgenda = false, onLiveStateChange
	}: {
		meetingId: number;
		initialState: MeetingLiveSnapshot;
		inPresent?: boolean;
		activeTimerVisibleInAgenda?: boolean;
		onLiveStateChange?: (state: { snap: MeetingLiveSnapshot; timer: LiveTimerState; remainingSec: number; canManage: boolean }) => void;
	} = $props();

	let snap = $state<MeetingLiveSnapshot>({
		serverNow: '', canManage: false,
		timer: { label: '', durationSec: 0, endsAt: '', remainingSec: 0, running: false, expired: false },
		activeRound: null, recentRounds: []
	});
	let clockOffsetMs = $state(0), nowMs = $state(Date.now()), busy = $state(false), errMsg = $state('');
	let launcherOpen = $state(false), customMinutes = $state(5), timerLabelDraft = $state('');
	let lastChimedEndsAt = '', hydratedMeetingId = $state(0);

	function applySnapshot(next: MeetingLiveSnapshot) {
		snap = next;
		const serverMs = Date.parse(next.serverNow);
		if (Number.isFinite(serverMs)) clockOffsetMs = serverMs - Date.now();
	}

	$effect(() => {
		if (meetingId !== hydratedMeetingId && initialState) {
			hydratedMeetingId = meetingId;
			applySnapshot(initialState);
		}
	});

	const canManage = $derived(snap.canManage);
	const timer = $derived(snap.timer);
	const hasTimer = $derived(timer.durationSec > 0 || !!timer.endsAt || timer.remainingSec > 0);
	const liveRemainingSec = $derived.by(() => {
		if (!hasTimer) return 0;
		if (timer.running && timer.endsAt) {
			const endMs = Date.parse(timer.endsAt);
			if (Number.isFinite(endMs)) return Math.max(0, Math.ceil((endMs - (nowMs + clockOffsetMs)) / 1000));
		}
		return Math.max(0, timer.remainingSec);
	});
	const timerExpired = $derived(hasTimer && liveRemainingSec === 0 && (timer.expired || timer.running));
	const timerWarning = $derived(hasTimer && liveRemainingSec > 0 && liveRemainingSec <= 30 && timer.running);

	$effect(() => { onLiveStateChange?.({ snap, timer, remainingSec: liveRemainingSec, canManage }); });

	function playChime() {
		if (typeof window === 'undefined') return;
		try {
			const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
			if (!Ctx) return;
			const ctx = new Ctx();
			const beep = (freq: number, start: number, dur: number) => {
				const osc = ctx.createOscillator(), gain = ctx.createGain();
				osc.frequency.value = freq;
				gain.gain.setValueAtTime(0.001, start);
				gain.gain.exponentialRampToValueAtTime(0.09, start + 0.02);
				gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
				osc.connect(gain);
				gain.connect(ctx.destination);
				osc.start(start);
				osc.stop(start + dur + 0.02);
			};
			beep(587.33, ctx.currentTime, 0.22);
			beep(880, ctx.currentTime + 0.24, 0.32);
			setTimeout(() => ctx.close().catch(() => {}), 800);
		} catch {}
	}

	$effect(() => {
		if (timerExpired && timer.endsAt && timer.endsAt !== lastChimedEndsAt && (inPresent || canManage)) {
			lastChimedEndsAt = timer.endsAt;
			playChime();
		}
	});

	async function postLive(payload: Record<string, unknown>) {
		busy = true;
		errMsg = '';
		try {
			const res = await fetch(`/meetings/${meetingId}/live`, {
				method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(payload)
			});
			const data = (await res.json().catch(() => null)) as (MeetingLiveSnapshot & { createdId?: number; error?: string }) | null;
			if (!res.ok) return ((errMsg = data?.error || 'Could not update meeting.'), null);
			if (data) applySnapshot(data);
			return data;
		} catch {
			return ((errMsg = 'Network error.'), null);
		} finally {
			busy = false;
		}
	}

	async function pollLive() {
		if (typeof document !== 'undefined' && document.hidden) return;
		try {
			const res = await fetch(`/meetings/${meetingId}/live`, { headers: { accept: 'application/json' } });
			if (res.ok) applySnapshot((await res.json()) as MeetingLiveSnapshot);
		} catch {}
	}

	export const postAction = async (payload: Record<string, unknown>) => !!(await postLive(payload));
	export const createEmbeddedBlock = async (payload: Record<string, unknown>) => {
		const data = await postLive(payload);
		return typeof data?.createdId === 'number' && data.createdId > 0 ? data.createdId : null;
	};
	export async function startTimer(minutes: number, label = '') {
		if (await postLive({ action: 'timer_start', durationSec: minutes * 60, label })) launcherOpen = false;
	}
	export const pauseTimer = () => void postLive({ action: 'timer_pause' });
	export const resumeTimer = () => void postLive({ action: 'timer_resume' });
	export const addMinute = () => void postLive({ action: 'timer_add', deltaSec: 60 });
	export const clearTimer = () => void postLive({ action: 'timer_clear' });
	export function openTimerLauncher(prefillLabel = '', minutes = 5) {
		timerLabelDraft = prefillLabel.trim().slice(0, 120);
		customMinutes = minutes;
		launcherOpen = true;
	}

	let tickId: ReturnType<typeof setInterval> | null = null;
	let pollId: ReturnType<typeof setInterval> | null = null;
	onMount(() => {
		tickId = setInterval(() => (nowMs = Date.now()), 500);
		pollId = setInterval(() => void pollLive(), 2000);
		const onVis = () => { if (!document.hidden) void pollLive(); };
		document.addEventListener('visibilitychange', onVis);
		return () => document.removeEventListener('visibilitychange', onVis);
	});
	onDestroy(() => {
		if (tickId) clearInterval(tickId);
		if (pollId) clearInterval(pollId);
	});
</script>

{#if launcherOpen && canManage}
	<div class="mlb-pop" role="dialog" aria-label="Start timer">
		<div class="mlb-head">
			<strong>Timer</strong>
			<button type="button" class="icon-btn" onclick={() => (launcherOpen = false)} aria-label="Close">×</button>
		</div>
		{#if errMsg}<p class="mlb-err">{errMsg}</p>{/if}
		<div class="mlb-presets">
			{#each [2, 5, 10, 15] as m}<button type="button" class="btn small" disabled={busy} onclick={() => startTimer(m, timerLabelDraft)}>{m} min</button>{/each}
		</div>
		<form class="mlb-form" onsubmit={(e) => { e.preventDefault(); void startTimer(Math.max(1, Math.min(180, Number(customMinutes) || 5)), timerLabelDraft); }}>
			<input type="text" maxlength="100" bind:value={timerLabelDraft} placeholder="Label (optional)" />
			<input type="number" min="1" max="180" bind:value={customMinutes} style="width: 68px;" aria-label="Minutes" />
			<button type="submit" class="btn small primary" disabled={busy}>Start</button>
		</form>
	</div>
{/if}

{#if hasTimer && !activeTimerVisibleInAgenda}
	<div class="mlb-pill" class:warn={timerWarning} class:expired={timerExpired} role="timer">
		<span class="mlb-clock">{formatCountdown(liveRemainingSec)}</span>
		{#if timer.label}<span class="mlb-lbl">{timer.label}</span>{/if}
		{#if canManage}
			{#if timer.running}<button type="button" class="mlb-ctl" onclick={pauseTimer} title="Pause">⏸</button>
			{:else if liveRemainingSec > 0}<button type="button" class="mlb-ctl" onclick={resumeTimer} title="Resume">▶</button>{/if}
			<button type="button" class="mlb-ctl" onclick={addMinute} title="+1 min">+1m</button>
			<button type="button" class="mlb-ctl" onclick={clearTimer} title="Stop">×</button>
		{/if}
	</div>
{/if}

<style>
	.mlb-pop { position: fixed; right: 20px; bottom: 20px; z-index: 260; width: min(360px, calc(100vw - 32px)); padding: 14px; border-radius: 14px; border: 1px solid var(--line-strong); background: var(--raised); box-shadow: var(--shadow); display: grid; gap: 10px; }
	.mlb-head, .mlb-presets, .mlb-form { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
	.mlb-head { justify-content: space-between; }
	.mlb-form input[type='text'] { flex: 1; min-width: 120px; }
	.mlb-err { margin: 0; font-size: 0.84rem; color: var(--danger); }
	.mlb-pill { position: fixed; right: 20px; bottom: 20px; z-index: 250; display: inline-flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 999px; border: 1px solid var(--line-strong); background: var(--raised); box-shadow: var(--shadow); font-size: 0.88rem; }
	.mlb-pill.warn { border-color: var(--warn); color: var(--warn); }
	.mlb-pill.expired { border-color: var(--danger); color: var(--danger); }
	.mlb-clock { font: 700 0.96rem/1 var(--mono); font-variant-numeric: tabular-nums; }
	.mlb-lbl { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
	.mlb-ctl { border: 0; background: var(--surface-2); color: var(--fg); border-radius: 6px; padding: 3px 7px; font-size: 0.78rem; cursor: pointer; }
	.mlb-ctl:hover { background: var(--surface-3); }
</style>
