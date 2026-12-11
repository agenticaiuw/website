<script lang="ts">
	import Hub from '$lib/components/Hub.svelte';
	import Meta from '$lib/components/Meta.svelte';
	import { site } from '$lib/site';
	import { siteUrl, jsonLd, organization, hiveProject } from '$lib/seo';

	const c = site();
	const { club, pages } = c;

	// WebSite tells Google which name to show for the site in search results;
	// Organization and SoftwareApplication are the club's and Hive's entries for search engines and AI assistants.
	const homeJsonLd = jsonLd({
		'@context': 'https://schema.org',
		'@graph': [
			{
				'@type': 'WebSite',
				'@id': `${siteUrl}/#website`,
				name: club.name,
				alternateName: ['AgenticAIUW', `${club.shortName} at UW–Madison`],
				url: `${siteUrl}/`,
				publisher: { '@id': `${siteUrl}/#organization` }
			},
			organization(c),
			hiveProject(c)
		]
	});
</script>

<Meta title={pages.home.title} />

<svelte:head>
	{@html homeJsonLd}
</svelte:head>

<Hub />
