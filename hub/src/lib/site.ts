export type { Field, HubTeam, Section } from './server/site.ts';

export const SITE = 'https://agenticaiuw.com';
export const PAGE_HREF: Record<string, string> = { 'Every page': '/', Home: '/', Teams: '/teams/', Events: '/events/', Join: '/join/', Partners: '/partners/' };

export type Edit = { id: number; name: string | null; edited_at: string } | null;
export type DiffPart = { t: 'same' | 'del' | 'ins'; s: string };
export type ShownChange = { label: string; before: string; after: string; parts: DiffPart[] };
export type HistoryEntry = { id: number; section: string; sectionTitle: string; name: string | null; edited_at: string; note: string; restored_from: number | null; live: boolean; total: number; changes: ShownChange[] };

export type Sources = Record<string, { title: string; href: string }>;
const SOURCE_GROUPS: Record<string, string[]> = {
	club: ['club', 'short_name', 'university', 'founded', 'motto'],
	vision: ['vision', 'summary', 'vision_source'],
	project: ['hive_goal', 'hive_semester', 'hive_repo'],
	links: ['email', 'social', 'social_channels'],
	teams: ['team_overview', 'teams', 'teams_sentence'],
	board: ['board', 'board_sentence'],
	stats: ['stats_sentence', 'stat'],
	join: ['join_steps', 'join_eligibility'],
	press: ['press_story', 'press_url'],
	partners: ['partnerships']
};
const sourceOwner = new Map(Object.entries(SOURCE_GROUPS).flatMap(([sec, names]) => names.map((n) => [n, sec] as const)));
const TOKEN = /\{\{\s*([a-z_]+)(?::([^}]+))?\s*\}\}/gi;

export const referencedSources = (text: string, sources: Sources) =>
	[...new Set(Array.from(text.matchAll(TOKEN), (m) => sources[sourceOwner.get(m[1].toLowerCase()) ?? '']).filter(Boolean))];

export type Live = Record<string, string>;

export const fillLive = (text: string, live: Live) =>
	text.replace(TOKEN, (m, name: string, arg?: string) => live[arg === undefined ? name.toLowerCase() : `${name.toLowerCase()}:${arg.trim().toLowerCase()}`] ?? (name.toLowerCase() === 'team_overview' && /^\d+$/.test(arg?.trim() ?? '') ? '' : m));

export const hasLive = (text: string | null | undefined) => !!text && /\{\{\s*[a-z_]+/i.test(text);

export type Audience = 'members' | 'execs';
export type KbTerminology = { hubLabel: string; sectionLabel: string; pageLabel: string; blockLabel: string; fieldLabel: string };
export type KbFieldNode = { k: string; label: string; hint?: string; fields?: KbFieldNode[] };
export type KbBlockNode = { key: string; title: string; where: string; fields: KbFieldNode[] };
export type KbPageNode = { id?: number; slug: string; title: string; audience: Audience; teamId?: number | null; removed?: boolean; blocks: KbBlockNode[] };
export type KbSectionNode = { name: string; description?: string; pages: KbPageNode[] };
export type KbStructureDocument = { terminology: KbTerminology; sections: KbSectionNode[] };

export function move<T>(list: T[], i: number, by: number) {
	const j = i + by;
	if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
}

export function parseDoc(raw: string | null | undefined): KbStructureDocument | null {
	if (!raw) return null;
	try {
		const d = JSON.parse(raw);
		return d && typeof d === 'object' && Array.isArray(d.sections) ? (d as KbStructureDocument) : null;
	} catch {
		return null;
	}
}

export const slugPreview = (s: string) =>
	s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'page';


export type DiffLine = { kind: 'same' | 'add' | 'del'; oldLine: number | null; newLine: number | null; text: string };
export type DiffHunk = { header: string; lines: DiffLine[] };

export function diffLines(before: string, after: string): { added: number; removed: number; lines: DiffLine[] } {
	const split = (t: string) => (t === '' ? [] : t.replace(/\r\n/g, '\n').split('\n'));
	const a = split(before), b = split(after);
	let start = 0, endA = a.length - 1, endB = b.length - 1;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	while (endA >= start && endB >= start && a[endA] === b[endB]) { endA--; endB--; }
	const lines: DiffLine[] = [];
	for (let i = 0; i < start; i++) lines.push({ kind: 'same', oldLine: i + 1, newLine: i + 1, text: a[i] });
	const midA = a.slice(start, endA + 1), midB = b.slice(start, endB + 1);
	let added = 0, removed = 0;
	const pushDel = (i: number) => (lines.push({ kind: 'del', oldLine: start + i + 1, newLine: null, text: midA[i] }), removed++);
	const pushAdd = (j: number) => (lines.push({ kind: 'add', oldLine: null, newLine: start + j + 1, text: midB[j] }), added++);
	if (midA.length * midB.length > 250_000) {
		for (let i = 0; i < midA.length; i++) pushDel(i);
		for (let j = 0; j < midB.length; j++) pushAdd(j);
	} else if (midA.length || midB.length) {
		const m = midA.length, n = midB.length, stride = n + 1;
		const dp = new Int32Array((m + 1) * stride);
		for (let i = m - 1; i >= 0; i--) {
			for (let j = n - 1; j >= 0; j--) {
				dp[i * stride + j] = midA[i] === midB[j] ? dp[(i + 1) * stride + j + 1] + 1 : Math.max(dp[(i + 1) * stride + j], dp[i * stride + j + 1]);
			}
		}
		let i = 0, j = 0;
		while (i < m && j < n) {
			if (midA[i] === midB[j]) { lines.push({ kind: 'same', oldLine: start + i + 1, newLine: start + j + 1, text: midA[i] }); i++; j++; }
			else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) pushDel(i++);
			else pushAdd(j++);
		}
		while (i < m) pushDel(i++);
		while (j < n) pushAdd(j++);
	}
	for (let k = 0; k < a.length - 1 - endA; k++) lines.push({ kind: 'same', oldLine: endA + 2 + k, newLine: endB + 2 + k, text: a[endA + 1 + k] });
	return { added, removed, lines };
}

export function diffHunks(lines: DiffLine[], context = 2): DiffHunk[] {
	const ranges: [number, number][] = [];
	for (let i = 0; i < lines.length; i++) {
		if (lines[i].kind === 'same') continue;
		const lo = Math.max(0, i - context), hi = Math.min(lines.length - 1, i + context);
		if (ranges.length && lo <= ranges[ranges.length - 1][1] + 1) ranges[ranges.length - 1][1] = hi;
		else ranges.push([lo, hi]);
	}
	return ranges.map(([lo, hi]) => {
		const slice = lines.slice(lo, hi + 1);
		const oldStart = slice.find((l) => l.oldLine !== null)?.oldLine ?? 0;
		const newStart = slice.find((l) => l.newLine !== null)?.newLine ?? 0;
		return { header: `@@ -${oldStart},${slice.filter((l) => l.kind !== 'add').length} +${newStart},${slice.filter((l) => l.kind !== 'del').length} @@`, lines: slice };
	});
}
