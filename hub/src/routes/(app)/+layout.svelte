<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { afterNavigate, goto, invalidateAll, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import CommandPalette from '$lib/components/CommandPalette.svelte';
	import GlobalSlashHost from '$lib/components/GlobalSlashHost.svelte';
	import Notice from '$lib/components/Notice.svelte';
	import { ERRORS, FLASH } from '$lib/flash';
	import { canRunBusiness, isExec } from '$lib/perm';
	import { initials } from '$lib/ui';

	type SideTeam = { id: number; name: string; kind: 'exec' | 'project' };
	let { data, children }: { data: { viewer: import('$lib/types').Viewer; collab: boolean; unread: number; openWork: number; myTeams: SideTeam[]; allLeads?: boolean; allTeams: SideTeam[]; kbLabel?: string }; children: Snippet } = $props();

	type NavKey = 'home' | 'tasks' | 'meetings' | 'decisions' | 'people' | 'handbook' | 'photos' | 'files' | 'hive-iphone' | 'site' | 'inbox' | 'collaboration' | 'history' | 'connect' | 'settings' | 'more';

	/** Simple line icons for the sidebar, drawn on a 24px grid. */
	const ICONS: Record<NavKey, string> = {
		home: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
		tasks: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="m3.5 6 1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11"/><circle cx="5.25" cy="18" r="1.5"/>',
		meetings: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
		decisions: '<path d="M12 3 4.5 6.2v5.3c0 4.6 3.1 8.4 7.5 9.5 4.4-1.1 7.5-4.9 7.5-9.5V6.2L12 3Z"/><path d="m9 12 2.1 2.1L15.4 9.8"/>',
		people: '<circle cx="9.5" cy="8.5" r="3.25"/><path d="M3.5 19a6 6 0 0 1 12 0"/><circle cx="17" cy="9.5" r="2.5"/><path d="M16.5 14.5a4.5 4.5 0 0 1 4 4.5"/>',
		handbook: '<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5v-15Z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7.5h6"/>',
		photos: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m20.5 15.5-4.5-4.5-6.5 6.5"/>',
		files: '<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5H10l2 2h6.5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-10Z"/>',
		'hive-iphone': '<rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M10.5 18h3"/>',
		site: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v4.75l3 1.75"/>',
		collaboration: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6"/>',
		history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
		inbox: '<rect width="18" height="14" x="3" y="5" rx="2"/><path d="m3 7 9 6 9-6"/>',
		connect: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
		settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
		more: '<circle cx="12" cy="12" r="9"/><circle cx="8.25" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="15.75" cy="12" r="1" fill="currentColor" stroke="none"/>'
	};

	type MoreItem = { key: NavKey; href: string; label: string; desc: string; divider?: boolean };

	const viewer = $derived(data.viewer);
	const links = $derived.by(() => {
		const list: [NavKey, string, string][] = [
			['home', '/', 'Home'],
			['meetings', '/meetings', 'Meetings'],
			['decisions', '/decisions', 'Decisions'],
			['handbook', '/handbook', data.kbLabel || 'Knowledge base']
		];
		if (canRunBusiness(viewer)) list.push(['inbox', '/email', 'Email']);
		return list;
	});
	const moreLinks = $derived.by(() => {
		const list: MoreItem[] = [
			{ key: 'people', href: '/people', label: 'People', desc: 'Member directory & roster' },
			{ key: 'tasks', href: '/tasks', label: 'Tasks', desc: 'Open, overdue & done tasks' },
			{ key: 'photos', href: '/photos', label: 'Photos', desc: 'Club & team photo gallery' },
			{ key: 'hive-iphone', href: '/hive-iphone', label: 'Hive iPhone', desc: 'Register your iPhone for Hive' }
		];
		if (isExec(viewer)) {
			list.push({ key: 'history', href: '/history', label: 'Edit history', desc: 'All changes & restore', divider: true });
		}
		if (isExec(viewer) && data.collab) {
			list.push({ key: 'collaboration', href: '/collaboration', label: 'Collaboration', desc: 'Agent sessions' });
		}
		return list;
	});

	const active = $derived(page.data.active as NavKey | undefined);
	const activeTeamId = $derived.by(() => {
		const match = page.url.pathname.match(/^\/teams\/(\d+)(?:\/|$)/);
		return match ? Number(match[1]) : null;
	});
	const onAllLeads = $derived(/^\/teams\/leads(?:\/|$)/.test(page.url.pathname));
	const myTeamIds = $derived(new Set(data.myTeams.map((t) => t.id)));
	const otherTeams = $derived(data.allTeams.filter((t) => !myTeamIds.has(t.id)));
	const isMoreItemActive = (key: NavKey) => active === key;
	const onOtherTeam = $derived(otherTeams.some((t) => t.id === activeTeamId));
	const inMore = $derived(moreLinks.some((item) => isMoreItemActive(item.key)));

	// A conversation page sends its own count, after marking itself read.
	const unread = $derived((page.data.unread as number | undefined) ?? data.unread);
	const openWork = $derived(data.openWork);

	// X-style "More" flyout that expands to the right of the sidebar (fixed so sidebar overflow never clips it).
	let cmdkOpen = $state(false);
	let moreOpen = $state(false);
	let moreBtn = $state<HTMLButtonElement | null>(null);
	let morePop = $state<HTMLDivElement | null>(null);
	let popPos = $state({ top: 0, left: 0, maxHeight: 0 });

	let whoOpen = $state(false);
	let whoBtn = $state<HTMLButtonElement | null>(null);
	let whoPop = $state<HTMLDivElement | null>(null);
	let whoPos = $state({ top: 0, left: 0 });

	function positionMore() {
		if (!moreBtn) return;
		const rect = moreBtn.getBoundingClientRect();
		const mobile = window.innerWidth <= 900;
		const popW = morePop?.offsetWidth || 248;
		const popH = morePop?.offsetHeight || 260;
		if (mobile) {
			const top = rect.bottom + 8;
			popPos = {
				top,
				left: Math.max(12, Math.min(rect.left, window.innerWidth - popW - 12)),
				maxHeight: window.innerHeight - top - 12
			};
		} else {
			popPos = {
				top: Math.max(12, Math.min(rect.top - 6, window.innerHeight - popH - 12)),
				left: Math.min(rect.right + 10, window.innerWidth - popW - 12),
				maxHeight: window.innerHeight - 24
			};
		}
	}

	function positionWho() {
		if (!whoBtn) return;
		const rect = whoBtn.getBoundingClientRect();
		const mobile = window.innerWidth <= 900;
		const popW = whoPop?.offsetWidth || 256;
		const popH = whoPop?.offsetHeight || 220;
		if (mobile) {
			whoPos = {
				top: Math.min(rect.bottom + 8, window.innerHeight - popH - 12),
				left: Math.max(12, Math.min(rect.right - popW, window.innerWidth - popW - 12))
			};
		} else {
			whoPos = {
				top: Math.max(12, rect.top - popH - 8),
				left: Math.max(12, Math.min(rect.left, window.innerWidth - popW - 12))
			};
		}
	}

	function toggleMore() {
		whoOpen = false;
		moreOpen = !moreOpen;
		if (moreOpen) {
			positionMore();
			requestAnimationFrame(positionMore);
		}
	}

	function toggleWho() {
		moreOpen = false;
		whoOpen = !whoOpen;
		if (whoOpen) {
			positionWho();
			requestAnimationFrame(positionWho);
		}
	}

	function closeMore(restoreFocus = false) {
		if (!moreOpen) return;
		moreOpen = false;
		if (restoreFocus) moreBtn?.focus();
	}

	function closeWho(restoreFocus = false) {
		if (!whoOpen) return;
		whoOpen = false;
		if (restoreFocus) whoBtn?.focus();
	}

	$effect(() => {
		if (!moreOpen && !whoOpen) return;
		const onDown = (e: PointerEvent) => {
			const target = e.target as Node | null;
			if (moreOpen && !(target && (moreBtn?.contains(target) || morePop?.contains(target)))) closeMore();
			if (whoOpen && !(target && (whoBtn?.contains(target) || whoPop?.contains(target)))) closeWho();
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				if (moreOpen) closeMore(true);
				if (whoOpen) closeWho(true);
			}
		};
		const onResize = () => {
			if (moreOpen) positionMore();
			if (whoOpen) positionWho();
		};
		window.addEventListener('pointerdown', onDown);
		window.addEventListener('keydown', onKey);
		window.addEventListener('resize', onResize);
		return () => {
			window.removeEventListener('pointerdown', onDown);
			window.removeEventListener('keydown', onKey);
			window.removeEventListener('resize', onResize);
		};
	});

	// Short confirmations after a redirect (?ok=…, ?error=…). They're read once, then taken out of
	// the address so a reload doesn't show them again.
	const read = (url: URL) => ({ ok: FLASH[url.searchParams.get('ok') ?? ''] ?? '', err: ERRORS[url.searchParams.get('error') ?? ''] ?? '' });
	let notices = $state({ ...read(page.url), key: 0 });
	afterNavigate(({ type }) => {
		moreOpen = false;
		whoOpen = false;
		const next = read(page.url);
		if (type !== 'enter') notices = { ...next, key: notices.key + 1 };
		if (next.ok || next.err) {
			const url = new URL(page.url);
			url.searchParams.delete('ok');
			url.searchParams.delete('error');
			// On the first load this runs before the router is ready, where replaceState throws: wait a beat.
			if (type === 'enter') setTimeout(() => replaceState(url, page.state));
			else replaceState(url, page.state);
		}
	});

	// Intercept standard POST forms across the Hub so checking off tasks, toggling states, and saving
	// inline edits update in place without a full browser reload or jumping back to the top of the page.
	onMount(() => {
		const onSubmit = async (e: SubmitEvent) => {
			if (e.defaultPrevented) return;
			const form = e.target;
			if (!(form instanceof HTMLFormElement)) return;
			const method = (form.getAttribute('method') ?? form.method ?? 'get').toLowerCase();
			if (method !== 'post') return;
			if (form.hasAttribute('data-sveltekit-reload') || form.hasAttribute('data-native-submit') || form.target) return;
			if (form.dataset.submitting === '1') {
				e.preventDefault();
				return;
			}

			const actionAttr = form.getAttribute('action') ?? '';
			const submitterAction =
				(e.submitter instanceof HTMLButtonElement || e.submitter instanceof HTMLInputElement)
					? (e.submitter.getAttribute('formaction') ?? '')
					: '';
			// Let SvelteKit form actions (?/save, ?/layout, etc.) run natively so fail(400, ActionData)
			// validation errors and drafts are preserved instead of being discarded by a generic fetch.
			if (actionAttr.includes('?/') || submitterAction.includes('?/')) return;

			e.preventDefault();
			form.dataset.submitting = '1';
			const scrollX = window.scrollX;
			const scrollY = window.scrollY;

			try {
				const submitter = e.submitter;
				let body: FormData;
				try {
					body = submitter instanceof HTMLElement ? new FormData(form, submitter) : new FormData(form);
				} catch {
					body = new FormData(form);
				}
				const action =
					(submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) && submitter.getAttribute('formaction')
						? submitter.formAction
						: form.action || location.href;

				const res = await fetch(action, {
					method: 'POST',
					body,
					redirect: 'follow',
					credentials: 'same-origin'
				});
				if (!res.ok) {
					const detail = (await res.text().catch(() => '')).trim();
					const msg = detail && detail.length < 160 && !detail.startsWith('<') ? detail : `Could not save that change (${res.status}). Try again.`;
					notices = { ok: '', err: msg, key: notices.key + 1 };
					return;
				}

				const dest = new URL(res.url || location.href, location.href);
				if (dest.origin !== location.origin) {
					location.href = dest.href;
					return;
				}

				const nextNotice = read(dest);
				if (nextNotice.ok || nextNotice.err) {
					notices = { ...nextNotice, key: notices.key + 1 };
				}
				dest.searchParams.delete('ok');
				dest.searchParams.delete('error');

				const samePage = dest.pathname === location.pathname && dest.search === location.search;
				form.dispatchEvent(new CustomEvent('hubsubmitted', { bubbles: true }));
				form.closest('dialog')?.close();

				// The POST already succeeded on the server. If SvelteKit's in-place refresh throws (e.g., right
				// after a new deploy), fall back to a clean navigation instead of falsely reporting a save error.
				try {
					if (samePage) {
						await invalidateAll();
						requestAnimationFrame(() => window.scrollTo(scrollX, scrollY));
					} else {
						const samePath = dest.pathname === location.pathname;
						await goto(dest.pathname + dest.search + dest.hash, {
							invalidateAll: true,
							noScroll: samePath
						});
						if (samePath) requestAnimationFrame(() => window.scrollTo(scrollX, scrollY));
					}
				} catch {
					location.href = dest.pathname + dest.search + dest.hash;
				}
			} catch {
				notices = { ok: '', err: 'Network error while saving. Try again.', key: notices.key + 1 };
			} finally {
				delete form.dataset.submitting;
			}
		};

		document.addEventListener('submit', onSubmit);
		return () => document.removeEventListener('submit', onSubmit);
	});
</script>

<div class="app">
	<aside class="sidebar">
		<div class="brand-row">
			<a href="/" class="brand">
				<img src="/badge.svg" alt="" width="30" height="28" />
				<span class="brand-text">The <span class="brand-hub">Hub</span></span>
			</a>
			<a href="https://agenticaiuw.com" class="site-back-btn" title="Back to agenticaiuw.com">Website ↗</a>
		</div>
		<button type="button" class="sidebar-cmdk-btn" onclick={() => (cmdkOpen = true)} aria-label="Search Hub or ask Badge">
			<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
			</svg>
			<span>Search / Badge</span>
			<kbd>⌘K</kbd>
		</button>
		<nav class="nav" aria-label="Main">
			{#each links as [key, href, label]}
				<a {href} aria-current={active === key || (key === 'handbook' && active === 'site') ? 'page' : undefined}>
					<svg class="nav-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
						>{@html ICONS[key]}</svg
					>
					<span>{label}</span>
					{#if key === 'home' && openWork}<span class="nav-count" aria-label="{openWork} open tasks">{openWork}</span>{/if}
					{#if key === 'inbox' && unread}<span class="nav-count" aria-label="{unread} unread">{unread}</span>{/if}
				</a>
			{/each}
			<button
				type="button"
				class="nav-more-btn"
				class:is-open={moreOpen}
				class:on-other-team={onOtherTeam}
				bind:this={moreBtn}
				aria-haspopup="menu"
				aria-expanded={moreOpen}
				aria-controls="nav-more-menu"
				aria-current={inMore ? 'page' : undefined}
				onclick={toggleMore}
			>
				<svg class="nav-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
					>{@html ICONS.more}</svg
				>
				<span>More</span>
				<svg class="nav-more-chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
					><path d="m9 6 6 6-6 6" /></svg
				>
			</button>
			{#if data.myTeams.length || data.allLeads}
				<div class="nav-section">
					<span class="nav-section-label">{data.myTeams.length + (data.allLeads ? 1 : 0) === 1 ? 'My team' : 'My teams'}</span>
				</div>
				{#snippet teamLink(t: SideTeam)}
					<a href="/teams/{t.id}" aria-current={activeTeamId === t.id ? 'page' : undefined}>
						<span class="nav-team-dot" class:exec={t.kind === 'exec'} aria-hidden="true"></span>
						<span class="nav-team-name">{t.name}</span>
					</a>
				{/snippet}
				<!-- Exec Board, then All Leads (for leads and execs), then the person's project teams. -->
				{#each data.myTeams.filter((t) => t.kind === 'exec') as t (t.id)}{@render teamLink(t)}{/each}
				{#if data.allLeads}
					<a href="/teams/leads" aria-current={onAllLeads ? 'page' : undefined}>
						<span class="nav-team-dot" aria-hidden="true"></span>
						<span class="nav-team-name">All Leads</span>
					</a>
				{/if}
				{#each data.myTeams.filter((t) => t.kind !== 'exec') as t (t.id)}{@render teamLink(t)}{/each}
			{/if}
			{#if otherTeams.length}
				<div class="nav-section">
					<span class="nav-section-label">All teams</span>
				</div>
				{#each otherTeams as t (t.id)}
					<a class="nav-other-team" href="/teams/{t.id}" aria-current={activeTeamId === t.id ? 'page' : undefined}>
						<span class="nav-team-dot" class:exec={t.kind === 'exec'} aria-hidden="true"></span>
						<span class="nav-team-name">{t.name}</span>
					</a>
				{/each}
			{/if}
			<img class="side-badge" src="/badge-wave.svg" alt="" width="68" height="63" />
		</nav>
		<div class="who">
			<button
				type="button"
				class="who-btn"
				class:is-open={whoOpen}
				bind:this={whoBtn}
				aria-haspopup="menu"
				aria-expanded={whoOpen}
				aria-controls="who-menu"
				title={viewer.name}
				onclick={toggleWho}
			>
				<span class="avatar" aria-hidden="true">{initials(viewer.name)}</span>
				<span class="who-text">{viewer.name}</span>
				<svg class="who-dots" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
					<circle cx="5" cy="12" r="1.75" /><circle cx="12" cy="12" r="1.75" /><circle cx="19" cy="12" r="1.75" />
				</svg>
			</button>
		</div>
	</aside>
	{#if moreOpen}
		<div
			id="nav-more-menu"
			class="nav-more-pop"
			role="menu"
			aria-label="More pages"
			bind:this={morePop}
			style="top:{popPos.top}px;left:{popPos.left}px;max-height:{popPos.maxHeight}px"
		>
			{#each moreLinks as item (item.key)}
				{#if item.divider}<div class="nav-more-sep" role="separator"></div>{/if}
				<a
					href={item.href}
					role="menuitem"
					aria-current={isMoreItemActive(item.key) ? 'page' : undefined}
					onclick={() => (moreOpen = false)}
				>
					<svg class="nav-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
						>{@html ICONS[item.key]}</svg
					>
					<span class="nav-more-text">
						<span class="nav-more-label">{item.label}</span>
						<span class="nav-more-desc">{item.desc}</span>
					</span>
				</a>
			{/each}
			{#if otherTeams.length}
				<!-- Phones only: the sidebar lists these itself. -->
				<div class="nav-more-teams">
					<div class="nav-more-sep" role="separator"></div>
					<div class="nav-section">
						<span class="nav-section-label">All teams</span>
					</div>
					{#each otherTeams as t (t.id)}
						<a href="/teams/{t.id}" role="menuitem" aria-current={activeTeamId === t.id ? 'page' : undefined} onclick={() => (moreOpen = false)}>
							<span class="nav-team-dot" class:exec={t.kind === 'exec'} aria-hidden="true"></span>
							<span class="nav-more-label">{t.name}</span>
						</a>
					{/each}
				</div>
			{/if}
		</div>
	{/if}
	{#if whoOpen}
		<div
			id="who-menu"
			class="nav-more-pop who-pop"
			role="menu"
			aria-label="Account menu"
			bind:this={whoPop}
			style="top:{whoPos.top}px;left:{whoPos.left}px"
		>
			<a
				href="/people/{viewer.id}"
				role="menuitem"
				aria-current={page.url.pathname === `/people/${viewer.id}` ? 'page' : undefined}
				onclick={() => (whoOpen = false)}
			>
				<svg class="nav-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
					<circle cx="12" cy="8.5" r="3.5" /><path d="M5 19.5a7 7 0 0 1 14 0" />
				</svg>
				<span class="nav-more-text">
					<span class="nav-more-label">View profile</span>
					<span class="nav-more-desc">Your tasks & attendance</span>
				</span>
			</a>
			<a
				href="/connect"
				role="menuitem"
				aria-current={active === 'connect' ? 'page' : undefined}
				onclick={() => (whoOpen = false)}
			>
				<svg class="nav-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
					>{@html ICONS.connect}</svg
				>
				<span class="nav-more-text">
					<span class="nav-more-label">MCP & CLI</span>
					<span class="nav-more-desc">Connect agents & terminal</span>
				</span>
			</a>
			<a
				href="/settings"
				role="menuitem"
				aria-current={active === 'settings' ? 'page' : undefined}
				onclick={() => (whoOpen = false)}
			>
				<svg class="nav-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
					>{@html ICONS.settings}</svg
				>
				<span class="nav-more-text">
					<span class="nav-more-label">Settings</span>
					<span class="nav-more-desc">Profile & hours</span>
				</span>
			</a>
			<div class="nav-more-sep" role="separator"></div>
			<form method="post" action="/logout" data-sveltekit-reload>
				<button class="who-menu-btn who-signout" role="menuitem">
					<svg class="nav-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" />
					</svg>
					<span class="nav-more-text">
						<span class="nav-more-label">Sign out</span>
					</span>
				</button>
			</form>
		</div>
	{/if}
	<main class="main">
		{#if notices.ok || notices.err}
			{#key notices.key}
				<div class="system-notices">
					{#if notices.ok}<Notice>{notices.ok}</Notice>{/if}
					{#if notices.err}<Notice error>{notices.err}</Notice>{/if}
				</div>
			{/key}
		{/if}
		<div class="content">
			{#key active === 'inbox' ? '/email' : page.url.pathname}
				{@render children()}
			{/key}
		</div>
		<GlobalSlashHost />
		<CommandPalette bind:open={cmdkOpen} />
	</main>
</div>

<style>
	.sidebar-cmdk-btn {
		display: flex;
		align-items: center;
		gap: 8px;
		width: calc(100% - 20px);
		margin: 0 10px 10px;
		padding: 7px 10px;
		border-radius: 9px;
		border: 1px solid var(--line);
		background: color-mix(in srgb, var(--surface-2) 65%, var(--bg));
		color: var(--muted);
		font: 500 0.84rem/1.2 var(--sans);
		cursor: pointer;
		transition: border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
	}
	.sidebar-cmdk-btn:hover {
		border-color: color-mix(in srgb, var(--blue, #60a5fa) 45%, var(--line));
		color: var(--fg);
		background: var(--raised);
	}
	.sidebar-cmdk-btn kbd {
		margin-left: auto;
		font: 600 0.7rem/1.1 var(--sans);
		padding: 2px 5px;
		border-radius: 5px;
		background: var(--surface);
		border: 1px solid var(--line);
		color: var(--muted);
	}
</style>
