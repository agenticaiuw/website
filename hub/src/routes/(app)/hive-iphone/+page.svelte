<script lang="ts">
	import { onMount } from 'svelte';
	import Field from '$lib/components/Field.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import type { HiveIphoneRow } from '$lib/server/hive-iphone';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	let polled = $state<{ devices: HiveIphoneRow[]; install: string; totalRegistered: number } | null>(null);
	const devices = $derived(polled?.devices ?? data.devices);
	const install = $derived(polled?.install ?? data.install);
	const totalRegistered = $derived(data.totalRegistered === null ? null : (polled?.totalRegistered ?? data.totalRegistered));
	const hasBuilding = $derived(devices.some((d) => d.status === 'building'));
	const hasReady = $derived(devices.some((d) => d.status === 'ready'));
	let isIos = $state(false);

	onMount(() => {
		isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
	});

	$effect(() => {
		if (!hasBuilding) return;
		const timer = setInterval(async () => {
			try {
				const res = await fetch('/api/hive-iphone/status', { cache: 'no-store' });
				if (res.ok) polled = (await res.json()) as { devices: HiveIphoneRow[]; install: string; totalRegistered: number };
			} catch {}
		}, 30_000);
		return () => clearInterval(timer);
	});
</script>

<PageHead eyebrow="Hive Phone" title="Install Hive on your iPhone" />

<div class="stack">
	{#if hasReady}
		<section class="card stack">
			<h2>Ready to install</h2>
			<p>Tap below from Safari on your iPhone to install Hive.</p>
			<div class="row"><a class="btn primary" href={install}>Install Hive on this iPhone</a></div>
			<p class="muted">First time? Enable Developer Mode: plug into a Mac with Hive open, tap <b>Trust</b>, then <b>Settings → Privacy &amp; Security → Developer Mode</b> and restart.</p>
		</section>
	{/if}

	<section class="card stack">
		<h2>{devices.length ? 'Register another iPhone' : 'Register this iPhone'}</h2>
		{#if !isIos}<p class="callout">Open <b>hub.agenticaiuw.com/hive-iphone</b> in <b>Safari on your iPhone</b>, or enter your UDID below.</p>{/if}
		<ol class="steps">
			<li>Tap <b>Register this iPhone</b> and tap <b>Allow</b>.</li>
			<li>Open <b>Settings → General → VPN &amp; Device Management → Register iPhone for Hive</b> and tap <b>Install</b>.</li>
			<li>Safari reopens here. Once the build finishes (~20 min), tap <b>Install Hive</b>.</li>
		</ol>
		<div class="row"><a class="btn primary" href="/api/hive-iphone/profile" data-sveltekit-reload>Register this iPhone</a></div>
	</section>

	{#if devices.length > 0}
		<section class="card stack">
			<h2>Your registered iPhones</h2>
			<ul class="device-list">
				{#each devices as d (d.id)}
					<li class="device-row">
						<div class="device-info">
							<b>{d.device_name || 'iPhone'}</b>
							{#if d.product || d.ios_version}<span class="muted">{[d.product, d.ios_version ? `iOS ${d.ios_version}` : ''].filter(Boolean).join(' · ')}</span>{/if}
							{#if d.error}<span class="bad-text">{d.error}</span>{/if}
						</div>
						<div class="device-status">
							{#if d.status === 'ready'}
								<span class="pill done">Ready</span>
								<a class="btn small primary" href={install}>Install Hive</a>
							{:else if d.status === 'building'}
								<span class="pill wait">Building (~20 min)…</span>
							{:else}
								<span class="pill overdue">Needs attention</span>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
			{#if hasBuilding}<p class="muted">Checks every 30s until the build finishes.</p>{/if}
		</section>
	{/if}

	<details class="card">
		<summary><b>Register UDID manually</b></summary>
		<form class="stack manual-form" method="post" action="?/manual">
			<Field label="iPhone UDID"><input name="udid" required minlength="8" maxlength="80" placeholder="00008110-001A2B3C4D5E6F78" autocomplete="off" /></Field>
			<Field label="Device name"><input name="name" maxlength="50" placeholder="My iPhone" /></Field>
			<div><button class="btn small primary">Register UDID</button></div>
		</form>
	</details>

	{#if totalRegistered !== null}<p class="muted">Apple Developer slots: <b>{totalRegistered} / {data.appleLimit}</b></p>{/if}
</div>

<style>
	.steps { margin: 0; padding-left: 1.25rem; display: grid; gap: 0.4rem; }
	.device-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.75rem; }
	.device-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; padding-top: 0.75rem; border-top: 1px solid var(--line); }
	.device-row:first-child { padding-top: 0; border-top: 0; }
	.device-info { display: grid; gap: 0.15rem; }
	.device-status { display: flex; align-items: center; gap: 0.5rem; }
	.pill.wait { background: var(--warn-surface); color: var(--warn); }
	.bad-text { color: var(--danger); font-size: 0.9rem; }
	.manual-form { margin-top: 1rem; }
	details summary { cursor: pointer; }
</style>
