<script lang="ts">
	import Field from '$lib/components/Field.svelte';
	import PageHead from '$lib/components/PageHead.svelte';
	import PasskeyPanel from '$lib/components/PasskeyPanel.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
	const p = $derived(data.profile);
</script>

<PageHead title="Settings" />

<div class="settings-grid">
	<section class="card stack" aria-labelledby="profile-settings-title">
		<h2 id="profile-settings-title" class="section-title" style="margin: 0;">Profile</h2>
		<form method="post" action="?/profile" class="stack">
			<Field label="Name"><input name="name" required maxlength={100} value={p.name} /></Field>
			<Field label="Email" hint="Used to sign in. Ask an exec if you need to change it.">
				<input type="email" value={p.email} disabled />
			</Field>
			<Field label="Major"><input name="major" maxlength={120} value={p.major} placeholder="e.g. Computer Science" /></Field>
			<div class="row-2">
				<Field label="Discord"><input name="discord" maxlength={100} value={p.discord} /></Field>
				<Field label="GitHub"><input name="github" maxlength={100} value={p.github} placeholder="username" /></Field>
			</div>
			<Field label="Weekly availability (hours)" hint="Roughly how many hours a week you can put into club work.">
				<input type="number" name="available_hours" min="0" max="168" step="0.5" value={p.available_hours ?? ''} />
			</Field>
			<div><button class="btn primary">Save changes</button></div>
		</form>
	</section>

	<!-- Passkeys sign knowledge base changes, so only people who can make one are shown them. -->
	{#if data.canSign}<PasskeyPanel keys={data.passkeys} self={true} canRevoke={true} name={p.name} zone={data.zone} />{/if}
</div>

<style>
	.settings-grid {
		display: grid;
		gap: 20px;
		max-width: 44rem;
	}
	.row-2 {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
	}
	@media (max-width: 600px) {
		.row-2 {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
