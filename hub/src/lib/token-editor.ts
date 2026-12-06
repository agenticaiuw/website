// A plain-language text editor for website fields. Linked values ({{motto}}, {{stat:discord}}) show as
// labelled chips instead of raw braces, bold/highlight is a button instead of **asterisks**, and the
// real value lives in a hidden textarea (data-k) that the site form reads. Events are delegated from the
// document so editors cloned from a <template> (new list items) work too.
import type { Live } from './live';

const NAMES: Record<string, string> = {
	club: 'Club name',
	short_name: 'Short name',
	university: 'University',
	founded: 'Year founded',
	motto: 'Motto',
	email: 'Contact email',
	vision: 'Home statement',
	board: 'Board members',
	board_sentence: 'Board members',
	teams: 'Teams',
	teams_sentence: 'Teams',
	join_steps: 'How to join',
	stats_sentence: 'Community numbers',
	hive_goal: 'Hive goal',
	hive_semester: 'Hive semester plan',
	social_channels: 'Social channels'
};
const STATS: Record<string, string> = { discord: 'Discord members', mailing: 'Mailing list size', team: 'Project team members', majors: 'Number of majors' };

/** What an editor can insert from the "Insert linked value" menu. */
export const INSERTABLE: [string, string][] = [
	['{{club}}', 'Club name'],
	['{{motto}}', 'Motto'],
	['{{email}}', 'Contact email'],
	['{{university}}', 'University'],
	['{{founded}}', 'Year founded'],
	['{{stat:discord}}', 'Discord members (live)'],
	['{{stat:mailing}}', 'Mailing list size (live)'],
	['{{stat:team}}', 'Project team members (live)'],
	['{{stat:majors}}', 'Number of majors (live)']
];

const TOKEN = /\{\{\s*([a-z_]+)(?::([^}]+))?\s*\}\}/gi;

export function tokenName(name: string, arg?: string) {
	const n = name.toLowerCase();
	if (n === 'stat' && arg) return STATS[arg.trim().toLowerCase()] ?? `${arg.trim()} count`;
	if (n === 'social' && arg) return `${arg.trim()} link`;
	return NAMES[n] ?? n.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function tokenValue(name: string, arg: string | undefined, live: Live) {
	return live[arg === undefined ? name.toLowerCase() : `${name.toLowerCase()}:${arg.trim().toLowerCase()}`] ?? '';
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function chipHtml(raw: string, live: Live) {
	const m = /\{\{\s*([a-z_]+)(?::([^}]+))?\s*\}\}/i.exec(raw);
	const name = m ? tokenName(m[1], m[2]) : raw;
	const value = m ? tokenValue(m[1], m[2], live) : '';
	const preview = value.length > 42 ? `${value.slice(0, 40).trim()}…` : value;
	const title = value ? `Linked: “${value}”. Updates automatically when it changes.` : 'Linked value. Updates automatically.';
	return `<span class="tok-chip" contenteditable="false" data-token="${esc(raw)}" title="${esc(title)}"><span class="tok-name">${esc(name)}</span>${preview ? `<span class="tok-val">${esc(preview)}</span>` : ''}</span>`;
}

/** Stored text -> editor HTML. */
export function toEditorHtml(value: string, live: Live) {
	const chips: string[] = [];
	const marked = value.replace(TOKEN, (m) => `\u0000${chips.push(chipHtml(m, live)) - 1}\u0000`);
	return esc(marked)
		.replace(/\*\*(.+?)\*\*/gs, '<b>$1</b>')
		.replace(/\n/g, '<br>')
		.replace(/\u0000(\d+)\u0000/g, (_, i: string) => chips[Number(i)] ?? '');
}

function isBold(el: HTMLElement) {
	if (el.tagName === 'B' || el.tagName === 'STRONG') return true;
	const w = el.style?.fontWeight;
	return w === 'bold' || Number(w) >= 600;
}

/** Editor DOM -> stored text. */
export function serialize(root: Node): string {
	let out = '';
	root.childNodes.forEach((node, idx) => {
		if (node.nodeType === Node.TEXT_NODE) {
			out += (node.textContent ?? '').replace(/\u200b/g, '').replace(/\u00a0/g, ' ');
			return;
		}
		if (!(node instanceof HTMLElement)) return;
		if (node.dataset.token) {
			out += node.dataset.token;
			return;
		}
		if (node.tagName === 'BR') {
			out += '\n';
			return;
		}
		const inner = serialize(node);
		if (node.tagName === 'DIV' || node.tagName === 'P') {
			out += (idx > 0 && !out.endsWith('\n') ? '\n' : '') + inner;
			return;
		}
		out += isBold(node) && inner.trim() ? `**${inner}**` : inner;
	});
	return out;
}

const clean = (s: string) => s.replace(/\*\*\*\*/g, '').replace(/\n+$/, '');

const ranges = new WeakMap<HTMLElement, Range>();
let installed = false;

function editorOf(el: EventTarget | null) {
	return el instanceof Element ? (el.closest('[data-tok-editor]') as HTMLElement | null) : null;
}

function fieldOf(el: Element) {
	return el.closest('.tok-field') as HTMLElement | null;
}

function sync(ed: HTMLElement) {
	const ta = fieldOf(ed)?.querySelector<HTMLTextAreaElement>('textarea[data-k]');
	if (!ta) return;
	const next = clean(serialize(ed));
	if (ta.value === next) return;
	ta.value = next;
	ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function restore(ed: HTMLElement) {
	ed.focus();
	const r = ranges.get(ed);
	const sel = window.getSelection();
	if (r && sel) {
		sel.removeAllRanges();
		sel.addRange(r);
	}
}

/** Installs the document-level handlers once. */
export function installTokenEditors() {
	if (installed || typeof document === 'undefined') return;
	installed = true;
	document.addEventListener('input', (e) => {
		const ed = editorOf(e.target);
		if (ed) sync(ed);
	});
	document.addEventListener('keydown', (e) => {
		const ed = editorOf(e.target);
		if (!ed || e.key !== 'Enter') return;
		e.preventDefault();
		if (ed.dataset.multiline === '1') {
			document.execCommand('insertLineBreak');
			sync(ed);
		}
	});
	document.addEventListener('paste', (e) => {
		const ed = editorOf(e.target);
		if (!ed) return;
		e.preventDefault();
		let text = e.clipboardData?.getData('text/plain') ?? '';
		if (ed.dataset.multiline !== '1') text = text.replace(/\s*\n\s*/g, ' ');
		document.execCommand('insertText', false, text);
		sync(ed);
	});
	document.addEventListener('selectionchange', () => {
		const sel = window.getSelection();
		if (!sel || !sel.rangeCount) return;
		const ed = editorOf(sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement ?? null);
		if (ed) ranges.set(ed, sel.getRangeAt(0).cloneRange());
	});
	document.addEventListener('mousedown', (e) => {
		if (e.target instanceof Element && e.target.closest('[data-tok-bold], [data-tok-menu-toggle], [data-tok-insert-item]')) e.preventDefault();
	});
	const closeMenus = (except?: Element | null) => {
		document.querySelectorAll('[data-tok-menu].open').forEach((m) => {
			if (m === except) return;
			m.classList.remove('open');
			m.parentElement?.querySelector('[data-tok-menu-toggle]')?.setAttribute('aria-expanded', 'false');
		});
	};
	document.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') closeMenus();
	});
	document.addEventListener('click', (e) => {
		const t = e.target instanceof Element ? e.target : null;
		const toggle = t?.closest('[data-tok-menu-toggle]');
		if (toggle) {
			const menu = toggle.parentElement?.querySelector('[data-tok-menu]');
			closeMenus(menu);
			const open = !menu?.classList.contains('open');
			menu?.classList.toggle('open', open);
			toggle.setAttribute('aria-expanded', String(open));
			return;
		}
		const item = t?.closest<HTMLElement>('[data-tok-insert-item]');
		if (item) {
			const ed = fieldOf(item)?.querySelector<HTMLElement>('[data-tok-editor]');
			if (ed) {
				restore(ed);
				document.execCommand('insertHTML', false, `${item.dataset.chip ?? ''}\u00a0`);
				sync(ed);
			}
			closeMenus();
			return;
		}
		if (!t?.closest('[data-tok-menu]')) closeMenus();
	});
	document.addEventListener('click', (e) => {
		const btn = e.target instanceof Element ? e.target.closest('[data-tok-bold]') : null;
		if (!btn) return;
		const ed = fieldOf(btn)?.querySelector<HTMLElement>('[data-tok-editor]');
		if (!ed) return;
		restore(ed);
		document.execCommand('bold');
		sync(ed);
	});
	document.addEventListener('change', (e) => {
		const select = e.target instanceof HTMLSelectElement && e.target.matches('[data-tok-insert]') ? e.target : null;
		if (!select || !select.value) return;
		const ed = fieldOf(select)?.querySelector<HTMLElement>('[data-tok-editor]');
		const opt = select.selectedOptions[0];
		if (ed && opt) {
			restore(ed);
			document.execCommand('insertHTML', false, `${opt.dataset.chip ?? ''}\u00a0`);
			sync(ed);
		}
		select.value = '';
	});
}
