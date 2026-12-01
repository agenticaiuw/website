<script lang="ts">
	import { page } from '$app/state';

	/** One line under a save button for someone with a passkey: this save will ask for it. Passkeys are set up on the person's own page. */
	const has = $derived(!!page.data.hasPasskey);
</script>

{#if has}
	<p class="hint sign-hint">🔏 You’ll confirm with your passkey (Face ID, Touch ID or PIN) so this change shows as <strong>signed by you</strong>.</p>
{/if}

<style>
	.sign-hint { margin: 4px 0 0; font-size: 12.5px; }
</style>
