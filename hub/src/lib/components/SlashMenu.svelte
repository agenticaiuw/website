<script lang="ts">
	import { tick } from 'svelte';
	import type { HubLinkItem } from '../../routes/(app)/hub-links/+server';

	type BuiltinCmd = {
		id: string;
		label: string;
		hint: string;
		badge: string;
		keywords: string[];
		run: () => void;
	};

	let {
		open = false,
		query = '',
		meetingId = 0,
		meetingTitle = '',
		currentLine = '',
		teamId = 0,
		canCreateAction = false,
		actionPeople = [],
		defaultDue = '',
		mode = 'before',
		onInsert,
		onClose,
		onActionCreated,
		onStartVote,
		onStartInput,
		onStartTimer
	}: {
		open: boolean;
		query: string;
		meetingId?: number;
		meetingTitle?: string;
		currentLine?: string;
		teamId?: number;
		canCreateAction?: boolean;
		actionPeople?: { id: number; name: string }[];
		defaultDue?: string;
		mode?: 'before' | 'during';
		onInsert: (text: string) => void;
		onClose: () => void;
		onActionCreated?: () => void;
		onStartVote?: (prompt: string) => void;
		onStartInput?: (prompt: string) => void;
		onStartTimer?: (label: string) => void;
	} = $props();

	let activeIdx = $state(-1);
	let subView = $state<'menu' | 'action' | 'board' | 'carry' | 'ai' | 'link'>('menu');
	let menuQuery = $state('');
	let menuInputEl: HTMLInputElement | null = $state(null);
	let linkKind = $state<HubLinkItem['kind'] | 'all'>('all');
	let linkQuery = $state('');
	let remoteItems = $state<HubLinkItem[]>([]);
	let loadingLinks = $state(false);
	let semanticRanFor = $state('');
	let fetchTimer: ReturnType<typeof setTimeout> | null = null;
	let paletteEl: HTMLDivElement | null = $state(null);

	// Hub AI / MCP action state
	let aiPrompt = $state('');
	let aiRunning = $state(false);
	let aiStatus = $state('');
	let aiReply = $state('');
	let aiSteps = $state<{ tool: string; ok: boolean; summary: string }[]>([]);
	let aiError = $state('');
	let aiInputEl: HTMLInputElement | null = $state(null);

	// Quick-create Action Item state
	let actionTitle = $state('');
	let actionAssignee = $state('');
	let actionDue = $state('');
	let actionSaving = $state(false);
	let actionError = $state('');
	let actionTitleEl: HTMLInputElement | null = $state(null);

	// Quick-create Unassigned Board Task state
	let boardTitle = $state('');
	let boardDue = $state('');
	let boardSaving = $state(false);
	let boardError = $state('');
	let boardTitleEl: HTMLInputElement | null = $state(null);

	// Add to other meetings' agendas state (supports bulk multi-select)
	let carryText = $state('');
	let carrySearch = $state('');
	let carrySelected = $state<Record<string, HubLinkItem>>({});
	let carryMeetings = $state<HubLinkItem[]>([]);
	let carrySaving = $state(false);
	let carryError = $state('');
	let carryInputEl: HTMLInputElement | null = $state(null);
	const carrySelectedList = $derived(Object.values(carrySelected));

	// Bulk-select state when linking multiple meetings via "Link a meeting…"
	let linkSelected = $state<Record<string, HubLinkItem>>({});
	const linkSelectedList = $derived(Object.values(linkSelected));

	let linkSearchEl: HTMLInputElement | null = $state(null);
	let uploadInputEl: HTMLInputElement | null = $state(null);
	let uploadingFile = $state(false);

	async function handleUploadFiles(files: FileList | null) {
		if (!files?.length || uploadingFile) return;
		uploadingFile = true;
		try {
			const fd = new FormData();
			if (teamId > 0) fd.set('team_id', String(teamId));
			for (const f of Array.from(files)) fd.append('files', f);
			const res = await fetch('/files/upload', { method: 'POST', body: fd });
			if (res.ok) {
				const data = (await res.json()) as { files?: { name: string; href: string; media_type?: string }[] };
				const parts = (data.files ?? []).map((f) =>
					/^image\//i.test(f.media_type ?? '') || /\.(png|jpe?g|gif|webp|avif)$/i.test(f.name)
						? `![${f.name}](${f.href}?inline=1)`
						: `[${f.name}](${f.href})`
				);
				const links = parts.join(' ');
				if (links) onInsert(`${links} `);
				else onClose();
			} else {
				onClose();
			}
		} catch {
			onClose();
		} finally {
			uploadingFile = false;
			if (uploadInputEl) uploadInputEl.value = '';
		}
	}

	const KIND_LABELS: Record<HubLinkItem['kind'], string> = {
		page: 'Page',
		person: 'Person',
		team: 'Team',
		subteam: 'Subteam',
		kb: 'Document',
		decision: 'Decision',
		task: 'Task',
		board: 'Unassigned',
		meeting: 'Meeting',
		update: 'Update',
		email: 'Email',
		contact: 'Outreach',
		file: 'File'
	};

	function openAiForm() {
		subView = 'ai';
		aiPrompt = '';
		aiStatus = '';
		aiReply = '';
		aiSteps = [];
		aiError = '';
		tick().then(() => aiInputEl?.focus({ preventScroll: true }));
	}

	async function submitAiCommand(e: SubmitEvent) {
		e.preventDefault();
		if (aiRunning || !aiPrompt.trim()) return;
		aiRunning = true;
		aiStatus = 'Badge is thinking…';
		aiError = '';
		aiReply = '';
		aiSteps = [];
		try {
			const ctxParts = [
				meetingTitle ? `Meeting: ${meetingTitle} (id ${meetingId})` : '',
				currentLine ? `Current bullet / note:\n${currentLine}` : ''
			].filter(Boolean);
			const res = await fetch('/hub-assistant', {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
				body: JSON.stringify({ prompt: aiPrompt.trim(), context: ctxParts.join('\n\n') })
			});
			if (!res.ok || !res.body) {
				aiError = `Could not reach Badge (${res.status}).`;
				return;
			}
			const reader = res.body.getReader();
			const decoder = new TextDecoder();
			let buf = '';
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				buf += decoder.decode(value, { stream: true });
				const lines = buf.split('\n');
				buf = lines.pop() ?? '';
				for (const line of lines) {
					if (!line.trim()) continue;
					try {
						const ev = JSON.parse(line) as {
							type: string;
							text?: string;
							step?: { tool: string; ok: boolean; summary: string };
							reply?: string;
							message?: string;
						};
						if (ev.type === 'status' && ev.text) aiStatus = ev.text;
						else if (ev.type === 'step' && ev.step) aiSteps = [...aiSteps, ev.step];
						else if (ev.type === 'done') {
							aiReply = ev.reply ?? 'Done!';
							aiStatus = '';
							onActionCreated?.();
						} else if (ev.type === 'error') {
							aiError = ev.message || 'Badge hit an error.';
							aiStatus = '';
						}
					} catch {
						// Ignore malformed chunk.
					}
				}
			}
		} catch {
			aiError = 'Could not reach Badge.';
		} finally {
			aiRunning = false;
			aiStatus = '';
		}
	}

	function fallbackDueDate() {
		return defaultDue || new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
	}

	function openActionForm() {
		subView = 'action';
		actionTitle = '';
		actionAssignee = actionPeople[0] ? String(actionPeople[0].id) : '';
		actionDue = fallbackDueDate();
		actionError = '';
		tick().then(() => actionTitleEl?.focus({ preventScroll: true }));
	}

	function openBoardForm() {
		subView = 'board';
		boardTitle = '';
		boardDue = fallbackDueDate();
		boardError = '';
		tick().then(() => boardTitleEl?.focus({ preventScroll: true }));
	}

	async function fetchCarryMeetings(q: string) {
		try {
			const res = await fetch(`/hub-links?q=${encodeURIComponent(q)}&kind=meeting`, {
				headers: { accept: 'application/json' }
			});
			if (res.ok) {
				const data = (await res.json()) as { items: HubLinkItem[] };
				carryMeetings = (data.items ?? []).filter((item) => item.id !== String(meetingId));
			}
		} catch {
			// Ignore transient search errors.
		}
	}

	function toggleCarryMeeting(mt: HubLinkItem) {
		const next = { ...carrySelected };
		if (next[mt.id]) delete next[mt.id];
		else next[mt.id] = mt;
		carrySelected = next;
	}

	function selectAllCarryVisible() {
		const next = { ...carrySelected };
		for (const mt of carryMeetings) next[mt.id] = mt;
		carrySelected = next;
	}

	function clearCarrySelection() {
		carrySelected = {};
	}

	function toggleLinkMeeting(mt: HubLinkItem) {
		const next = { ...linkSelected };
		if (next[mt.id]) delete next[mt.id];
		else next[mt.id] = mt;
		linkSelected = next;
	}

	function selectAllLinkVisible() {
		const next = { ...linkSelected };
		for (const mt of remoteItems) next[mt.id] = mt;
		linkSelected = next;
	}

	function insertSelectedMeetingLinks() {
		if (!linkSelectedList.length) return;
		const links = linkSelectedList.map((mt) => `[${mt.title} (${mt.subtitle})](${mt.href})`).join(', ');
		linkSelected = {};
		onInsert(`${links} `);
	}

	function openCarryForm() {
		subView = 'carry';
		// Just the item itself: not its bullet, and not the "→ added to …" notes left by earlier sends,
		// which would otherwise pile up in every agenda it's sent to next.
		carryText = currentLine
			.replace(/^\s*(?:>|[-*•]\s*(?:\[[ xX]\]\s*)?)+/, '')
			.replace(/\s*→ added to (?:\[[^\]]*\]\([^)]*\)(?:,\s*)?)+/g, '')
			.trim();
		carrySearch = '';
		carrySelected = {};
		carryError = '';
		fetchCarryMeetings('');
		tick().then(() => carryInputEl?.focus({ preventScroll: true }));
	}

	function openLinkPicker(kind: HubLinkItem['kind'] | 'all') {
		subView = 'link';
		linkKind = kind;
		linkQuery = '';
		linkSelected = {};
		activeIdx = -1;
		fetchLinks('', kind);
		tick().then(() => linkSearchEl?.focus({ preventScroll: true }));
	}

	const builtins = $derived.by((): BuiltinCmd[] => {
		const list: BuiltinCmd[] = [];
		list.push({
			id: 'ai',
			label: 'Ask Badge…',
			hint: 'Tell Badge to create subteams, tasks, KB edits, contacts, or answer questions via MCP',
			badge: 'Badge',
			keywords: ['badge', 'badger', 'ai', 'mcp', 'bot', 'discord', 'do', 'create', 'subteam', 'assistant', 'run'],
			run: openAiForm
		});
		if (meetingId > 0) {
			const cleanedLine = currentLine.replace(/^\s*(?:>|[-*•]\s*(?:\[[ xX]\]\s*)?)+/, '').trim();
			if (onStartVote) {
				list.push({
					id: 'live-vote',
					label: 'Decision (vote & confirm)',
					hint: 'Embed a Proposed Decision right here — everyone votes with reasoning, confirms by majority or President',
					badge: 'Decision',
					keywords: ['decision', 'decisions', 'vote', 'proposal', 'rule', 'confirm', 'embed'],
					run: () => {
						onClose();
						onStartVote(cleanedLine);
					}
				});
			}
			if (onStartInput) {
				list.push({
					id: 'live-input',
					label: 'Embed Ask (question)',
					hint: 'Write a question beforehand or live — answers stay hidden inside the agenda until Reveal',
					badge: 'Embed',
					keywords: ['ask', 'question', 'answers', 'silent', 'input', 'embed'],
					run: () => {
						onClose();
						onStartInput(cleanedLine);
					}
				});
			}
			if (onStartTimer) {
				list.push({
					id: 'live-timer',
					label: 'Start countdown timer',
					hint: 'Optional shared timer synced across everyone on this meeting',
					badge: 'Live',
					keywords: ['timer', 'countdown', 'clock', 'timebox', 'live'],
					run: () => {
						onClose();
						onStartTimer(cleanedLine);
					}
				});
			}
			list.push({
				id: 'carry',
				label: "Add to other meetings' agendas",
				hint: 'Pick one or multiple meetings (e.g. All-Lead or Sunday team meetings) and add this item',
				badge: 'Meeting',
				keywords: ['meeting', 'agenda', 'send', 'carry', 'forward', 'next', 'all-lead', 'sunday', 'link', 'bulk'],
				run: openCarryForm
			});
		}
		if (canCreateAction && meetingId > 0) {
			list.push({
				id: 'action',
				label: 'Assign task',
				hint: 'Create and assign a task from this meeting and insert a link',
				badge: 'Task',
				keywords: ['task', 'assign', 'action', 'action item', 'todo', 'delegate'],
				run: openActionForm
			});
		}
		if (teamId > 0) {
			list.push({
				id: 'board',
				label: 'Create unassigned team task',
				hint: 'Add a task to the team board and insert a link',
				badge: 'Board',
				keywords: ['unassigned', 'board', 'team task', 'backlog'],
				run: openBoardForm
			});
		}
		list.push(
			{
				id: 'bullet',
				label: 'Bullet point',
				hint: 'Insert a bullet point (- )',
				badge: 'Format',
				keywords: ['bullet', 'list', 'point', 'dot', 'sub'],
				run: () => onInsert('- ')
			},
			{
				id: 'check',
				label: 'Checklist item',
				hint: 'Insert a checkable agenda item (- [ ] )',
				badge: 'Format',
				keywords: ['check', 'checklist', 'checkbox', 'todo', 'agenda'],
				run: () => onInsert('- [ ] ')
			},
			{
				id: 'note',
				label: 'Blue meeting note',
				hint: 'Insert a during-meeting blue note (> )',
				badge: 'Format',
				keywords: ['note', 'blue', 'during', 'quote'],
				run: () => onInsert('> ')
			},
			...(!onStartVote
				? [
						{
							id: 'decision',
							label: 'Decision',
							hint: 'Record a highlighted meeting decision',
							badge: 'Format',
							keywords: ['decision', 'decided', 'agree'],
							run: () => onInsert('> **Decision:** ')
						}
					]
				: []),
			{
				id: 'proposal',
				label: 'Proposal',
				hint: 'Insert a concrete starting plan (**Proposal:** )',
				badge: 'Format',
				keywords: ['proposal', 'plan', 'default', 'strawman'],
				run: () => onInsert('**Proposal:** ')
			},
			{
				id: 'timebox',
				label: 'Optional timebox [5m]',
				hint: 'Tag an agenda item with an optional duration so the Timer menu picks it up',
				badge: 'Format',
				keywords: ['timebox', 'timer', 'minutes', 'duration', 'optional'],
				run: () => onInsert('[5m] ')
			},
			{
				id: 'heading',
				label: 'Section heading',
				hint: 'Insert a Markdown heading (### )',
				badge: 'Format',
				keywords: ['heading', 'h3', 'section', 'title'],
				run: () => onInsert('### ')
			},
			{
				id: 'time',
				label: 'Timestamp',
				hint: 'Insert current date & time',
				badge: 'Insert',
				keywords: ['time', 'now', 'date', 'today', 'timestamp'],
				run: () => {
					const stamp = new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
					onInsert(`*${stamp}* `);
				}
			},
			{
				id: 'divider',
				label: 'Divider',
				hint: 'Insert a horizontal separator (---)',
				badge: 'Format',
				keywords: ['divider', 'hr', 'line', 'separator'],
				run: () => onInsert('\n---\n')
			},
			{
				id: 'link-page',
				label: 'Link any Hub page…',
				hint: 'Link to Outreach, Email, Meetings, Photos, or any team tab',
				badge: 'Link',
				keywords: ['page', 'tab', 'outreach', 'business', 'email', 'photos', 'hub', 'section'],
				run: () => openLinkPicker('page')
			},
			{
				id: 'link-person',
				label: 'Link a person…',
				hint: 'Search club members and insert a profile link',
				badge: 'Link',
				keywords: ['person', 'member', 'people', 'mention', '@', 'who'],
				run: () => openLinkPicker('person')
			},
			{
				id: 'link-team',
				label: 'Link a team…',
				hint: 'Insert a link to any team page',
				badge: 'Link',
				keywords: ['team', 'subteam', 'group'],
				run: () => openLinkPicker('team')
			},
			{
				id: 'link-kb',
				label: 'Link a handbook page…',
				hint: 'Search Knowledge Base docs and insert a link',
				badge: 'Link',
				keywords: ['kb', 'knowledge', 'handbook', 'doc', 'page', 'wiki'],
				run: () => openLinkPicker('kb')
			},
			{
				id: 'link-task',
				label: 'Link an existing task…',
				hint: 'Search open & completed tasks and insert a link',
				badge: 'Link',
				keywords: ['link task', 'task', 'existing'],
				run: () => openLinkPicker('task')
			},
			{
				id: 'link-meeting',
				label: 'Link a meeting…',
				hint: 'Insert links to one or more meetings',
				badge: 'Link',
				keywords: ['meeting', 'calendar', 'event'],
				run: () => openLinkPicker('meeting')
			},
			{
				id: 'link-email',
				label: 'Link an email…',
				hint: 'Search club inbox threads and insert a direct link',
				badge: 'Link',
				keywords: ['email', 'mail', 'inbox', 'thread', 'message'],
				run: () => openLinkPicker('email')
			},
			{
				id: 'link-subteam',
				label: 'Link a subteam…',
				hint: 'Insert a link to any team subteam',
				badge: 'Link',
				keywords: ['subteam', 'group'],
				run: () => openLinkPicker('subteam')
			},
			{
				id: 'link-decision',
				label: 'Link a decision…',
				hint: 'Insert a link to any enforced or proposed Decision',
				badge: 'Link',
				keywords: ['decision', 'decisions', 'rule', 'policy'],
				run: () => openLinkPicker('decision')
			},
			{
				id: 'link-contact',
				label: 'Link a contact or grant…',
				hint: 'Search outreach contacts & grants and insert a link',
				badge: 'Link',
				keywords: ['contact', 'grant', 'sponsor', 'outreach'],
				run: () => openLinkPicker('contact')
			},
			{
				id: 'upload-file',
				label: 'Upload & insert file…',
				hint: 'Pick any file from your computer (PDF, image, doc) to upload and insert a link',
				badge: 'Upload',
				keywords: ['upload', 'attach', 'insert', 'file', 'pdf', 'image', 'photo', 'doc', 'computer'],
				run: () => uploadInputEl?.click()
			},
			{
				id: 'link-file',
				label: 'Link a file…',
				hint: 'Search club & team library files and insert a link',
				badge: 'Link',
				keywords: ['file', 'library', 'pdf', 'doc', 'upload'],
				run: () => openLinkPicker('file')
			}
		);
		return list;
	});

	const filteredBuiltins = $derived.by(() => {
		const q = menuQuery.trim().toLowerCase();
		if (!q) return builtins;
		const tokens = q.split(/\s+/).filter(Boolean);
		const scored: Array<{ cmd: BuiltinCmd; score: number; idx: number }> = [];
		builtins.forEach((c, idx) => {
			const label = c.label.toLowerCase();
			const hint = c.hint.toLowerCase();
			const kws = c.keywords.map((k) => k.toLowerCase());
			const matchesAll = tokens.every(
				(t) => label.includes(t) || hint.includes(t) || kws.some((k) => k.includes(t))
			);
			if (!matchesAll) return;
			let score = 0;
			if (kws.includes(q) || label === q) score += 100;
			else if (label.startsWith(q) || kws.some((k) => k.startsWith(q))) score += 60;
			for (const t of tokens) {
				if (kws.includes(t)) score += 30;
				else if (label.includes(t) || kws.some((k) => k.startsWith(t))) score += 20;
				else if (kws.some((k) => k.includes(t))) score += 10;
				else if (hint.includes(t)) score += 2;
			}
			scored.push({ cmd: c, score, idx });
		});
		scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
		return scored.map((s) => s.cmd);
	});

	type CombinedOption =
		| { type: 'cmd'; cmd: BuiltinCmd }
		| { type: 'link'; item: HubLinkItem }
		| { type: 'semantic'; q: string };

	const combinedOptions = $derived.by((): CombinedOption[] => {
		if (subView === 'link') {
			const opts: CombinedOption[] = remoteItems.map((item) => ({ type: 'link', item }));
			const q = linkQuery.trim();
			if (q.length >= 2 && semanticRanFor !== `${linkKind}:${q}`) {
				opts.push({ type: 'semantic', q });
			}
			return opts;
		}
		const opts: CombinedOption[] = filteredBuiltins.map((cmd) => ({ type: 'cmd', cmd }));
		const q = menuQuery.trim();
		if (q.length >= 1) {
			for (const item of remoteItems.slice(0, 14)) {
				opts.push({ type: 'link', item });
			}
			if (q.length >= 2 && semanticRanFor !== `all:${q}`) {
				opts.push({ type: 'semantic', q });
			}
		}
		return opts;
	});

	async function fetchLinks(q: string, kind: HubLinkItem['kind'] | 'all', semantic = false) {
		loadingLinks = true;
		try {
			const res = await fetch(
				`/hub-links?q=${encodeURIComponent(q)}&kind=${encodeURIComponent(kind)}${semantic ? '&semantic=1' : ''}`,
				{ headers: { accept: 'application/json' } }
			);
			if (res.ok) {
				const data = (await res.json()) as { items: HubLinkItem[] };
				remoteItems = data.items ?? [];
				if (semantic) {
					semanticRanFor = `${kind}:${q}`;
					activeIdx = -1;
				}
			}
		} catch {
			// Ignore transient search errors.
		} finally {
			loadingLinks = false;
		}
	}

	// Reset and focus the popup textbox whenever the slash palette opens/closes.
	$effect(() => {
		if (!open) {
			subView = 'menu';
			menuQuery = '';
			activeIdx = -1;
			remoteItems = [];
			semanticRanFor = '';
			return;
		}
		subView = 'menu';
		menuQuery = query.trim();
		activeIdx = -1;
		tick().then(() => menuInputEl?.focus({ preventScroll: true }));
	});

	// Live-search whenever the user types in the popup's search textbox.
	$effect(() => {
		if (!open || subView !== 'menu') return;
		const q = menuQuery.trim();
		activeIdx = -1;
		if (fetchTimer) clearTimeout(fetchTimer);
		if (q.length >= 1) {
			fetchTimer = setTimeout(() => fetchLinks(q, 'all', false), 90);
		} else {
			remoteItems = [];
			semanticRanFor = '';
		}
	});

	$effect(() => {
		if (subView === 'link' && open) {
			const q = linkQuery.trim();
			const k = linkKind;
			activeIdx = -1;
			if (fetchTimer) clearTimeout(fetchTimer);
			fetchTimer = setTimeout(() => fetchLinks(q, k, false), 90);
		}
	});

	$effect(() => {
		if (subView === 'carry' && open) {
			const q = carrySearch.trim();
			if (fetchTimer) clearTimeout(fetchTimer);
			fetchTimer = setTimeout(() => fetchCarryMeetings(q), 100);
		}
	});

	async function submitCarryToMeeting(e: SubmitEvent) {
		e.preventDefault();
		if (carrySaving) return;
		const text = carryText.trim();
		const targets = carrySelectedList;
		if (!text || targets.length === 0) {
			carryError = !text ? 'Enter the agenda item text.' : 'Select at least one meeting.';
			return;
		}
		carrySaving = true;
		carryError = '';
		try {
			const backlink = meetingTitle ? ` (from [${meetingTitle}](/meetings/${meetingId}))` : '';
			// A long item is shortened before its link back, so the link is never cut in half.
			const payloadTitle = `${text.slice(0, 400 - backlink.length)}${backlink}`;
			const results = await Promise.all(
				targets.map(async (target) => {
					const fd = new FormData();
					fd.set('title', payloadTitle);
					const res = await fetch(`/meetings/${target.id}/agenda`, {
						method: 'POST',
						body: fd,
						headers: { accept: 'application/json' }
					});
					return { target, ok: res.ok };
				})
			);
			const succeeded = results.filter((r) => r.ok).map((r) => r.target);
			if (succeeded.length === 0) {
				carryError = 'Could not add to the selected meeting agendas.';
				return;
			}
			const links = succeeded.map((t) => `[${t.title} (${t.subtitle})](${t.href})`).join(', ');
			carrySelected = {};
			onInsert(`→ added to ${links}`);
		} catch {
			carryError = 'Could not add to the selected meeting agendas.';
		} finally {
			carrySaving = false;
		}
	}

	function selectOption(opt: CombinedOption) {
		if (opt.type === 'cmd') {
			opt.cmd.run();
		} else if (opt.type === 'semantic') {
			fetchLinks(opt.q, subView === 'link' ? linkKind : 'all', true);
		} else if (opt.item.kind === 'person' && mode === 'during') {
			// In During mode, mentioning a person formats cleanly as `[Name](/people/id): ` so you can type what they said.
			onInsert(`[${opt.item.title}](${opt.item.href}): `);
		} else {
			onInsert(`[${opt.item.title}](${opt.item.href}) `);
		}
	}

	async function submitAction(e: SubmitEvent) {
		e.preventDefault();
		if (actionSaving) return;
		if (!actionTitle.trim() || !actionAssignee) {
			actionError = 'Enter a title and pick an assignee.';
			return;
		}
		actionSaving = true;
		actionError = '';
		try {
			const fd = new FormData();
			fd.set('title', actionTitle.trim());
			fd.set('assignee', actionAssignee);
			fd.set('due', actionDue || fallbackDueDate());
			const res = await fetch(`/meetings/${meetingId}/actions`, {
				method: 'POST',
				body: fd,
				headers: { accept: 'application/json' }
			});
			const data = (await res.json().catch(() => null)) as {
				error?: string;
				tasks?: { id: number; title: string; assignee_name: string; due_date: string; href: string }[];
			} | null;
			if (!res.ok) {
				actionError =
					data?.error === 'date'
						? 'Pick a valid due date.'
						: data?.error === 'forbidden'
							? 'You do not have permission to assign tasks on this team.'
							: 'Could not create task.';
				return;
			}
			const t = data?.tasks?.[0];
			if (t) {
				onInsert(`**Action item:** [${t.title}](${t.href}) — ${t.assignee_name} (due ${t.due_date})`);
			} else {
				onClose();
			}
			setTimeout(() => onActionCreated?.(), 250);
		} catch {
			actionError = 'Could not create task.';
		} finally {
			actionSaving = false;
		}
	}

	async function submitBoardTask(e: SubmitEvent) {
		e.preventDefault();
		if (boardSaving) return;
		if (!boardTitle.trim()) {
			boardError = 'Enter a task title.';
			return;
		}
		boardSaving = true;
		boardError = '';
		try {
			const fd = new FormData();
			fd.set('title', boardTitle.trim());
			fd.set('due', boardDue || fallbackDueDate());
			fd.set('unassigned', '1');
			const res = await fetch(`/teams/${teamId}/board`, {
				method: 'POST',
				body: fd,
				headers: { accept: 'application/json' }
			});
			if (!res.ok) {
				boardError = 'Could not create unassigned task.';
				return;
			}
			const data = (await res.json()) as { id?: string; title?: string; href?: string; due_date?: string };
			if (data.href && data.title) {
				onInsert(`**Unassigned task:** [${data.title}](${data.href}) (due ${data.due_date ?? boardDue})`);
			} else {
				onClose();
			}
			setTimeout(() => onActionCreated?.(), 250);
		} catch {
			boardError = 'Could not create unassigned task.';
		} finally {
			boardSaving = false;
		}
	}

	/** Handle keyboard navigation inside the popup's dedicated search textbox. */
	function handleMenuInputKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			onClose();
			return;
		}
		if (e.key === 'Backspace' && menuQuery === '') {
			e.preventDefault();
			onClose();
			return;
		}
		if (e.key === ' ' && menuQuery === '') {
			// Typing " / " inserts a literal slash + space back into the editor and closes cleanly.
			e.preventDefault();
			onInsert('/ ');
			return;
		}
		if (e.key === 'ArrowDown' && combinedOptions.length > 0) {
			e.preventDefault();
			activeIdx = activeIdx < 0 ? 0 : (activeIdx + 1) % combinedOptions.length;
			return;
		}
		if (e.key === 'ArrowUp' && combinedOptions.length > 0) {
			e.preventDefault();
			activeIdx = activeIdx <= 0 ? combinedOptions.length - 1 : activeIdx - 1;
			return;
		}
		if (e.key === 'Tab' && combinedOptions.length > 0) {
			e.preventDefault();
			const chosen = activeIdx >= 0 ? combinedOptions[activeIdx] : combinedOptions[0];
			if (chosen) selectOption(chosen);
			return;
		}
		if (e.key === 'Enter') {
			e.preventDefault();
			if (activeIdx >= 0 && combinedOptions[activeIdx]) {
				selectOption(combinedOptions[activeIdx]);
				return;
			}
			const q = menuQuery.trim();
			if (q.length >= 1 && filteredBuiltins.length > 0) {
				filteredBuiltins[0].run();
				return;
			}
			if (q.length >= 2 && semanticRanFor !== `all:${q}`) {
				fetchLinks(q, 'all', true);
			}
		}
	}

	function handleWindowMousedown(e: MouseEvent) {
		if (!open) return;
		const target = e.target as Node | null;
		if (target && paletteEl?.contains(target)) return;
		onClose();
	}

	/** Legacy hook kept as a no-op because SlashMenu now owns its own focused popup textbox. */
	export function handleKey(_e: KeyboardEvent): boolean {
		return false;
	}

	function handleLinkSearchKey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			onClose();
		} else if (e.key === 'ArrowDown' && combinedOptions.length) {
			e.preventDefault();
			activeIdx = activeIdx < 0 ? 0 : (activeIdx + 1) % combinedOptions.length;
		} else if (e.key === 'ArrowUp' && combinedOptions.length) {
			e.preventDefault();
			activeIdx = activeIdx <= 0 ? combinedOptions.length - 1 : activeIdx - 1;
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (activeIdx >= 0 && combinedOptions[activeIdx]) {
				selectOption(combinedOptions[activeIdx]);
				return;
			}
			const q = linkQuery.trim();
			if (q.length >= 2 && semanticRanFor !== `${linkKind}:${q}`) {
				fetchLinks(q, linkKind, true);
			}
		}
	}
</script>

<svelte:window onmousedown={handleWindowMousedown} />

<input
	bind:this={uploadInputEl}
	type="file"
	multiple
	style="display: none;"
	onchange={(e) => handleUploadFiles(e.currentTarget.files)}
/>

{#if open}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="slash-palette"
		bind:this={paletteEl}
		role="dialog"
		aria-label="Slash commands"
		onmousedown={(e) => e.stopPropagation()}
		onkeydown={(e) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				onClose();
			}
		}}
	>
		{#if subView === 'menu'}
			<div class="slash-search-bar">
				<span class="slash-prefix" aria-hidden="true">/</span>
				<input
					bind:this={menuInputEl}
					bind:value={menuQuery}
					class="slash-search-input"
					type="text"
					placeholder="Search commands, tasks, contacts, pages… (Enter for AI search)"
					aria-label="Search slash commands and Hub links"
					autocomplete="off"
					onkeydown={handleMenuInputKey}
				/>
				<button type="button" class="link-btn small" onclick={onClose}>Esc</button>
			</div>
			<div class="slash-list" role="listbox">
				{#if combinedOptions.length === 0}
					<p class="slash-empty">{loadingLinks ? 'Searching…' : 'No matching commands or Hub items.'}</p>
				{:else}
					{#each combinedOptions as opt, i}
						<button
							type="button"
							class="slash-item"
							class:active={i === activeIdx}
							role="option"
							aria-selected={i === activeIdx}
							onmouseenter={() => (activeIdx = i)}
							onmousedown={(e) => {
								e.preventDefault();
								e.stopPropagation();
								selectOption(opt);
							}}
						>
							<div class="slash-item-main">
								<span class="slash-item-title">
									{opt.type === 'cmd'
										? opt.cmd.label
										: opt.type === 'semantic'
											? `Semantic search for “${opt.q}”`
											: opt.item.title}
								</span>
								<span class="slash-item-hint">
									{opt.type === 'cmd'
										? opt.cmd.hint
										: opt.type === 'semantic'
											? 'Press Enter to search across KB, meetings, tasks & emails with AI'
											: opt.item.subtitle}
								</span>
							</div>
							<span class="slash-badge">
								{opt.type === 'cmd'
									? opt.cmd.badge
									: opt.type === 'semantic'
										? 'Enter ↵'
										: opt.item.semantic
											? `${KIND_LABELS[opt.item.kind]} · AI`
											: KIND_LABELS[opt.item.kind]}
							</span>
						</button>
					{/each}
				{/if}
			</div>
		{:else if subView === 'ai'}
			<form class="slash-form" onsubmit={submitAiCommand}>
				<div class="slash-head">
					<span class="slash-head-label" style="display: inline-flex; align-items: center; gap: 6px;">
						<img src="/badge.svg" alt="" width="16" height="15" />Ask Badge
					</span>
					<button type="button" class="link-btn small" onclick={onClose}>Close</button>
				</div>
				{#if currentLine}
					<p class="slash-ai-ctx">Using current note: “{currentLine.replace(/\s+/g, ' ').slice(0, 140)}{currentLine.length > 140 ? '…' : ''}”</p>
				{/if}
				{#if aiError}<p class="bad" style="margin: 0; font-size: 0.85rem;">{aiError}</p>{/if}
				<input
					bind:this={aiInputEl}
					bind:value={aiPrompt}
					placeholder="e.g. Create 3 subteams Browser, Mobile, and Desktop in Product Design"
					maxlength={800}
					aria-label="Instruction for Badge"
					onkeydown={(e) => e.key === 'Escape' && onClose()}
				/>
				{#if aiStatus}
					<p class="slash-ai-status">{aiStatus}</p>
				{/if}
				{#if aiSteps.length > 0}
					<div class="slash-ai-steps">
						{#each aiSteps as s}
							<div class="slash-ai-step" class:ok={s.ok} class:err={!s.ok}>
								<span>{s.ok ? '✓' : '✕'} <code>{s.tool}</code></span>
								{#if s.summary}<span class="slash-ai-step-detail">{s.summary}</span>{/if}
							</div>
						{/each}
					</div>
				{/if}
				{#if aiReply}
					<p class="slash-ai-reply">{aiReply}</p>
				{/if}
				<div class="slash-form-actions">
					<button class="btn small primary" disabled={aiRunning || !aiPrompt.trim()}>
						{aiRunning ? 'Running MCP tools…' : aiReply ? 'Run again' : 'Run action'}
					</button>
					{#if aiReply}
						<button type="button" class="btn small" onclick={() => onInsert(aiReply)}>Insert into note</button>
					{/if}
					<button type="button" class="btn small ghost" onclick={() => (subView = 'menu')}>Back</button>
				</div>
			</form>
		{:else if subView === 'action'}
			<form class="slash-form" onsubmit={submitAction}>
				<div class="slash-head">
					<span class="slash-head-label">Assign task</span>
					<button type="button" class="link-btn small" onclick={onClose}>Cancel</button>
				</div>
				{#if actionError}<p class="bad" style="margin: 0; font-size: 0.85rem;">{actionError}</p>{/if}
				<div class="slash-form-grid">
					<input
						bind:this={actionTitleEl}
						bind:value={actionTitle}
						placeholder="What needs to happen?"
						maxlength={200}
						aria-label="Task title"
					/>
					<select bind:value={actionAssignee} aria-label="Assignee">
						<option value="">Assign to…</option>
						{#each actionPeople as p (p.id)}
							<option value={String(p.id)}>{p.name}</option>
						{/each}
					</select>
					<input type="date" bind:value={actionDue} aria-label="Due date" />
				</div>
				<div class="slash-form-actions">
					<button type="submit" class="btn small primary" disabled={actionSaving}>{actionSaving ? 'Assigning…' : 'Assign & insert link'}</button>
					<button type="button" class="btn small ghost" onclick={() => (subView = 'menu')}>Back</button>
				</div>
			</form>
		{:else if subView === 'board'}
			<form class="slash-form" onsubmit={submitBoardTask}>
				<div class="slash-head">
					<span class="slash-head-label">Create unassigned team task</span>
					<button type="button" class="link-btn small" onclick={onClose}>Cancel</button>
				</div>
				{#if boardError}<p class="bad" style="margin: 0; font-size: 0.85rem;">{boardError}</p>{/if}
				<div class="slash-form-grid slash-form-grid-2">
					<input
						bind:this={boardTitleEl}
						bind:value={boardTitle}
						placeholder="Unassigned task title"
						maxlength={200}
						aria-label="Task title"
					/>
					<input type="date" bind:value={boardDue} aria-label="Due date" />
				</div>
				<div class="slash-form-actions">
					<button type="submit" class="btn small primary" disabled={boardSaving}>{boardSaving ? 'Creating…' : 'Create & insert link'}</button>
					<button type="button" class="btn small ghost" onclick={() => (subView = 'menu')}>Back</button>
				</div>
			</form>
		{:else if subView === 'carry'}
			<form class="slash-form" onsubmit={submitCarryToMeeting}>
				<div class="slash-head">
					<span class="slash-head-label">Add to other meetings' agendas</span>
					<button type="button" class="link-btn small" onclick={onClose}>Cancel</button>
				</div>
				{#if carryError}<p class="bad" style="margin: 0; font-size: 0.85rem;">{carryError}</p>{/if}
				<input
					bind:this={carryInputEl}
					bind:value={carryText}
					placeholder="Agenda item to add to the selected meetings"
					maxlength={320}
					aria-label="Agenda item text"
					onkeydown={(e) => e.key === 'Escape' && onClose()}
				/>
				<div class="slash-bulk-bar">
					<input
						bind:value={carrySearch}
						placeholder="Filter meetings (e.g. All Leads, Sunday, Hardware…)"
						aria-label="Filter target meetings"
						onkeydown={(e) => e.key === 'Escape' && onClose()}
					/>
					<button type="button" class="btn small ghost" onclick={selectAllCarryVisible} disabled={carryMeetings.length === 0}>
						Select all
					</button>
					{#if carrySelectedList.length > 0}
						<button type="button" class="link-btn small" onclick={clearCarrySelection}>Clear ({carrySelectedList.length})</button>
					{/if}
				</div>
				<div class="slash-list slash-check-list" role="listbox" aria-multiselectable="true">
					{#if carryMeetings.length === 0}
						<p class="slash-empty">No matching meetings.</p>
					{:else}
						{#each carryMeetings as mt (mt.id)}
							{@const checked = Boolean(carrySelected[mt.id])}
							<label class="slash-check-item" class:selected={checked}>
								<input type="checkbox" {checked} onchange={() => toggleCarryMeeting(mt)} />
								<div class="slash-item-main">
									<span class="slash-item-title">{mt.title}</span>
									<span class="slash-item-hint">{mt.subtitle}</span>
								</div>
							</label>
						{/each}
					{/if}
				</div>
				<div class="slash-form-actions">
					<button class="btn small primary" disabled={carrySaving || carrySelectedList.length === 0}>
						{carrySaving
							? 'Adding…'
							: carrySelectedList.length === 0
								? 'Select meetings above'
								: `Add to ${carrySelectedList.length} ${carrySelectedList.length === 1 ? 'meeting' : 'meetings'}`}
					</button>
					<button type="button" class="btn small ghost" onclick={() => (subView = 'menu')}>Back</button>
				</div>
			</form>
		{:else if subView === 'link'}
			<div class="slash-form">
				<div class="slash-head">
					<span class="slash-head-label">Link {linkKind === 'all' ? 'Hub item' : linkKind === 'meeting' ? 'meetings (select one or more)' : KIND_LABELS[linkKind]}</span>
					<button type="button" class="link-btn small" onclick={() => (subView = 'menu')}>Back</button>
				</div>
				{#if linkKind === 'meeting'}
					<div class="slash-bulk-bar">
						<input
							bind:this={linkSearchEl}
							bind:value={linkQuery}
							placeholder="Filter meetings…"
							aria-label="Search meetings"
							onkeydown={(e) => e.key === 'Escape' && onClose()}
						/>
						<button type="button" class="btn small ghost" onclick={selectAllLinkVisible} disabled={remoteItems.length === 0}>
							Select all
						</button>
						{#if linkSelectedList.length > 0}
							<button type="button" class="link-btn small" onclick={() => (linkSelected = {})}>Clear ({linkSelectedList.length})</button>
						{/if}
					</div>
					<div class="slash-list slash-check-list" role="listbox" aria-multiselectable="true">
						{#if remoteItems.length === 0}
							<p class="slash-empty">{loadingLinks ? 'Searching…' : 'No matches found.'}</p>
						{:else}
							{#each remoteItems as mt (mt.id)}
								{@const checked = Boolean(linkSelected[mt.id])}
								<label class="slash-check-item" class:selected={checked}>
									<input type="checkbox" {checked} onchange={() => toggleLinkMeeting(mt)} />
									<div class="slash-item-main">
										<span class="slash-item-title">{mt.title}</span>
										<span class="slash-item-hint">{mt.subtitle}</span>
									</div>
								</label>
							{/each}
						{/if}
					</div>
					<div class="slash-form-actions">
						<button type="button" class="btn small primary" disabled={linkSelectedList.length === 0} onclick={insertSelectedMeetingLinks}>
							{linkSelectedList.length === 0
								? 'Select meetings above'
								: `Insert ${linkSelectedList.length} ${linkSelectedList.length === 1 ? 'meeting link' : 'meeting links'}`}
						</button>
						<button type="button" class="btn small ghost" onclick={() => (subView = 'menu')}>Back</button>
					</div>
				{:else}
					<input
						bind:this={linkSearchEl}
						bind:value={linkQuery}
						placeholder="Search by name or title…"
						aria-label="Search Hub items"
						onkeydown={handleLinkSearchKey}
					/>
					<div class="slash-list" role="listbox">
						{#if combinedOptions.length === 0}
							<p class="slash-empty">{loadingLinks ? 'Searching…' : 'No matches found.'}</p>
						{:else}
							{#each combinedOptions as opt, i}
								{#if opt.type === 'link'}
									<button
										type="button"
										class="slash-item"
										class:active={i === activeIdx}
										role="option"
										aria-selected={i === activeIdx}
										onmouseenter={() => (activeIdx = i)}
										onmousedown={(e) => {
											e.preventDefault();
											selectOption(opt);
										}}
									>
										<div class="slash-item-main">
											<span class="slash-item-title">{opt.item.title}</span>
											<span class="slash-item-hint">{opt.item.subtitle}</span>
										</div>
										<span class="slash-badge">{KIND_LABELS[opt.item.kind]}</span>
									</button>
								{/if}
							{/each}
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>
{/if}

<style>
	.slash-palette {
		position: fixed;
		bottom: 24px;
		left: 50%;
		transform: translateX(-50%);
		width: min(680px, calc(100vw - 32px));
		z-index: 10050;
		border-radius: 14px;
		border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 45%, var(--line));
		background: var(--surface);
		box-shadow: 0 18px 48px rgba(0, 0, 0, 0.65);
		overflow: hidden;
		font-size: 0.92rem;
		line-height: 1.4;
	}
	.slash-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 8px 12px;
		border-bottom: 1px solid var(--line);
		background: color-mix(in srgb, var(--surface-2) 60%, var(--bg));
	}
	.slash-search-bar {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 12px;
		border-bottom: 1px solid var(--line);
		background: color-mix(in srgb, var(--surface-2) 70%, var(--bg));
	}
	.slash-prefix {
		font-weight: 800;
		font-size: 1rem;
		color: var(--accent, #ff6b5f);
		user-select: none;
	}
	.slash-search-input {
		flex: 1;
		min-width: 0;
		border: 0 !important;
		background: transparent !important;
		box-shadow: none !important;
		padding: 4px 0 !important;
		min-height: 0 !important;
		font-size: 0.94rem;
		color: var(--fg);
	}
	.slash-search-input:focus {
		outline: none !important;
		box-shadow: none !important;
	}
	.slash-head-label {
		font-size: 0.78rem;
		font-weight: 600;
		color: var(--muted);
	}
	.slash-list {
		max-height: 280px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		padding: 4px;
	}
	.slash-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		width: 100%;
		text-align: left;
		padding: 8px 10px;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: var(--fg);
		cursor: pointer;
	}
	.slash-item.active,
	.slash-item:hover {
		background: color-mix(in srgb, var(--blue, #60a5fa) 16%, var(--raised));
	}
	.slash-item-main {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.slash-item-title {
		font-weight: 600;
		font-size: 0.9rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.slash-item-hint {
		font-size: 0.78rem;
		color: var(--muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.slash-badge {
		flex-shrink: 0;
		font-size: 0.72rem;
		font-weight: 600;
		padding: 2px 7px;
		border-radius: 999px;
		background: var(--raised);
		color: var(--muted);
		border: 1px solid var(--line);
	}
	.slash-empty {
		margin: 0;
		padding: 12px;
		font-size: 0.85rem;
		color: var(--muted);
	}
	.slash-form {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 10px 12px 12px;
	}
	.slash-form > .slash-head {
		margin: -10px -12px 0;
	}
	.slash-form-grid {
		display: grid;
		grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 0.9fr);
		gap: 8px;
	}
	.slash-form-grid-2 {
		grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
	}
	@media (max-width: 680px) {
		.slash-form-grid,
		.slash-form-grid-2 {
			grid-template-columns: 1fr;
		}
	}
	.slash-form-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.slash-bulk-bar {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.slash-bulk-bar input {
		flex: 1 1 auto;
		min-width: 0;
	}
	.slash-check-list {
		max-height: 210px;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: color-mix(in srgb, var(--surface-2) 45%, var(--bg));
	}
	.slash-check-item {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 7px 10px;
		border-radius: 7px;
		cursor: pointer;
	}
	.slash-check-item:hover {
		background: color-mix(in srgb, var(--blue, #60a5fa) 12%, var(--raised));
	}
	.slash-check-item.selected {
		background: color-mix(in srgb, var(--blue, #60a5fa) 18%, var(--raised));
	}
	.slash-check-item input[type='checkbox'] {
		width: 16px;
		height: 16px;
		flex: 0 0 auto;
		accent-color: var(--accent, #e53935);
		cursor: pointer;
	}
	.slash-ai-ctx {
		margin: 0;
		font-size: 0.78rem;
		color: var(--muted);
		padding: 6px 9px;
		border-radius: 7px;
		background: color-mix(in srgb, var(--blue, #60a5fa) 10%, var(--surface-2));
		border: 1px solid color-mix(in srgb, var(--blue, #60a5fa) 22%, var(--line));
	}
	.slash-ai-status {
		margin: 0;
		font-size: 0.82rem;
		color: var(--blue, #60a5fa);
	}
	.slash-ai-steps {
		display: flex;
		flex-direction: column;
		gap: 5px;
		max-height: 150px;
		overflow-y: auto;
	}
	.slash-ai-step {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		font-size: 0.78rem;
		padding: 5px 9px;
		border-radius: 8px;
		background: color-mix(in srgb, var(--good, #34d399) 12%, var(--surface));
		color: var(--good, #34d399);
		border: 1px solid color-mix(in srgb, var(--good, #34d399) 28%, var(--line));
	}
	.slash-ai-step-detail {
		color: var(--muted);
		font-weight: 400;
	}
	.slash-ai-step.err {
		background: color-mix(in srgb, var(--bad, #f87171) 14%, var(--surface));
		color: var(--bad, #f87171);
		border-color: color-mix(in srgb, var(--bad, #f87171) 30%, var(--line));
	}
	.slash-ai-reply {
		margin: 0;
		padding: 8px 10px;
		border-radius: 8px;
		background: color-mix(in srgb, var(--surface-2) 70%, var(--bg));
		border: 1px solid var(--line);
		font-size: 0.88rem;
		color: var(--fg);
	}
</style>
