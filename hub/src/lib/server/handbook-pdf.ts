import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { all } from './db.ts';
import { docTabsToMarkdown } from '../doc-html.ts';
import { fillLive, type Live } from '../site.ts';
import { applySectionOverrides, loadKbConfig } from './kb-structure.ts';
import { SECTIONS, type Field, type Section } from './site.ts';
import { siteFeed } from './website.ts';

type Row = { id: number; title: string; area: string; audience: string; body: string | null; team_id: number | null };
type Run = { text: string; bold: boolean };
type Data = Record<string, unknown>;

const PAGE_W = 612, PAGE_H = 792, MX = 64, MTOP = 70, MBOT = 64, TEXT_W = PAGE_W - MX * 2;
const INK = rgb(0.1, 0.1, 0.1), MUTED = rgb(0.42, 0.42, 0.42), ACCENT = rgb(0.82, 0.07, 0.11);
const REPLACE: Record<string, string> = { '\u2192': '->', '\u2190': '<-', '\u2264': '<=', '\u2265': '>=', '\u2248': '~', '\u00a0': ' ', '\u2015': '-', '\u2212': '-', '\u2713': 'v', '\u2715': 'x', '\u00d7': 'x' };

function inlineItemMd(fields: Field[], entry: Data, live: Live): string {
	const parts: string[] = [];
	if (entry.name && fields.some((f) => f.t === 'member' || f.t === 'team')) parts.push(`**${String(entry.name).trim()}**`);
	for (const f of fields) {
		if (['list', 'group', 'strings', 'member', 'team'].includes(f.t)) continue;
		const v = fillLive(String(entry[f.k] ?? ''), live).trim();
		if (v && v !== 'false') parts.push(parts.length ? v : `**${v}**`);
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
			lines.push('', `### ${f.label}`, ...(val as Data[]).map((it) => inlineItemMd(f.fields, it ?? {}, live)).filter(Boolean).map((l) => `- ${l}`), '');
		} else if (f.t === 'group' && val && typeof val === 'object') {
			const sub = fieldsToMd(f.fields, val as Data, live);
			if (sub.length) lines.push('', `### ${f.label}`, ...sub, '');
		} else if (f.t === 'strings' && Array.isArray(val) && val.length) {
			lines.push('', `### ${f.label}`, ...val.map((s) => fillLive(String(s ?? ''), live).trim()).filter(Boolean).map((s) => `- ${s}`), '');
		} else if (val !== '' && val != null && (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')) {
			const text = typeof val === 'boolean' ? (val ? 'Yes' : 'No') : fillLive(String(val), live).trim();
			if (text) lines.push(...(text.includes('\n') ? ['', `**${f.label}**`, text, ''] : [`**${f.label}:** ${text}`]));
		}
	}
	return lines;
}

function sectionToMd(section: Section, data: Data | undefined, live: Live): string {
	if (!data) return '';
	if (section.key === 'stats') {
		const rows = (Array.isArray(data.items) ? (data.items as Data[]) : [])
			.map((r) => {
				const n = Number(r.n), label = fillLive(String(r.label ?? ''), live).trim();
				return label && Number.isFinite(n) ? `- **${r.approx ? '~' : ''}${n.toLocaleString('en-US')}** ${label}` : '';
			})
			.filter(Boolean);
		return rows.length ? `## ${section.title}\n\n${rows.join('\n')}` : '';
	}
	const fields = section.key === 'teams' ? section.fields.filter((f) => f.k !== 'items') : section.fields;
	const entry = section.key === 'join' && typeof data.lede === 'string' && typeof data.eligibility === 'string' && data.eligibility.trim() && data.lede.trim().endsWith(data.eligibility.trim())
		? { ...data, lede: data.lede.trim().slice(0, -data.eligibility.trim().length).trim() }
		: data;
	const body = fieldsToMd(fields, entry, live).join('\n').replace(/\n{3,}/g, '\n\n').trim();
	return body ? `## ${section.title}\n\n${body}` : '';
}

function inlineRuns(md: string): Run[] {
	const text = md.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/(^|\s)_([^_]+)_(?=\s|$)/g, '$1$2');
	return text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((p) =>
		p.startsWith('**') && p.endsWith('**') && p.length > 4 ? { text: p.slice(2, -2), bold: true } : { text: p.replace(/\*([^*]+)\*/g, '$1'), bold: false }
	);
}

class Writer {
	page!: PDFPage;
	y = 0;
	cache = [new Map<string, boolean>(), new Map<string, boolean>()];
	constructor(public doc: PDFDocument, public regular: PDFFont, public bold: PDFFont, public footer: string) {}
	newPage() { this.page = this.doc.addPage([PAGE_W, PAGE_H]); this.y = PAGE_H - MTOP; }
	ensure(h: number) { if (this.y - h < MBOT) this.newPage(); }
	font(b: boolean) { return b ? this.bold : this.regular; }
	clean(text: string, bold: boolean) {
		const f = this.font(bold), cache = this.cache[bold ? 1 : 0];
		let out = '';
		for (const ch of text.normalize('NFC')) {
			const c = REPLACE[ch] ?? ch;
			let ok = cache.get(c);
			if (ok === undefined) { try { f.encodeText(c); ok = true; } catch { ok = false; } cache.set(c, ok); }
			if (ok) out += c;
		}
		return out;
	}
	paragraph(runs: Run[], opts: { size?: number; color?: ReturnType<typeof rgb>; indent?: number; lead?: number; gapAfter?: number; prefix?: string } = {}) {
		const size = opts.size ?? 10.5, lead = opts.lead ?? size * 1.45, indent = opts.indent ?? 0, color = opts.color ?? INK;
		const words: { text: string; bold: boolean; space: boolean }[] = [];
		for (const r of runs) {
			for (const p of this.clean(r.text, r.bold).split(/(\s+)/)) {
				if (!p) continue;
				if (/^\s+$/.test(p)) { if (words.length) words[words.length - 1].space = true; }
				else words.push({ text: p, bold: r.bold, space: false });
			}
		}
		if (!words.length) return;
		const maxW = TEXT_W - indent, spaceW = this.regular.widthOfTextAtSize(' ', size);
		const lines: (typeof words)[] = [];
		let line: typeof words = [], width = 0;
		for (const w of words) {
			const ww = this.font(w.bold).widthOfTextAtSize(w.text, size);
			const add = (line.at(-1)?.space ? spaceW : 0) + ww;
			if (line.length && width + add > maxW) { lines.push(line); line = []; width = 0; }
			width += line.length ? (line.at(-1)!.space ? spaceW : 0) + ww : ww;
			line.push(w);
		}
		if (line.length) lines.push(line);
		lines.forEach((ln, li) => {
			this.ensure(lead); this.y -= lead;
			if (li === 0 && opts.prefix) {
				const p = this.clean(opts.prefix, false);
				this.page.drawText(p, { x: MX + indent - this.regular.widthOfTextAtSize(p, size) - 5, y: this.y, size, font: this.regular, color: MUTED });
			}
			let x = MX + indent;
			ln.forEach((w, wi) => {
				const f = this.font(w.bold);
				this.page.drawText(w.text, { x, y: this.y, size, font: f, color });
				x += f.widthOfTextAtSize(w.text, size) + (w.space && wi < ln.length - 1 ? spaceW : 0);
			});
		});
		this.y -= opts.gapAfter ?? size * 0.6;
	}
	rule() {
		this.ensure(12); this.y -= 6;
		this.page.drawLine({ start: { x: MX, y: this.y }, end: { x: PAGE_W - MX, y: this.y }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
		this.y -= 8;
	}
	markdown(md: string) {
		let para: string[] = [];
		const flush = () => { para.forEach((l, i) => this.paragraph(inlineRuns(l), { gapAfter: i < para.length - 1 ? 2.5 : undefined })); para = []; };
		for (const raw of md.replace(/\r\n?/g, '\n').split('\n')) {
			const line = raw.replace(/\t/g, '    '), trimmed = line.trim();
			if (!trimmed) { flush(); continue; }
			const h = /^(#{1,6})\s+(.*)$/.exec(trimmed);
			if (h) {
				flush();
				const lvl = h[1].length, size = lvl === 1 ? 15 : lvl === 2 ? 13 : 11.5;
				this.ensure(size * 3); this.y -= lvl <= 2 ? 6 : 3;
				this.paragraph([{ text: h[2].replace(/\*\*/g, ''), bold: true }], { size, gapAfter: 4 });
				continue;
			}
			if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { flush(); this.rule(); continue; }
			const b = /^(\s*)[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/.exec(line);
			const n = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line);
			if (b || n) {
				flush();
				const indent = 16 + Math.min(4, Math.floor(((b ?? n)![1].length) / 2)) * 16;
				if (b) this.paragraph(inlineRuns(b[3]), { indent, prefix: b[2] === undefined ? '\u2022' : b[2].trim() ? '[x]' : '[ ]', gapAfter: 2.5 });
				else this.paragraph(inlineRuns(n![3]), { indent, prefix: `${n![2]}.`, gapAfter: 2.5 });
				continue;
			}
			const q = /^>\s?(.*)$/.exec(trimmed);
			if (q) { flush(); this.paragraph(inlineRuns(q[1]), { indent: 14, color: MUTED, gapAfter: 3 }); continue; }
			para.push(trimmed);
		}
		flush();
	}
	footers() {
		const pages = this.doc.getPages();
		pages.forEach((p, i) => {
			if (!i) return;
			const label = this.clean(`${this.footer}  ·  ${i + 1} / ${pages.length}`, false);
			p.drawText(label, { x: PAGE_W - MX - this.regular.widthOfTextAtSize(label, 8), y: 34, size: 8, font: this.regular, color: MUTED });
		});
	}
}

export async function handbookPdf(db: D1Database, opts: { exec: boolean; clubName: string; zone: string; live: Live; sections?: Record<string, Data> }) {
	const [rows, fieldLinks, config, feed] = await Promise.all([
		all<Row>(db, `SELECT p.id, p.title, p.area, p.audience, p.team_id, (SELECT body FROM kb_versions WHERE page_id = p.id ORDER BY id DESC LIMIT 1) AS body FROM kb_pages p LEFT JOIN teams t ON t.id = p.team_id WHERE p.removed_at = '' AND (p.audience = 'members' OR ?1) AND (p.team_id IS NULL OR (t.archived = 0 AND (t.kind != 'exec' OR ?1))) ORDER BY p.sort, p.title`, opts.exec ? 1 : 0),
		all<{ page_id: number; section: string }>(db, 'SELECT page_id, section FROM kb_website_fields ORDER BY sort, section').catch(() => []),
		loadKbConfig(db).catch(() => null),
		opts.sections ? null : siteFeed(db).catch(() => null)
	]);
	const sections = opts.sections ?? feed?.sections ?? {};
	const byPage = new Map<number, string[]>();
	for (const l of fieldLinks) (byPage.get(l.page_id) ?? byPage.set(l.page_id, []).get(l.page_id)!).push(l.section);
	const secMap = new Map(SECTIONS.map((s) => [s.key, config ? applySectionOverrides(s, config) : s]));
	const pages = rows
		.map((r) => {
			const blocks = (byPage.get(r.id) ?? []).map((k) => { const s = secMap.get(k); return s ? sectionToMd(s, sections[k], opts.live) : ''; }).filter(Boolean);
			const raw = docTabsToMarkdown(r.body?.trim() ?? '');
			const overview = r.team_id != null && !raw.includes(`{{team_overview:${r.team_id}}}`) ? String(opts.live[`team_overview:${r.team_id}`] ?? '') : '';
			const prose = [overview, raw ? fillLive(raw, opts.live) : ''].filter(Boolean).join('\n\n');
			return { ...r, content: (blocks.length && prose ? [...blocks, '---', prose] : [...blocks, prose]).filter(Boolean).join('\n\n') };
		})
		.filter((r) => r.content.trim());

	const doc = await PDFDocument.create();
	const title = `${opts.clubName} Handbook`;
	doc.setTitle(title); doc.setAuthor(opts.clubName); doc.setCreator('Agentic AI UW Hub');
	const w = new Writer(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold), title);

	w.newPage();
	w.y = PAGE_H - 280;
	w.paragraph([{ text: opts.clubName, bold: true }], { size: 30, gapAfter: 6 });
	w.paragraph([{ text: 'Handbook', bold: false }], { size: 22, color: ACCENT, gapAfter: 18 });
	w.paragraph([{ text: `Generated ${new Intl.DateTimeFormat('en-US', { timeZone: opts.zone, dateStyle: 'long' }).format(new Date())}.`, bold: false }], { size: 10, color: MUTED });

	w.newPage();
	w.paragraph([{ text: 'Contents', bold: true }], { size: 18, gapAfter: 10 });
	let area = '';
	for (const p of pages) {
		if (p.area && p.area !== area) { area = p.area; w.y -= 4; w.paragraph([{ text: area, bold: true }], { size: 11, color: ACCENT, gapAfter: 2 }); }
		w.paragraph([{ text: p.title + (p.audience === 'execs' ? ' (execs only)' : ''), bold: false }], { size: 10.5, indent: 12, gapAfter: 1 });
	}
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
