import { formatDate } from '$lib/dates';
import { docToPlainText, isRichHtml } from '$lib/doc-html';
import { isExec } from '$lib/perm';
import { all, MEETING_VISIBLE, visible } from '$lib/server/db';
import type { Viewer } from '$lib/types';

export type Backlink = {
	kind: 'meeting' | 'kb';
	title: string;
	subtitle: string;
	href: string;
	snippet: string;
};

/**
 * Finds visible meetings (agendas, notes, written updates) and Knowledge Base pages
 * that link to `targetPath` (e.g. `/handbook/product-design`, `/teams/5`, `/tasks/42`, `/meetings/18`).
 */
export async function backlinksFor(db: D1Database, v: Viewer, targetPath: string, excludeMeetingId?: number): Promise<Backlink[]> {
	const token = `(${targetPath})`;
	const like = `%${token}%`;
	const exec = isExec(v);

	const [meetings, updates, kbPages] = await Promise.all([
		all<{ id: number; title: string; date: string; agenda: string; notes: string }>(
			db,
			`SELECT m.id, m.title, m.date, m.agenda, m.notes
			 FROM meetings m
			 WHERE (m.agenda LIKE ?2 OR m.notes LIKE ?2) AND ${visible(v, MEETING_VISIBLE)}
			 ORDER BY m.date DESC, m.id DESC LIMIT 20`,
			v.id,
			like
		).catch(() => []),
		all<{ meeting_id: number; meeting_title: string; meeting_date: string; author: string; body: string }>(
			db,
			`SELECT m.id AS meeting_id, m.title AS meeting_title, m.date AS meeting_date, mb.name AS author, u.body
			 FROM meeting_updates u
			 JOIN meetings m ON m.id = u.meeting_id
			 JOIN members mb ON mb.id = u.member_id
			 WHERE u.body LIKE ?2 AND ${visible(v, MEETING_VISIBLE)}
			 ORDER BY m.date DESC, u.updated_at DESC LIMIT 20`,
			v.id,
			like
		).catch(() => []),
		all<{ slug: string; title: string; area: string; body: string }>(
			db,
			`SELECT p.slug, p.title, p.area,
			        (SELECT v.body FROM kb_versions v WHERE v.page_id = p.id ORDER BY v.id DESC LIMIT 1) AS body
			 FROM kb_pages p
			 WHERE p.removed_at = ''
			   AND (p.audience = 'members' OR ?1)
			   AND EXISTS (
			       SELECT 1 FROM kb_versions v
			       WHERE v.page_id = p.id AND v.id = (SELECT MAX(v2.id) FROM kb_versions v2 WHERE v2.page_id = p.id)
			         AND v.body LIKE ?2
			   )
			 ORDER BY p.title LIMIT 15`,
			exec ? 1 : 0,
			like
		).catch(() => [])
	]);

	const out: Backlink[] = [];
	const seen = new Set<string>();

	const extractLine = (text: string) => {
		if (isRichHtml(text)) {
			const blocks = text.split(/<\/(?:p|li|h[1-6]|blockquote|div)>/i);
			for (const b of blocks) {
				if (b.includes(token)) {
					const clean = docToPlainText(`${b}</p>`).split('\n')[0]?.trim() ?? '';
					if (clean) return clean;
				}
			}
			return '';
		}
		for (const raw of text.split(/\r?\n/)) {
			const line = raw.trim();
			if (line.includes(token)) return line;
		}
		return '';
	};

	for (const m of meetings) {
		if (excludeMeetingId && m.id === excludeMeetingId) continue;
		const snippet = extractLine(`${m.agenda}\n${m.notes}`);
		const key = `m:${m.id}:${snippet}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({
			kind: 'meeting',
			title: m.title,
			subtitle: formatDate(m.date),
			href: `/meetings/${m.id}#agenda`,
			snippet
		});
	}
	for (const u of updates) {
		if (excludeMeetingId && u.meeting_id === excludeMeetingId) continue;
		const snippet = extractLine(u.body);
		const key = `u:${u.meeting_id}:${u.author}:${snippet}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({
			kind: 'meeting',
			title: `${u.meeting_title} (${u.author}'s update)`,
			subtitle: formatDate(u.meeting_date),
			href: `/meetings/${u.meeting_id}#updates`,
			snippet
		});
	}
	for (const k of kbPages) {
		if (targetPath === `/handbook/${k.slug}`) continue;
		const snippet = extractLine(k.body ?? '');
		out.push({
			kind: 'kb',
			title: k.title,
			subtitle: `Knowledge base${k.area ? ` · ${k.area}` : ''}`,
			href: `/handbook/${k.slug}`,
			snippet
		});
	}

	return out.slice(0, 25);
}
