<script lang="ts">
	import type { ActionData, PageData } from './$types';
	let { data, form }: { data: PageData; form: ActionData } = $props();
</script>

{#if form}
	<h1>Check your email</h1>
	<p class="sub">If <strong>{form.email || 'that address'}</strong> is on the club roster, a 6-digit code is on its way from {form.from}. It expires in 10 minutes.</p>
	{#if form.error}<p class="flash err" role="alert">{form.error}</p>{/if}
	{#if form.devCode}<p class="flash ok">Local dev mode: your code is <strong>{form.devCode}</strong></p>{/if}
	<form method="post" action="/login?/verify" class="stack">
		<input type="hidden" name="email" value={form.email} />
		<input type="hidden" name="next" value={form.next} />
		<label class="field">
			<span class="label">Code</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input name="code" class="code-input" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{'{'}6,7{'}'}" maxlength={7} autofocus placeholder="123456" />
		</label>
		<button class="btn primary">Sign in</button>
	</form>
	<div class="hint">
		<form method="post" action="/login?/send" class="inline">
			<input type="hidden" name="email" value={form.email} />
			<input type="hidden" name="next" value={form.next} />
			<button class="link-btn">Send a new code</button>
		</form>
		{' · '}
		<a href={`/login${form.next === '/' ? '' : `?next=${encodeURIComponent(form.next)}`}`}>Use a different email</a>
	</div>
{:else}
	<h1>Sign in</h1>
	<p class="sub">For {data.clubName} execs and project members. We'll email you a 6-digit code; no password needed.</p>
	<form method="post" action="/login?/send" class="stack">
		<input type="hidden" name="next" value={data.next} />
		<label class="field">
			<span class="label">Email</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input type="email" name="email" required autocomplete="email" autofocus placeholder="you@wisc.edu" />
		</label>
		<button class="btn primary">Email me a code</button>
	</form>
	<p class="hint">Not on the roster yet? Ask an exec to add you.</p>
{/if}
