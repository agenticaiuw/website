// A small, safe Markdown subset for agendas and notes: headings, bullet and numbered lists,
// checkboxes, **bold**, `code`, [links](https://…), [hub links](/path) and bare URLs. Text is escaped first,
// so nothing typed into a note can become HTML.

import { esc } from './text.ts';

// Bare URLs stop before an escaped quote or bracket and before trailing punctuation.
const URL_CHAR = String.raw`(?!&(?:quot|#39|lt|gt);)[^\s<]`;
const LINK = new RegExp(String.raw`\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|\/(?![\/\\])[^\s)]*)\)|(https?:\/\/(?:${URL_CHAR})*(?:(?!&(?:quot|#39|lt|gt);)[^\s<.,;:!?)\]]))`, 'g');

function inline(escaped: string) {
	let out = '';
	let last = 0;
	for (const m of escaped.matchAll(LINK)) {
		out += emphasis(escaped.slice(last, m.index));
		const href = m[2] ?? m[3];
		// Open linked items (both Hub objects and external URLs) in a new tab by default so you don't lose your place in a meeting.
		out += `<a href="${href}" target="_blank" rel="noopener noreferrer">${m[1] ? emphasis(m[1]) : href}</a>`;
		last = m.index! + m[0].length;
	}
	return out + emphasis(escaped.slice(last));
}

const emphasis = (s: string) => s.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

/** Safely renders inline Markdown (links, **bold**, `code`) for a single line without block wrappers. */
export function renderInline(src: string): string {
	return inline(esc(src));
}

export function renderMarkdown(src: string, options?: { checklistBullets?: boolean }): string {
	const checklistBullets = options?.checklistBullets ?? false;
	const out: string[] = [];
	let list: 'ul' | 'ol' | null = null;
	let para: string[] = [];
	const flush = () => {
		if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
		para = [];
	};
	const closeList = () => {
		if (list) out.push(`</${list}>`);
		list = null;
	};
	const openList = (kind: 'ul' | 'ol') => {
		flush();
		if (list !== kind) {
			closeList();
			out.push(`<${kind}>`);
			list = kind;
		}
	};

	const lines = esc(src).split(/\r?\n/);
	for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
		const line = lines[lineIndex].trimEnd();
		let m: RegExpMatchArray | null;
		if (!line.trim()) {
			flush();
			closeList();
		} else if (/^\s*---+\s*$/.test(line)) {
			flush();
			closeList();
			out.push('<hr>');
		} else if ((m = line.match(/^(#{1,3})\s+(.+)$/))) {
			flush();
			closeList();
			const level = m[1].length + 2;
			out.push(`<h${level}>${inline(m[2])}</h${level}>`);
		} else if ((m = line.match(/^\s*&gt;\s?(.*)$/))) {
			flush();
			const noteHtml = inline(m[1]);
			if (list) {
				out.push(`<li class="meeting-note">${noteHtml}</li>`);
			} else {
				out.push(`<p class="meeting-note">${noteHtml}</p>`);
			}
		} else if ((m = line.match(/^\s*[-*•]\s+\[( |x|X)\]\s+(.*)$/))) {
			openList('ul');
			const done = m[1].toLowerCase() === 'x';
			if (checklistBullets) {
				out.push(
					`<li class="check agenda-check${done ? ' done' : ''}"><label class="agenda-check-row"><input type="checkbox" class="agenda-check-box" data-line-index="${lineIndex}"${done ? ' checked' : ''} /><span class="agenda-check-text">${inline(m[2])}</span></label></li>`
				);
			} else {
				out.push(`<li class="check${done ? ' done' : ''}"><span aria-hidden="true">${done ? '☑' : '☐'}</span> ${inline(m[2])}</li>`);
			}
		} else if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
			openList('ul');
			if (checklistBullets) {
				out.push(
					`<li class="check agenda-check"><label class="agenda-check-row"><input type="checkbox" class="agenda-check-box" data-line-index="${lineIndex}" /><span class="agenda-check-text">${inline(m[1])}</span></label></li>`
				);
			} else {
				out.push(`<li>${inline(m[1])}</li>`);
			}
		} else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
			openList('ol');
			out.push(`<li>${inline(m[1])}</li>`);
		} else if (/^ {2,}/.test(line) && out.length > 0 && /(<\/span><\/label><\/li>|<\/li>|<\/p>)$/.test(out[out.length - 1])) {
			const cont = inline(line.replace(/^ {2}/, ''));
			out[out.length - 1] = out[out.length - 1].replace(/(<\/span><\/label><\/li>|<\/li>|<\/p>)$/, `<br>${cont}$1`);
		} else {
			closeList();
			para.push(line);
		}
	}
	flush();
	closeList();
	return out.join('\n');
}
