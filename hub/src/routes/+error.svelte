<script lang="ts">
	import { page } from '$app/state';
</script>

<main class="err-wrap">
	<div class="card stack err-card">
		<h1 style="margin: 0;">{page.status === 404 ? 'Not found' : 'Something went wrong'}</h1>
		<p class="muted" style="margin: 0;">{page.status === 404 ? "This page doesn't exist." : page.error?.message}</p>
		<div style="display: flex; gap: 10px; flex-wrap: wrap;">
			<button type="button" class="btn primary" onclick={() => location.reload()}>Reload</button>
			<a class="btn ghost" href="/">Go to Home</a>
		</div>
	</div>
</main>

<style>
	.err-wrap {
		min-height: 70vh;
		display: grid;
		place-items: center;
		padding: 24px;
	}
	.err-card {
		max-width: 480px;
		width: 100%;
	}
</style>
