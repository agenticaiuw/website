import { renderInline } from './markdown.ts';
import { esc } from './text.ts';

const ALLOWED_TAGS = new Set([
	'p',
	'br',
	'strong',
	'b',
	'em',
	'i',
	'u',
	's',
	'del',
	'code',
	'pre',
	'h1',
	'h2',
	'h3',
	'ul',
	'ol',
	'li',
	'blockquote',
	'hr',
	'a',
	'img',
	'span',
	'div',
	'label',
	'input'
]);

const VOID_TAGS = new Set(['br', 'hr', 'input', 'img']);
const SAFE_HREF = /^(?:https?:\/\/|mailto:|\/(?![\/\\]))/i;

export type EmbeddedBlockRef = {
	kind: 'ask' | 'decision';
	id: number;
	tag: string;
	key: string;
};

/** Extracts all embedded Ask/Decision block tags in document order. */
export function extractEmbeddedBlocks(html: string): EmbeddedBlockRef[] {
	const out: EmbeddedBlockRef[] = [];
	const re = /<div\b[^>]*data-hub-block="(ask|decision)"[^>]*data-id="(\d+)"[^>]*><\/div>/gi;
	let m: RegExpExecArray | null;
	while ((m = re.exec(html))) {
		const kind = m[1].toLowerCase() === 'decision' ? 'decision' : 'ask';
		const id = Number(m[2]);
		if (Number.isInteger(id) && id > 0) {
			out.push({ kind, id, tag: `<div data-hub-block="${kind}" data-id="${id}"></div>`, key: `${kind}:${id}` });
		}
	}
	return out;
}

/**
 * Re-inserts embedded Ask/Decision blocks from `previousHtml` that are missing in `incomingHtml`
 * whenever they belong to `keepKeys` (preventing concurrent editors' stale saves from wiping new blocks).
 */
export function preserveEmbeddedBlocks(
	previousHtml: string,
	incomingHtml: string,
	keepKeys: Set<string>
): string {
	if (!previousHtml || keepKeys.size === 0) return incomingHtml;
	const existingKeys = new Set(extractEmbeddedBlocks(incomingHtml).map((b) => b.key));
	const prevBlocks = extractEmbeddedBlocks(previousHtml);
	let result = incomingHtml;
	for (const blk of prevBlocks) {
		if (existingKeys.has(blk.key) || !keepKeys.has(blk.key)) continue;
		const prevIdx = previousHtml.indexOf(blk.tag);
		let inserted = false;
		if (prevIdx > 0) {
			const before = previousHtml.slice(0, prevIdx);
			const pMatches = Array.from(before.matchAll(/<p>([\s\S]*?)<\/p>/gi));
			for (let i = pMatches.length - 1; i >= 0; i--) {
				const snippet = pMatches[i][0];
				const plain = snippet.replace(/<[^>]+>/g, '').trim();
				if (plain.length < 6) continue;
				const matchPos = result.indexOf(snippet);
				if (matchPos !== -1) {
					const afterP = matchPos + snippet.length;
					result = `${result.slice(0, afterP)}${blk.tag}${result.slice(afterP)}`;
					inserted = true;
					break;
				}
			}
		}
		if (!inserted) {
			result = `${result}${blk.tag}`;
		}
		existingKeys.add(blk.key);
	}
	return result;
}

/** True when stored content is already rich HTML from the TipTap editor (not legacy Markdown). */
export function isRichHtml(src: string): boolean {
	return /^\s*<(?:p|div|ul|ol|li|h[1-6]|blockquote|hr|pre)\b/i.test(src);
}

function readAttr(attrs: string, name: string): string | null {
	const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i');
	const m = re.exec(attrs);
	if (!m) return null;
	return m[1] ?? m[2] ?? m[3] ?? '';
}

function hasBoolAttr(attrs: string, name: string): boolean {
	const re = new RegExp(`(?:^|\\s)${name}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)|(?=\\s|$))`, 'i');
	return re.test(attrs);
}

/**
 * Strict allowlist HTML sanitizer safe for both Cloudflare Workers and browsers.
 * Preserves TipTap's rich formatting (headings, lists, taskLists, links, blockquotes, bold/italic/underline/strike/code)
 * while stripping scripts, styles, event handlers, and unsafe URLs.
 */
export function sanitizeDocHtml(html: string): string {
	if (!html) return '';
	// Drop dangerous tags and their entire contents first.
	const stripped = html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<(script|style|iframe|object|embed|form|svg|math)\b[\s\S]*?<\/\1\s*>/gi, '')
		.replace(/<(script|style|iframe|object|embed|form|svg|math)\b[^>]*\/?>/gi, '');

	return stripped.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (full, rawTag: string, rawAttrs: string) => {
		const tag = rawTag.toLowerCase();
		if (!ALLOWED_TAGS.has(tag)) return '';
		const closing = full.startsWith('</');
		if (closing) return VOID_TAGS.has(tag) ? '' : `</${tag}>`;

		const attrs: string[] = [];
		if (tag === 'a') {
			const rawHref = (readAttr(rawAttrs, 'href') ?? '').trim();
			const decoded = rawHref.replace(/&amp;/g, '&');
			if (SAFE_HREF.test(decoded)) {
				attrs.push(`href="${esc(decoded)}"`, 'target="_blank"', 'rel="noopener noreferrer"');
			}
		} else if (tag === 'img') {
			const rawSrc = (readAttr(rawAttrs, 'src') ?? '').trim();
			const decoded = rawSrc.replace(/&amp;/g, '&');
			if (!SAFE_HREF.test(decoded)) return '';
			const rawAlt = (readAttr(rawAttrs, 'alt') ?? '').trim();
			const alt = rawAlt
				.replace(/&quot;/g, '"')
				.replace(/&#39;/g, "'")
				.replace(/&lt;/g, '<')
				.replace(/&gt;/g, '>')
				.replace(/&amp;/g, '&');
			attrs.push(`src="${esc(decoded)}"`);
			if (alt) attrs.push(`alt="${esc(alt)}"`);
			attrs.push('loading="lazy"');
		} else if (tag === 'ul') {
			if (readAttr(rawAttrs, 'data-type') === 'taskList') {
				attrs.push('data-type="taskList"');
			}
		} else if (tag === 'li') {
			if (readAttr(rawAttrs, 'data-type') === 'taskItem') {
				const checked = readAttr(rawAttrs, 'data-checked') === 'true' ? 'true' : 'false';
				attrs.push('data-type="taskItem"', `data-checked="${checked}"`);
			}
		} else if (tag === 'input') {
			const type = (readAttr(rawAttrs, 'type') ?? '').toLowerCase();
			if (type !== 'checkbox') return '';
			attrs.push('type="checkbox"');
			if (hasBoolAttr(rawAttrs, 'checked')) attrs.push('checked="checked"');
		} else if (tag === 'div') {
			const blockKind = (readAttr(rawAttrs, 'data-hub-block') ?? '').trim();
			const blockId = (readAttr(rawAttrs, 'data-id') ?? '').trim();
			if ((blockKind === 'ask' || blockKind === 'decision') && /^\d+$/.test(blockId)) {
				attrs.push(`data-hub-block="${blockKind}"`, `data-id="${blockId}"`);
			}
		}

		return attrs.length ? `<${tag} ${attrs.join(' ')}>` : `<${tag}>`;
	});
}

/** Convert legacy Markdown agenda/notes into clean TipTap HTML (including taskList checkboxes, bullets, quotes, headings, and links). */
export function markdownToEditorHtml(src: string): string {
	const lines = src.replace(/\r\n?/g, '\n').split('\n');
	const out: string[] = [];
	let listKind: 'taskList' | 'ul' | 'ol' | null = null;
	let inQuote = false;

	const closeQuote = () => {
		if (inQuote) {
			out.push('</blockquote>');
			inQuote = false;
		}
	};
	const closeList = () => {
		if (!listKind) return;
		out.push(listKind === 'ol' ? '</ol>' : '</ul>');
		listKind = null;
	};
	const openList = (kind: 'taskList' | 'ul' | 'ol') => {
		closeQuote();
		if (listKind === kind) return;
		closeList();
		if (kind === 'taskList') out.push('<ul data-type="taskList">');
		else if (kind === 'ul') out.push('<ul>');
		else out.push('<ol>');
		listKind = kind;
	};

	const appendContinuation = (html: string) => {
		if (!out.length) return false;
		const last = out[out.length - 1];
		if (/(<\/p><\/li>|<\/p>)$/.test(last)) {
			out[out.length - 1] = last.replace(/(<\/p><\/li>|<\/p>)$/, `<br>${html}$1`);
			return true;
		}
		return false;
	};

	for (const raw of lines) {
		const line = raw.trimEnd();
		if (!line.trim()) {
			closeQuote();
			closeList();
			continue;
		}
		let m: RegExpMatchArray | null;
		if (/^\s*---+\s*$/.test(line)) {
			closeQuote();
			closeList();
			out.push('<hr>');
		} else if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
			closeQuote();
			closeList();
			const lvl = m[1].length;
			out.push(`<h${lvl}>${renderInline(m[2])}</h${lvl}>`);
		} else if ((m = line.match(/^\s*>\s?(.*)$/))) {
			closeList();
			if (!inQuote) {
				out.push('<blockquote>');
				inQuote = true;
			}
			out.push(`<p>${renderInline(m[1])}</p>`);
		} else if ((m = line.match(/^\s*[-*•]\s+\[( |x|X)\]\s*(.*)$/))) {
			openList('taskList');
			const checked = m[1].toLowerCase() === 'x' ? 'true' : 'false';
			out.push(`<li data-type="taskItem" data-checked="${checked}"><p>${renderInline(m[2])}</p></li>`);
		} else if ((m = line.match(/^( *)[-*•]\s+(.*)$/))) {
			const isSubOfTask = m[1].length >= 2 && listKind === 'taskList' && out.length > 0 && out[out.length - 1].endsWith('</li>');
			if (isSubOfTask) {
				const sub = `<ul><li><p>${renderInline(m[2])}</p></li></ul>`;
				if (out[out.length - 1].endsWith('</ul></li>')) {
					out[out.length - 1] = out[out.length - 1].replace(/<\/ul><\/li>$/, `<li><p>${renderInline(m[2])}</p></li></ul></li>`);
				} else {
					out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, `${sub}</li>`);
				}
			} else {
				openList('ul');
				out.push(`<li><p>${renderInline(m[2])}</p></li>`);
			}
		} else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
			openList('ol');
			out.push(`<li><p>${renderInline(m[1])}</p></li>`);
		} else if (/^ {2,}/.test(line) && appendContinuation(renderInline(line.replace(/^ {2,}/, '')))) {
			// Folded into previous list item or paragraph.
		} else {
			closeQuote();
			closeList();
			out.push(`<p>${renderInline(line)}</p>`);
		}
	}
	closeQuote();
	closeList();
	return out.join('');
}

/** Convert stored agenda/update text (either TipTap HTML or legacy Markdown) into safe TipTap HTML. */
export function toEditorHtml(src: string): string {
	const trimmed = (src ?? '').trim();
	if (!trimmed) return '';
	return isRichHtml(trimmed) ? sanitizeDocHtml(trimmed) : markdownToEditorHtml(trimmed);
}

/** Convert stored agenda/update HTML (or Markdown) to clean readable plain text for emails and snippets. */
export function docToPlainText(src: string): string {
	const trimmed = (src ?? '').trim();
	if (!trimmed) return '';
	if (!isRichHtml(trimmed)) return trimmed;
	return trimmed
		.replace(/<li\b[^>]*data-checked="true"[^>]*>/gi, '\n☑ ')
		.replace(/<li\b[^>]*data-checked="false"[^>]*>/gi, '\n☐ ')
		.replace(/<li\b[^>]*>/gi, '\n• ')
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<hr\s*\/?>/gi, '\n---\n')
		.replace(/<\/(?:p|div|h[1-6]|blockquote|li|ul|ol)>/gi, '\n')
		.replace(/<[^>]+>/g, '')
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/[ \t]+\n/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}
