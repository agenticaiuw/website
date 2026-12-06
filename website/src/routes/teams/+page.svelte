<script lang="ts">
	import Work from '$lib/sections/Work.svelte';
	import ClubPhotos from '$lib/components/ClubPhotos.svelte';
	import PageNav from '$lib/components/PageNav.svelte';
	import Meta from '$lib/components/Meta.svelte';
	import { site } from '$lib/site';

	const { pages } = site();
</script>

<Meta title={pages.teams.title} />

<div>
	<Work />
	<ClubPhotos />
	<PageNav />
</div>
