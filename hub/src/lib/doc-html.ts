import { esc } from './ui.ts';

const URL_CHAR = String.raw`(?!&(?:quot|#39|lt|gt);)[^\s<]`;
const LINK = new RegExp(String.raw`\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|\/(?![\/\\])[^\s)]*)\)|(https?:\/\/(?:${URL_CHAR})*(?:(?!&(?:quot|#39|lt|gt);)[^\s<.,;:!?)\]]))`, 'g');
const emphasis = (s: string) => s.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

function inline(escaped: string) {
	let out = '', last = 0;
	for (const m of escaped.matchAll(LINK)) {
		out += emphasis(escaped.slice(last, m.index));
		const href = m[2] ?? m[3];
		out += `<a href="${href}" target="_blank" rel="noopener noreferrer">${m[1] ? emphasis(m[1]) : href}</a>`;
		last = m.index! + m[0].length;
	}
	return out + emphasis(escaped.slice(last));
}

export const renderInline = (src: string) => inline(esc(src));

export function renderMarkdown(src: string, options?: { checklistBullets?: boolean }): string {
	const check = options?.checklistBullets ?? false;
	const out: string[] = [];
	let list: 'ul' | 'ol' | null = null, para: string[] = [];
	const flush = () => { if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; };
	const closeList = () => { if (list) out.push(`</${list}>`); list = null; };
	const openList = (k: 'ul' | 'ol') => { flush(); if (list !== k) { closeList(); out.push(`<${k}>`); list = k; } };
	const lines = esc(src).split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trimEnd();
		let m: RegExpMatchArray | null;
		if (!line.trim()) { flush(); closeList(); }
		else if (/^\s*---+\s*$/.test(line)) { flush(); closeList(); out.push('<hr>'); }
		else if ((m = line.match(/^(#{1,3})\s+(.+)$/))) { flush(); closeList(); out.push(`<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`); }
		else if ((m = line.match(/^\s*&gt;\s?(.*)$/))) { flush(); out.push(list ? `<li class="meeting-note">${inline(m[1])}</li>` : `<p class="meeting-note">${inline(m[1])}</p>`); }
		else if ((m = line.match(/^\s*[-*•]\s+\[( |x|X)\]\s+(.*)$/))) {
			openList('ul');
			const done = m[1].toLowerCase() === 'x';
			out.push(check ? `<li class="check agenda-check${done ? ' done' : ''}"><label class="agenda-check-row"><input type="checkbox" class="agenda-check-box" data-line-index="${i}"${done ? ' checked' : ''} /><span class="agenda-check-text">${inline(m[2])}</span></label></li>` : `<li class="check${done ? ' done' : ''}"><span aria-hidden="true">${done ? '☑' : '☐'}</span> ${inline(m[2])}</li>`);
		} else if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
			openList('ul');
			out.push(check ? `<li class="check agenda-check"><label class="agenda-check-row"><input type="checkbox" class="agenda-check-box" data-line-index="${i}" /><span class="agenda-check-text">${inline(m[1])}</span></label></li>` : `<li>${inline(m[1])}</li>`);
		} else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { openList('ol'); out.push(`<li>${inline(m[1])}</li>`); }
		else if (/^ {2,}/.test(line) && out.length && /(<\/span><\/label><\/li>|<\/li>|<\/p>)$/.test(out.at(-1)!)) {
			out[out.length - 1] = out.at(-1)!.replace(/(<\/span><\/label><\/li>|<\/li>|<\/p>)$/, `<br>${inline(line.replace(/^ {2}/, ''))}$1`);
		} else { closeList(); para.push(line); }
	}
	flush(); closeList();
	return out.join('\n');
}

const ALLOWED = new Set('p br strong b em i u s del code pre h1 h2 h3 ul ol li blockquote hr a img span div label input'.split(' '));
const VOID = new Set(['br', 'hr', 'input', 'img']);
const SAFE_HREF = /^(?:https?:\/\/|mailto:|\/(?![\/\\]))/i;

export type EmbeddedBlockRef = { kind: 'ask' | 'decision'; id: number; tag: string; key: string };

export function extractEmbeddedBlocks(html: string): EmbeddedBlockRef[] {
	const out: EmbeddedBlockRef[] = [];
	const re = /<div\b[^>]*data-hub-block="(ask|decision)"[^>]*data-id="(\d+)"[^>]*><\/div>/gi;
	for (let m; (m = re.exec(html)); ) {
		const kind = m[1].toLowerCase() === 'decision' ? 'decision' : 'ask', id = Number(m[2]);
		if (Number.isInteger(id) && id > 0) out.push({ kind, id, tag: `<div data-hub-block="${kind}" data-id="${id}"></div>`, key: `${kind}:${id}` });
	}
	return out;
}

export function preserveEmbeddedBlocks(prevHtml: string, incomingHtml: string, keepKeys: Set<string>): string {
	if (!prevHtml || !keepKeys.size) return incomingHtml;
	const existing = new Set(extractEmbeddedBlocks(incomingHtml).map((b) => b.key));
	let res = incomingHtml;
	for (const blk of extractEmbeddedBlocks(prevHtml)) {
		if (existing.has(blk.key) || !keepKeys.has(blk.key)) continue;
		const idx = prevHtml.indexOf(blk.tag);
		let inserted = false;
		if (idx > 0) {
			const ps = Array.from(prevHtml.slice(0, idx).matchAll(/<p>([\s\S]*?)<\/p>/gi));
			for (let i = ps.length - 1; i >= 0; i--) {
				const snippet = ps[i][0];
				if (snippet.replace(/<[^>]+>/g, '').trim().length < 6) continue;
				const pos = res.indexOf(snippet);
				if (pos !== -1) { res = `${res.slice(0, pos + snippet.length)}${blk.tag}${res.slice(pos + snippet.length)}`; inserted = true; break; }
			}
		}
		if (!inserted) res += blk.tag;
		existing.add(blk.key);
	}
	return res;
}

export const isRichHtml = (src: string) => /^\s*<(?:p|div|ul|ol|li|h[1-6]|blockquote|hr|pre)\b/i.test(src);

const readAttr = (attrs: string, name: string) => {
	const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i').exec(attrs);
	return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
};

export function sanitizeDocHtml(html: string): string {
	if (!html) return '';
	const stripped = html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<(script|style|iframe|object|embed|form|svg|math)\b[\s\S]*?<\/\1\s*>/gi, '')
		.replace(/<(script|style|iframe|object|embed|form|svg|math)\b[^>]*\/?>/gi, '');
	return stripped.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (full, rawTag: string, rawAttrs: string) => {
		const tag = rawTag.toLowerCase();
		if (!ALLOWED.has(tag)) return '';
		if (full.startsWith('</')) return VOID.has(tag) ? '' : `</${tag}>`;
		const attrs: string[] = [];
		if (tag === 'a') {
			const href = (readAttr(rawAttrs, 'href') ?? '').trim().replace(/&amp;/g, '&');
			if (SAFE_HREF.test(href)) attrs.push(`href="${esc(href)}"`, 'target="_blank"', 'rel="noopener noreferrer"');
		} else if (tag === 'img') {
			const src = (readAttr(rawAttrs, 'src') ?? '').trim().replace(/&amp;/g, '&');
			if (!SAFE_HREF.test(src)) return '';
			const alt = (readAttr(rawAttrs, 'alt') ?? '').trim().replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
			attrs.push(`src="${esc(src)}"`, ...(alt ? [`alt="${esc(alt)}"`] : []), 'loading="lazy"');
		} else if (tag === 'ul' && readAttr(rawAttrs, 'data-type') === 'taskList') attrs.push('data-type="taskList"');
		else if (tag === 'li' && readAttr(rawAttrs, 'data-type') === 'taskItem') attrs.push('data-type="taskItem"', `data-checked="${readAttr(rawAttrs, 'data-checked') === 'true' ? 'true' : 'false'}"`);
		else if (tag === 'input') {
			if ((readAttr(rawAttrs, 'type') ?? '').toLowerCase() !== 'checkbox') return '';
			attrs.push('type="checkbox"');
			if (/(?:^|\s)checked(?:\s*=|\s|$)/i.test(rawAttrs)) attrs.push('checked="checked"');
		} else if (tag === 'div') {
			const k = (readAttr(rawAttrs, 'data-hub-block') ?? '').trim(), id = (readAttr(rawAttrs, 'data-id') ?? '').trim();
			if ((k === 'ask' || k === 'decision') && /^\d+$/.test(id)) attrs.push(`data-hub-block="${k}"`, `data-id="${id}"`);
		}
		return attrs.length ? `<${tag} ${attrs.join(' ')}>` : `<${tag}>`;
	});
}

export function markdownToEditorHtml(src: string): string {
	const out: string[] = [];
	let listKind: 'taskList' | 'ul' | 'ol' | null = null, inQuote = false;
	const closeQuote = () => { if (inQuote) { out.push('</blockquote>'); inQuote = false; } };
	const closeList = () => { if (listKind) { out.push(listKind === 'ol' ? '</ol>' : '</ul>'); listKind = null; } };
	const openList = (k: 'taskList' | 'ul' | 'ol') => { closeQuote(); if (listKind !== k) { closeList(); out.push(k === 'taskList' ? '<ul data-type="taskList">' : `<${k}>`); listKind = k; } };
	for (const raw of src.replace(/\r\n?/g, '\n').split('\n')) {
		const line = raw.trimEnd();
		let m: RegExpMatchArray | null;
		if (!line.trim()) { closeQuote(); closeList(); }
		else if (/^\s*---+\s*$/.test(line)) { closeQuote(); closeList(); out.push('<hr>'); }
		else if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { closeQuote(); closeList(); out.push(`<h${m[1].length}>${renderInline(m[2])}</h${m[1].length}>`); }
		else if ((m = line.match(/^\s*>\s?(.*)$/))) { closeList(); if (!inQuote) { out.push('<blockquote>'); inQuote = true; } out.push(`<p>${renderInline(m[1])}</p>`); }
		else if ((m = line.match(/^\s*[-*•]\s+\[( |x|X)\]\s*(.*)$/))) { openList('taskList'); out.push(`<li data-type="taskItem" data-checked="${m[1].toLowerCase() === 'x' ? 'true' : 'false'}"><p>${renderInline(m[2])}</p></li>`); }
		else if ((m = line.match(/^( *)[-*•]\s+(.*)$/))) {
			if (m[1].length >= 2 && listKind === 'taskList' && out.at(-1)?.endsWith('</li>')) {
				const li = `<li><p>${renderInline(m[2])}</p></li>`;
				out[out.length - 1] = out.at(-1)!.endsWith('</ul></li>') ? out.at(-1)!.replace(/<\/ul><\/li>$/, `${li}</ul></li>`) : out.at(-1)!.replace(/<\/li>$/, `<ul>${li}</ul></li>`);
			} else { openList('ul'); out.push(`<li><p>${renderInline(m[2])}</p></li>`); }
		} else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { openList('ol'); out.push(`<li><p>${renderInline(m[1])}</p></li>`); }
		else if (/^ {2,}/.test(line) && out.length && /(<\/p><\/li>|<\/p>)$/.test(out.at(-1)!)) {
			out[out.length - 1] = out.at(-1)!.replace(/(<\/p><\/li>|<\/p>)$/, `<br>${renderInline(line.replace(/^ {2,}/, ''))}$1`);
		} else { closeQuote(); closeList(); out.push(`<p>${renderInline(line)}</p>`); }
	}
	closeQuote(); closeList();
	return out.join('');
}

export const toEditorHtml = (src: string) => { const t = (src ?? '').trim(); return !t ? '' : isRichHtml(t) ? sanitizeDocHtml(t) : markdownToEditorHtml(t); };

export function docToPlainText(src: string): string {
	const t = (src ?? '').trim();
	if (!t) return '';
	if (hasDocTabs(t)) return parseDocTabs(t).map((tab) => `${tab.title}\n${docToPlainText(tab.body)}`).join('\n\n').trim();
	if (!isRichHtml(t)) return t;
	return t
		.replace(/<li\b[^>]*data-checked="true"[^>]*>/gi, '\n☑ ').replace(/<li\b[^>]*data-checked="false"[^>]*>/gi, '\n☐ ').replace(/<li\b[^>]*>/gi, '\n• ')
		.replace(/<br\s*\/?>/gi, '\n').replace(/<hr\s*\/?>/gi, '\n---\n').replace(/<\/(?:p|div|h[1-6]|blockquote|li|ul|ol)>/gi, '\n').replace(/<[^>]+>/g, '')
		.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
		.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export type DocTab = { id: string; title: string; body: string };

const TAB_LINE = /^<!--\s*tab:\s*(.+?)\s*-->$/gm;
export const hasDocTabs = (raw: string) => /^<!--\s*tab:\s*.+?\s*-->$/m.test(raw ?? '');

function tabSlug(title: string, used: Set<string>, fallback: number): string {
	const base = title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || `tab-${fallback}`;
	let id = base;
	for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
	used.add(id);
	return id;
}

export function parseDocTabs(raw: string): DocTab[] {
	const src = (raw ?? '').replace(/\r\n?/g, '\n');
	const matches = [...src.matchAll(TAB_LINE)];
	if (!matches.length) return [{ id: 'main', title: 'Main', body: src }];
	const used = new Set<string>(), tabs: DocTab[] = [];
	const pre = src.slice(0, matches[0].index ?? 0).trim();
	if (pre) tabs.push({ id: tabSlug('Overview', used, 1), title: 'Overview', body: pre });
	matches.forEach((m, i) => {
		const start = (m.index ?? 0) + m[0].length;
		const end = i + 1 < matches.length ? (matches[i + 1].index ?? src.length) : src.length;
		const title = m[1].trim() || `Tab ${tabs.length + 1}`;
		tabs.push({ id: tabSlug(title, used, tabs.length + 1), title, body: src.slice(start, end).trim() });
	});
	return tabs;
}

export function serializeDocTabs(tabs: DocTab[], forceTabs = false): string {
	const list = tabs.length ? tabs : [{ id: 'main', title: 'Main', body: '' }];
	if (!forceTabs && list.length === 1 && list[0].id === 'main') return list[0].body.trim();
	return list
		.map((t, i) => `<!-- tab: ${(t.title || `Tab ${i + 1}`).replace(/[\r\n]+/g, ' ').replace(/-->/g, '').trim() || `Tab ${i + 1}`} -->\n${t.body.trim()}`)
		.join('\n\n');
}

export function docTabsToMarkdown(raw: string): string {
	if (!hasDocTabs(raw)) return isRichHtml(raw) ? docToPlainText(raw) : raw;
	return parseDocTabs(raw)
		.map((t) => {
			const text = isRichHtml(t.body) ? docToPlainText(t.body) : t.body.trim();
			return `## ${t.title}${text ? `\n\n${text}` : ''}`;
		})
		.join('\n\n');
}
