export type DocBlock =
	| { id: string; kind: 'check'; checked: boolean; text: string }
	| { id: string; kind: 'note'; text: string }
	| { id: string; kind: 'heading'; level: 1 | 2 | 3; text: string }
	| { id: string; kind: 'divider'; text: '' }
	| { id: string; kind: 'text'; text: string };

/**
 * Parse meeting agenda/notes Markdown into editable blocks.
 * Lines indented with 2+ spaces (that aren't a new checkbox item) attach as continuation lines
 * of the preceding block, so multi-line agenda items round-trip without collapsing onto line 1.
 */
export function parseMarkdownToBlocks(src: string, uid: () => string): DocBlock[] {
	const lines = src.split(/\r?\n/);
	const out: DocBlock[] = [];
	for (const raw of lines) {
		const line = raw.trimEnd();
		if (!line.trim()) continue;
		const prev = out[out.length - 1];
		if (
			/^ {2,}/.test(line) &&
			prev &&
			prev.kind !== 'divider' &&
			!/^\s*[-*•]\s+\[( |x|X)\]\s*/.test(line)
		) {
			prev.text = prev.text ? `${prev.text}\n${line.replace(/^ {2}/, '')}` : line.replace(/^ {2}/, '');
			continue;
		}
		let m: RegExpMatchArray | null;
		if (/^\s*---+\s*$/.test(line)) {
			out.push({ id: uid(), kind: 'divider', text: '' });
		} else if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
			out.push({ id: uid(), kind: 'heading', level: m[1].length as 1 | 2 | 3, text: m[2] });
		} else if ((m = line.match(/^\s*>\s?(.*)$/))) {
			out.push({ id: uid(), kind: 'note', text: m[1] });
		} else if ((m = line.match(/^\s*[-*•]\s+\[( |x|X)\]\s*(.*)$/))) {
			out.push({ id: uid(), kind: 'check', checked: m[1].toLowerCase() === 'x', text: m[2] });
		} else if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
			out.push({ id: uid(), kind: 'check', checked: false, text: m[1] });
		} else {
			out.push({ id: uid(), kind: 'text', text: line });
		}
	}
	return out;
}

/** Serialize editable blocks back to clean Markdown, indenting continuation lines by 2 spaces. */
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
		if (b.kind === 'heading') {
			lines.push(`${'#'.repeat(b.level)} ${first.trimStart()}`);
		} else if (b.kind === 'note') {
			lines.push(`> ${first.trimStart()}`);
		} else if (b.kind === 'check') {
			lines.push(`- [${b.checked ? 'x' : ' '}] ${first.trimStart()}`);
		} else {
			lines.push(first);
		}
		for (const cont of rest) {
			if (cont.trim()) lines.push(`  ${cont}`);
		}
	}
	return lines.join('\n');
}
