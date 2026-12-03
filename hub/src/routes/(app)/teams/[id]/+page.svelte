<script lang="ts">
	import Backlinks from '$lib/components/Backlinks.svelte';
	import TeamPage from '$lib/components/TeamPage.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
</script>

<TeamPage {data} />
<Backlinks items={data.backlinks} />
