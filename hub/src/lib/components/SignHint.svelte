<script lang="ts">
	import { page } from '$app/state';

	/** One line under a save button saying whether this save will carry the author's own signature. */
	const has = $derived(!!page.data.hasPasskey);
	const me = $derived(page.data.viewer?.id as number | undefined);
</script>

<p class="hint sign-hint">
	{#if has}
		🔏 You’ll confirm with your passkey (Face ID, Touch ID or PIN) so this change shows as <strong>signed by you</strong>.
	{:else}
		This change will be Hub-verified. <a href="/people/{me}#passkeys">Add a passkey</a> to sign your changes as yourself.
	{/if}
</p>

<style>
	.sign-hint { margin: 4px 0 0; font-size: 12.5px; }
</style>
