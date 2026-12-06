export type DocBlock =
	| { id: string; kind: 'check'; checked: boolean; text: string }
	| { id: string; kind: 'bullet'; indent: 0 | 1 | 2; text: string }
	| { id: string; kind: 'note'; text: string }
	| { id: string; kind: 'heading'; level: 1 | 2 | 3; text: string }
	| { id: string; kind: 'divider'; text: '' }
	| { id: string; kind: 'text'; text: string };

/**
 * Parse meeting agenda/notes Markdown into editable blocks.
 * - `- [ ]` / `- [x]` -> checkable agenda item
 * - `- ` / `* ` / `• ` (optional 2/4-space indent) -> bullet point (indent 0, 1, or 2)
 * - Other lines indented with 2+ spaces -> continuation lines of the preceding block
 */
export function parseMarkdownToBlocks(src: string, uid: () => string): DocBlock[] {
	const lines = src.split(/\r?\n/);
	const out: DocBlock[] = [];
	for (const raw of lines) {
		const line = raw.trimEnd();
		if (!line.trim()) continue;
		let m: RegExpMatchArray | null;
		if (/^\s*---+\s*$/.test(line)) {
			out.push({ id: uid(), kind: 'divider', text: '' });
		} else if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
			out.push({ id: uid(), kind: 'heading', level: m[1].length as 1 | 2 | 3, text: m[2] });
		} else if ((m = line.match(/^\s*>\s?(.*)$/))) {
			out.push({ id: uid(), kind: 'note', text: m[1] });
		} else if ((m = line.match(/^\s*[-*•]\s+\[( |x|X)\]\s*(.*)$/))) {
			out.push({ id: uid(), kind: 'check', checked: m[1].toLowerCase() === 'x', text: m[2] });
		} else if ((m = line.match(/^( *)[-*•]\s+(.*)$/))) {
			const indent = Math.min(2, Math.floor(m[1].length / 2)) as 0 | 1 | 2;
			out.push({ id: uid(), kind: 'bullet', indent, text: m[2] });
		} else if (/^ {2,}/.test(line) && out.length > 0 && out[out.length - 1].kind !== 'divider') {
			const prev = out[out.length - 1];
			const cont = line.replace(/^ {2,}/, '');
			prev.text = prev.text ? `${prev.text}\n${cont}` : cont;
		} else {
			out.push({ id: uid(), kind: 'text', text: line });
		}
	}
	return out;
}

/** Serialize editable blocks back to clean Markdown, indenting continuation lines by 2+ spaces. */
export function serializeBlocksToMarkdown(blocks: DocBlock[]): string {
	const lines: string[] = [];
	for (const b of blocks) {
		if (b.kind === 'divider') {
			lines.push('---');
			continue;
		}
		const parts = b.text
			.replace(/\r\n?/g, '\n')
			.split('\n')
			.map((l) => l.trimEnd());
		while (parts.length && !parts[0].trim()) parts.shift();
		while (parts.length && !parts[parts.length - 1].trim()) parts.pop();
		if (!parts.length) continue;

		const [first, ...rest] = parts;
		let contPad = '  ';
		if (b.kind === 'heading') {
			lines.push(`${'#'.repeat(b.level)} ${first.trimStart()}`);
		} else if (b.kind === 'note') {
			lines.push(`> ${first.trimStart()}`);
		} else if (b.kind === 'check') {
			lines.push(`- [${b.checked ? 'x' : ' '}] ${first.trimStart()}`);
		} else if (b.kind === 'bullet') {
			const pad = '  '.repeat(b.indent);
			lines.push(`${pad}- ${first.trimStart()}`);
			contPad = `${pad}  `;
		} else {
			lines.push(first);
		}
		for (const cont of rest) {
			if (cont.trim()) lines.push(`${contPad}${cont}`);
		}
	}
	return lines.join('\n');
}
