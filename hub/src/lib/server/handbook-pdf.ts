// The whole knowledge base as one PDF handbook, built from the database on every request,
// so the download is always the current text. Only the pages the reader may see are included.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { all } from './db.ts';
import { fillLive, type Live } from '../live.ts';
import { applySectionOverrides, loadKbConfig } from './kb-structure.ts';
import { SECTIONS, type Field, type Section } from './site/schema.ts';
import { siteFeed } from './website.ts';

type Row = { id: number; title: string; area: string; audience: string; body: string | null; team_id: number | null };
type Run = { text: string; bold: boolean };
type Data = Record<string, unknown>;

function inlineItemMd(fields: Field[], entry: Data, live: Live): string {
	const parts: string[] = [];
	if (entry.name && fields.some((f) => f.t === 'member' || f.t === 'team')) {
		parts.push(`**${String(entry.name).trim()}**`);
	}
	for (const f of fields) {
		if (f.t === 'list' || f.t === 'group' || f.t === 'strings' || f.t === 'member' || f.t === 'team') continue;
		const v = fillLive(String(entry[f.k] ?? ''), live).trim();
		if (!v || v === 'false') continue;
		if (!parts.length) parts.push(`**${v}**`);
		else parts.push(v);
	}
	return parts.join(' — ');
}

function fieldsToMd(fields: Field[], entry: Data, live: Live): string[] {
	const lines: string[] = [];
	for (const f of fields) {
		const val = entry[f.k];
		if (f.t === 'member' || f.t === 'team') {
			if (entry.name) lines.push(`**${f.label}:** ${String(entry.name).trim()}`);
		} else if (f.t === 'list' && Array.isArray(val) && val.length) {
			lines.push('', `### ${f.label}`);
			for (const item of val as Data[]) {
				const line = inlineItemMd(f.fields, item ?? {}, live);
				if (line) lines.push(`- ${line}`);
			}
			lines.push('');
		} else if (f.t === 'group' && val && typeof val === 'object') {
			const sub = fieldsToMd(f.fields, val as Data, live);
			if (sub.length) lines.push('', `### ${f.label}`, ...sub, '');
		} else if (f.t === 'strings' && Array.isArray(val) && val.length) {
			lines.push('', `### ${f.label}`);
			for (const s of val) {
				const text = fillLive(String(s ?? ''), live).trim();
				if (text) lines.push(`- ${text}`);
			}
			lines.push('');
		} else if (val !== '' && val !== null && val !== undefined && (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')) {
			const text = typeof val === 'boolean' ? (val ? 'Yes' : 'No') : fillLive(String(val), live).trim();
			if (!text) continue;
			if (text.includes('\n')) lines.push('', `**${f.label}**`, text, '');
			else lines.push(`**${f.label}:** ${text}`);
		}
	}
	return lines;
}

function sectionToMd(section: Section, data: Data | undefined, live: Live): string {
	if (!data) return '';
	if (section.key === 'stats') {
		const items = Array.isArray(data.items) ? (data.items as Data[]) : [];
		const rows = items
			.map((r) => {
				const n = Number(r.n);
				const label = fillLive(String(r.label ?? ''), live).trim();
				if (!label || !Number.isFinite(n)) return '';
				return `- **${r.approx ? '~' : ''}${n.toLocaleString('en-US')}** ${label}`;
			})
			.filter(Boolean);
		return rows.length ? `## ${section.title}\n\n${rows.join('\n')}` : '';
	}
	const fields = section.key === 'teams' ? section.fields.filter((f) => f.k !== 'items') : section.fields;
	const entry =
		section.key === 'join' &&
		typeof data.lede === 'string' &&
		typeof data.eligibility === 'string' &&
		data.eligibility.trim() &&
		data.lede.trim().endsWith(data.eligibility.trim())
			? { ...data, lede: data.lede.trim().slice(0, -data.eligibility.trim().length).trim() }
			: data;
	const body = fieldsToMd(fields, entry, live).join('\n').replace(/\n{3,}/g, '\n\n').trim();
	return body ? `## ${section.title}\n\n${body}` : '';
}

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN_X = 64;
const MARGIN_TOP = 70;
const MARGIN_BOTTOM = 64;
const TEXT_W = PAGE_W - MARGIN_X * 2;
const INK = rgb(0.1, 0.1, 0.1);
const MUTED = rgb(0.42, 0.42, 0.42);
const ACCENT = rgb(0.82, 0.07, 0.11);

/** Standard PDF fonts only know Windows-1252; swap the common characters they lack and drop the rest. */
const REPLACE: Record<string, string> = { '\u2192': '->', '\u2190': '<-', '\u2264': '<=', '\u2265': '>=', '\u2248': '~', '\u00a0': ' ', '\u2015': '-', '\u2212': '-', '\u2713': 'v', '\u2715': 'x', '\u00d7': 'x' };
function clean(text: string, font: PDFFont, cache: Map<string, boolean>) {
	let out = '';
	for (const ch of text.normalize('NFC')) {
		const c = REPLACE[ch] ?? ch;
		let ok = cache.get(c);
		if (ok === undefined) {
			try {
				font.encodeText(c);
				ok = true;
			} catch {
				ok = false;
			}
			cache.set(c, ok);
		}
		if (ok) out += c;
	}
	return out;
}

/** **bold**, [text](link) and `code` reduced to plain runs with a bold flag. */
function inlineRuns(md: string): Run[] {
	const text = md.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/(^|\s)_([^_]+)_(?=\s|$)/g, '$1$2');
	const runs: Run[] = [];
	const parts = text.split(/(\*\*[^*]+\*\*)/g);
	for (const part of parts) {
		if (!part) continue;
		if (part.startsWith('**') && part.endsWith('**') && part.length > 4) runs.push({ text: part.slice(2, -2), bold: true });
		else runs.push({ text: part.replace(/\*([^*]+)\*/g, '$1'), bold: false });
	}
	return runs;
}

class Writer {
	doc: PDFDocument;
	regular: PDFFont;
	bold: PDFFont;
	page!: PDFPage;
	y = 0;
	cacheR = new Map<string, boolean>();
	cacheB = new Map<string, boolean>();
	footer: string;

	constructor(doc: PDFDocument, regular: PDFFont, bold: PDFFont, footer: string) {
		this.doc = doc;
		this.regular = regular;
		this.bold = bold;
		this.footer = footer;
	}

	newPage() {
		this.page = this.doc.addPage([PAGE_W, PAGE_H]);
		this.y = PAGE_H - MARGIN_TOP;
	}

	ensure(h: number) {
		if (this.y - h < MARGIN_BOTTOM) this.newPage();
	}

	font(bold: boolean) {
		return bold ? this.bold : this.regular;
	}

	clean(text: string, bold: boolean) {
		return clean(text, this.font(bold), bold ? this.cacheB : this.cacheR);
	}

	/** Lays out runs word by word, wrapping at the text width, starting `indent` points in. */
	paragraph(runs: Run[], opts: { size?: number; color?: ReturnType<typeof rgb>; indent?: number; lead?: number; gapAfter?: number; prefix?: string } = {}) {
		const size = opts.size ?? 10.5;
		const lead = opts.lead ?? size * 1.45;
		const indent = opts.indent ?? 0;
		const color = opts.color ?? INK;
		const words: { text: string; bold: boolean; space: boolean }[] = [];
		for (const r of runs) {
			const t = this.clean(r.text, r.bold);
			const pieces = t.split(/(\s+)/);
			for (const p of pieces) {
				if (!p) continue;
				if (/^\s+$/.test(p)) {
					if (words.length) words[words.length - 1].space = true;
				} else words.push({ text: p, bold: r.bold, space: false });
			}
		}
		if (!words.length) return;
		const maxW = TEXT_W - indent;
		const lines: (typeof words)[] = [];
		let line: typeof words = [];
		let width = 0;
		const spaceW = this.regular.widthOfTextAtSize(' ', size);
		for (const w of words) {
			const ww = this.font(w.bold).widthOfTextAtSize(w.text, size);
			const prev = line[line.length - 1];
			const add = (prev?.space ? spaceW : 0) + ww;
			if (line.length && width + add > maxW) {
				lines.push(line);
				line = [];
				width = 0;
			}
			width += line.length ? (line[line.length - 1].space ? spaceW : 0) + ww : ww;
			line.push(w);
		}
		if (line.length) lines.push(line);

		lines.forEach((ln, li) => {
			this.ensure(lead);
			this.y -= lead;
			if (li === 0 && opts.prefix) {
				const p = this.clean(opts.prefix, false);
				this.page.drawText(p, { x: MARGIN_X + indent - this.regular.widthOfTextAtSize(p, size) - 5, y: this.y, size, font: this.regular, color: MUTED });
			}
			let x = MARGIN_X + indent;
			ln.forEach((w, wi) => {
				const f = this.font(w.bold);
				this.page.drawText(w.text, { x, y: this.y, size, font: f, color });
				x += f.widthOfTextAtSize(w.text, size);
				if (w.space && wi < ln.length - 1) x += spaceW;
			});
		});
		this.y -= opts.gapAfter ?? size * 0.6;
	}

	rule() {
		this.ensure(12);
		this.y -= 6;
		this.page.drawLine({ start: { x: MARGIN_X, y: this.y }, end: { x: PAGE_W - MARGIN_X, y: this.y }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
		this.y -= 8;
	}

	/** One knowledge-base page's Markdown. */
	markdown(md: string) {
		const lines = md.replace(/\r\n?/g, '\n').split('\n');
		let para: string[] = [];
		const flush = () => {
			if (para.length) {
				para.forEach((line, idx) => {
					this.paragraph(inlineRuns(line), { gapAfter: idx < para.length - 1 ? 2.5 : undefined });
				});
				para = [];
			}
		};
		for (const raw of lines) {
			const line = raw.replace(/\t/g, '    ');
			const trimmed = line.trim();
			if (!trimmed) {
				flush();
				continue;
			}
			const h = /^(#{1,6})\s+(.*)$/.exec(trimmed);
			if (h) {
				flush();
				const level = h[1].length;
				const size = level === 1 ? 15 : level === 2 ? 13 : 11.5;
				this.ensure(size * 3);
				this.y -= level <= 2 ? 6 : 3;
				this.paragraph([{ text: h[2].replace(/\*\*/g, ''), bold: true }], { size, gapAfter: 4 });
				continue;
			}
			if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
				flush();
				this.rule();
				continue;
			}
			const bullet = /^(\s*)[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/.exec(line);
			const numbered = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line);
			if (bullet || numbered) {
				flush();
				const depth = Math.min(4, Math.floor(((bullet ?? numbered)![1].length) / 2));
				const indent = 16 + depth * 16;
				if (bullet) {
					const box = bullet[2] === undefined ? '\u2022' : bullet[2].trim() ? '[x]' : '[ ]';
					this.paragraph(inlineRuns(bullet[3]), { indent, prefix: box, gapAfter: 2.5 });
				} else {
					this.paragraph(inlineRuns(numbered![3]), { indent, prefix: `${numbered![2]}.`, gapAfter: 2.5 });
				}
				continue;
			}
			const quote = /^>\s?(.*)$/.exec(trimmed);
			if (quote) {
				flush();
				this.paragraph(inlineRuns(quote[1]), { indent: 14, color: MUTED, gapAfter: 3 });
				continue;
			}
			para.push(trimmed);
		}
		flush();
	}

	footers() {
		const pages = this.doc.getPages();
		pages.forEach((p, i) => {
			if (i === 0) return;
			const label = this.clean(`${this.footer}  ·  ${i + 1} / ${pages.length}`, false);
			const w = this.regular.widthOfTextAtSize(label, 8);
			p.drawText(label, { x: PAGE_W - MARGIN_X - w, y: 34, size: 8, font: this.regular, color: MUTED });
		});
	}
}

/** Every page this reader may see, in knowledge-base order, as one PDF. */
export async function handbookPdf(
	db: D1Database,
	opts: { exec: boolean; clubName: string; zone: string; live: Live; sections?: Record<string, Data> }
) {
	const [rows, fieldLinks, config, feed] = await Promise.all([
		all<Row>(
			db,
			`SELECT p.id, p.title, p.area, p.audience, p.team_id,
				(SELECT body FROM kb_versions WHERE page_id = p.id ORDER BY id DESC LIMIT 1) AS body
			 FROM kb_pages p LEFT JOIN teams t ON t.id = p.team_id
			 WHERE p.removed_at = '' AND (p.audience = 'members' OR ?1) AND (p.team_id IS NULL OR (t.archived = 0 AND (t.kind != 'exec' OR ?1)))
			 ORDER BY p.sort, p.title`,
			opts.exec ? 1 : 0
		),
		all<{ page_id: number; section: string }>(
			db,
			'SELECT page_id, section FROM kb_website_fields ORDER BY sort, section'
		).catch(() => []),
		loadKbConfig(db).catch(() => null),
		opts.sections ? Promise.resolve(null) : siteFeed(db).catch(() => null)
	]);
	const sections = opts.sections ?? feed?.sections ?? {};
	const byPage = new Map<number, string[]>();
	for (const link of fieldLinks) {
		const list = byPage.get(link.page_id) ?? [];
		list.push(link.section);
		byPage.set(link.page_id, list);
	}
	const sectionByKey = new Map(SECTIONS.map((s) => [s.key, config ? applySectionOverrides(s, config) : s]));

	const pages = rows
		.map((r) => {
			const blocks = (byPage.get(r.id) ?? [])
				.map((key) => {
					const sec = sectionByKey.get(key);
					return sec ? sectionToMd(sec, sections[key], opts.live) : '';
				})
				.filter(Boolean);
			const raw = r.body?.trim() ?? '';
			const filled = raw ? fillLive(raw, opts.live) : '';
			const overview = r.team_id != null && !raw.includes(`{{team_overview:${r.team_id}}}`) ? String(opts.live[`team_overview:${r.team_id}`] ?? '') : '';
			const prose = [overview, filled].filter(Boolean).join('\n\n');
			const parts = blocks.length && prose ? [...blocks, '---', prose] : [...blocks, prose];
			return { ...r, content: parts.filter(Boolean).join('\n\n') };
		})
		.filter((r) => r.content.trim());

	const doc = await PDFDocument.create();
	const title = `${opts.clubName} Handbook`;
	doc.setTitle(title);
	doc.setAuthor(opts.clubName);
	doc.setCreator('Agentic AI UW Hub');
	const regular = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);
	const w = new Writer(doc, regular, bold, title);

	// Cover
	w.newPage();
	const generated = new Intl.DateTimeFormat('en-US', { timeZone: opts.zone, dateStyle: 'long' }).format(new Date());
	w.y = PAGE_H - 280;
	w.paragraph([{ text: opts.clubName, bold: true }], { size: 30, color: INK, gapAfter: 6 });
	w.paragraph([{ text: 'Handbook', bold: false }], { size: 22, color: ACCENT, gapAfter: 18 });
	w.paragraph([{ text: `Generated from the Hub knowledge base on ${generated}.`, bold: false }], { size: 10, color: MUTED });

	// Contents
	w.newPage();
	w.paragraph([{ text: 'Contents', bold: true }], { size: 18, gapAfter: 10 });
	let area = '';
	for (const p of pages) {
		if (p.area && p.area !== area) {
			area = p.area;
			w.y -= 4;
			w.paragraph([{ text: area, bold: true }], { size: 11, color: ACCENT, gapAfter: 2 });
		}
		w.paragraph([{ text: p.title + (p.audience === 'execs' ? ' (execs only)' : ''), bold: false }], { size: 10.5, indent: 12, gapAfter: 1 });
	}

	// Pages
	for (const p of pages) {
		w.newPage();
		if (p.area) w.paragraph([{ text: p.area, bold: true }], { size: 9.5, color: ACCENT, gapAfter: 2 });
		w.paragraph([{ text: p.title + (p.audience === 'execs' ? ' (execs only)' : ''), bold: true }], { size: 20, gapAfter: 6 });
		w.rule();
		w.markdown(p.content);
	}

	w.footers();
	return doc.save();
}
