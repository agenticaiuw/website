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
		const ua = navigator.userAgent;
		const p = navigator.platform || '';
		isIos = /iPhone|iPad|iPod/.test(ua) || (p === 'MacIntel' && navigator.maxTouchPoints > 1);
	});

	$effect(() => {
		if (!hasBuilding) return;
		const timer = setInterval(async () => {
			try {
				const res = await fetch('/api/hive-iphone/status', { cache: 'no-store' });
				if (!res.ok) return;
				polled = (await res.json()) as { devices: HiveIphoneRow[]; install: string; totalRegistered: number };
			} catch {
				// Retry on next tick.
			}
		}, 10_000);
		return () => clearInterval(timer);
	});
</script>

<PageHead
	eyebrow="Hive Phone"
	title="Install Hive on your iPhone"
	sub="Register your iPhone with the club’s Apple Developer account in two taps so iOS lets you install Hive."
/>

<div class="stack">
	{#if hasReady}
		<section class="card stack">
			<h2>Ready to install</h2>
			<p>Your iPhone is included in the signed build. Tap below from Safari on your iPhone to install Hive.</p>
			<div class="row">
				<a class="btn primary" href={install}>Install Hive on this iPhone</a>
			</div>
			<p class="muted">
				First time installing? Turn on Developer Mode on your iPhone: plug it into a Mac with Hive open and tap <b>Trust</b>, then open
				<b>Settings → Privacy &amp; Security → Developer Mode</b> and restart.
			</p>
		</section>
	{/if}

	<section class="card stack">
		<h2>{devices.length ? 'Register another iPhone' : 'Step 1 · Register this iPhone'}</h2>
		{#if !isIos}
			<p class="callout">Open <b>hub.agenticaiuw.com/hive-iphone</b> in <b>Safari on your iPhone</b> to register in two taps, or enter your UDID manually below.</p>
		{/if}
		<p>
			Tapping below downloads a temporary Apple configuration profile that reads your iPhone’s UDID once and re-signs Hive for your phone (~1–2 minutes). Nothing stays installed on your phone.
		</p>
		<ol class="steps">
			<li>Tap <b>Register this iPhone</b> and tap <b>Allow</b>.</li>
			<li>Open <b>Settings → General → VPN &amp; Device Management → Register iPhone for Hive</b> and tap <b>Install</b>.</li>
			<li>Safari reopens here automatically. Once the signed build finishes (~1–2 min), tap <b>Install Hive</b>.</li>
		</ol>
		<div class="row">
			<a class="btn primary" href="/api/hive-iphone/profile" data-sveltekit-reload>Register this iPhone</a>
		</div>
	</section>

	{#if devices.length > 0}
		<section class="card stack">
			<h2>Your registered iPhones</h2>
			<ul class="device-list">
				{#each devices as d (d.id)}
					<li class="device-row">
						<div class="device-info">
							<b>{d.device_name || 'iPhone'}</b>
							<span class="muted">
								{#if d.product}{d.product}{/if}{#if d.ios_version}{d.product ? ' · ' : ''}iOS {d.ios_version}{/if}
							</span>
							{#if d.error}<span class="bad-text">{d.error}</span>{/if}
						</div>
						<div class="device-status">
							{#if d.status === 'ready'}
								<span class="pill ok">Ready</span>
								<a class="btn small primary" href={install}>Install Hive</a>
							{:else if d.status === 'building'}
								<span class="pill wait">Signing (~1–2 min)…</span>
							{:else}
								<span class="pill err">Needs attention</span>
							{/if}
						</div>
					</li>
				{/each}
			</ul>
			{#if hasBuilding}
				<p class="muted">This page checks automatically every 10 seconds and shows the Install button as soon as the signed build finishes.</p>
			{/if}
		</section>
	{/if}

	<details class="card">
		<summary><b>Already have your UDID?</b> Register manually</summary>
		<form class="stack manual-form" method="post" action="?/manual">
			<Field label="iPhone UDID" hint="From Mac Finder (click the serial number under your iPhone) or the Hive Mac dashboard.">
				<input name="udid" required minlength="8" maxlength="80" placeholder="00008110-001A2B3C4D5E6F78" autocomplete="off" />
			</Field>
			<Field label="Device name (optional)" hint="Shown in Apple Developer to identify this iPhone.">
				<input name="name" maxlength="50" placeholder="My iPhone" />
			</Field>
			<div>
				<button class="btn small primary">Register UDID</button>
			</div>
		</form>
	</details>

	{#if totalRegistered !== null}
		<p class="muted">Exec info: <b>{totalRegistered} / {data.appleLimit}</b> iPhones registered in Apple Developer this year.</p>
	{/if}
</div>

<style>
	.steps {
		margin: 0;
		padding-left: 1.25rem;
		display: grid;
		gap: 0.4rem;
	}
	.device-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.75rem;
	}
	.device-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--line, #e5e7eb);
	}
	.device-row:first-child {
		padding-top: 0;
		border-top: 0;
	}
	.device-info {
		display: grid;
		gap: 0.15rem;
	}
	.device-status {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.pill {
		display: inline-flex;
		align-items: center;
		padding: 0.2rem 0.6rem;
		border-radius: 999px;
		font-size: 0.85rem;
		font-weight: 600;
	}
	.pill.ok {
		background: #dcfce7;
		color: #166534;
	}
	.pill.wait {
		background: #fef9c3;
		color: #854d0e;
	}
	.pill.err {
		background: #fee2e2;
		color: #991b1b;
	}
	.bad-text {
		color: #991b1b;
		font-size: 0.9rem;
	}
	.manual-form {
		margin-top: 1rem;
	}
	details summary {
		cursor: pointer;
	}
</style>
