<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { formatTimestamp } from '$lib/dates';
	import { addPasskey, passkeysSupported } from '$lib/passkey-client';

	type Key = { id: string; label: string; fingerprint: string; created_at: string; revoked_at: string };
	let { keys, self, canRevoke, name, zone }: { keys: Key[]; self: boolean; canRevoke: boolean; name: string; zone: string } = $props();

	let label = $state('');
	let busy = $state(false);
	let message = $state('');
	let failed = $state(false);
	const active = $derived(keys.filter((k) => !k.revoked_at));
	const retired = $derived(keys.filter((k) => k.revoked_at));

	function guessLabel() {
		const ua = navigator.userAgent;
		if (/iPhone/.test(ua)) return 'iPhone';
		if (/iPad/.test(ua)) return 'iPad';
		if (/Android/.test(ua)) return 'Android phone';
		if (/Macintosh/.test(ua)) return 'Mac';
		if (/Windows/.test(ua)) return 'Windows PC';
		return 'Passkey';
	}

	async function add() {
		busy = true;
		message = '';
		failed = false;
		const res = await addPasskey(label.trim() || guessLabel()).catch(() => ({ ok: false as const, reason: 'Network error.' }));
		busy = false;
		if (res.ok) {
			message = `Added. Fingerprint ${res.fingerprint}. Your next saves will be signed by you.`;
			label = '';
			await invalidateAll();
		} else {
			failed = true;
			message = res.reason;
		}
	}
</script>

<section class="card stack" id="passkeys" aria-labelledby="passkeys-title">
	<h2 id="passkeys-title" class="section-title" style="margin: 0;">Signing passkeys</h2>
	<p class="hint" style="margin: 0;">
		{#if self}
			A passkey lives on your phone or laptop (Face ID, Touch ID, Windows Hello, or your password manager). When you save a knowledge base change, your device signs it, and the history shows <strong>Signed by {name}</strong>. Only the public half is stored here, so nobody, the Hub included, can sign as you. No GitHub or other account needed.
		{:else}
			Changes {name} signs with one of these keys show as “Signed by {name}”. Fingerprints are public so anyone can check them.
		{/if}
	</p>

	{#if active.length}
		<ul class="pk-list">
			{#each active as k (k.id)}
				<li>
					<div>
						<strong>{k.label}</strong>
						<span class="hint">Key <code>{k.fingerprint}</code> · added {formatTimestamp(k.created_at, zone)}</span>
					</div>
					{#if canRevoke}
						<form method="post" action="/passkeys/{encodeURIComponent(k.id)}/revoke" onsubmit={(e) => { if (!confirm(`Retire “${k.label}”? Changes it already signed stay signed.`)) e.preventDefault(); }}>
							<button class="btn small danger">Remove</button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="hint" style="margin: 0;">{self ? 'You haven’t added a passkey yet, so your changes are Hub-verified only.' : `${name} hasn’t added a passkey yet.`}</p>
	{/if}

	{#if self}
		{#if passkeysSupported()}
			<div class="pk-add">
				<input bind:value={label} maxlength={60} placeholder="Name this device (e.g. My iPhone)" aria-label="Passkey name" />
				<button class="btn primary small" type="button" onclick={add} disabled={busy}>{busy ? 'Waiting for your device…' : 'Add a passkey'}</button>
			</div>
		{:else}
			<p class="hint">This browser doesn’t support passkeys. Try Safari, Chrome or Edge.</p>
		{/if}
		{#if message}<p class="hint" class:pk-error={failed} role="status">{message}</p>{/if}
	{/if}

	{#if retired.length}
		<details class="disclose">
			<summary>Retired keys ({retired.length})</summary>
			<ul class="pk-list">
				{#each retired as k (k.id)}
					<li><span><s>{k.label}</s> <span class="hint"><code>{k.fingerprint}</code> · retired {formatTimestamp(k.revoked_at, zone)}</span></span></li>
				{/each}
			</ul>
		</details>
	{/if}
</section>

<style>
	.pk-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
	.pk-list li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 10px; }
	.pk-list li > div { display: grid; gap: 2px; }
	.pk-add { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
	.pk-add input { flex: 1 1 220px; }
	.pk-error { color: #f87171; }
</style>
