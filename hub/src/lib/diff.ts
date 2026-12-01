export type DiffLine = {
	kind: 'same' | 'add' | 'del';
	oldLine: number | null;
	newLine: number | null;
	text: string;
};

export type DiffHunk = {
	header: string;
	lines: DiffLine[];
};

const splitLines = (text: string) => (text === '' ? [] : text.replace(/\r\n/g, '\n').split('\n'));

/** Line-by-line LCS diff for Knowledge Base commit history. */
export function diffLines(before: string, after: string): { added: number; removed: number; lines: DiffLine[] } {
	const a = splitLines(before);
	const b = splitLines(after);
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	let endA = a.length - 1;
	let endB = b.length - 1;
	while (endA >= start && endB >= start && a[endA] === b[endB]) {
		endA--;
		endB--;
	}
	const lines: DiffLine[] = [];
	for (let i = 0; i < start; i++) lines.push({ kind: 'same', oldLine: i + 1, newLine: i + 1, text: a[i] });

	const midA = a.slice(start, endA + 1);
	const midB = b.slice(start, endB + 1);
	let added = 0;
	let removed = 0;

	if (midA.length * midB.length > 250_000) {
		for (let i = 0; i < midA.length; i++) {
			lines.push({ kind: 'del', oldLine: start + i + 1, newLine: null, text: midA[i] });
			removed++;
		}
		for (let j = 0; j < midB.length; j++) {
			lines.push({ kind: 'add', oldLine: null, newLine: start + j + 1, text: midB[j] });
			added++;
		}
	} else if (midA.length || midB.length) {
		const m = midA.length;
		const n = midB.length;
		const dp = new Int32Array((m + 1) * (n + 1));
		const stride = n + 1;
		for (let i = m - 1; i >= 0; i--) {
			for (let j = n - 1; j >= 0; j--) {
				dp[i * stride + j] = midA[i] === midB[j]
					? dp[(i + 1) * stride + (j + 1)] + 1
					: Math.max(dp[(i + 1) * stride + j], dp[i * stride + (j + 1)]);
			}
		}
		let i = 0;
		let j = 0;
		while (i < m && j < n) {
			if (midA[i] === midB[j]) {
				lines.push({ kind: 'same', oldLine: start + i + 1, newLine: start + j + 1, text: midA[i] });
				i++;
				j++;
			} else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
				lines.push({ kind: 'del', oldLine: start + i + 1, newLine: null, text: midA[i] });
				removed++;
				i++;
			} else {
				lines.push({ kind: 'add', oldLine: null, newLine: start + j + 1, text: midB[j] });
				added++;
				j++;
			}
		}
		while (i < m) {
			lines.push({ kind: 'del', oldLine: start + i + 1, newLine: null, text: midA[i] });
			removed++;
			i++;
		}
		while (j < n) {
			lines.push({ kind: 'add', oldLine: null, newLine: start + j + 1, text: midB[j] });
			added++;
			j++;
		}
	}

	for (let k = 0; k < a.length - 1 - endA; k++) {
		lines.push({ kind: 'same', oldLine: endA + 2 + k, newLine: endB + 2 + k, text: a[endA + 1 + k] });
	}
	return { added, removed, lines };
}

/** Groups changed diff lines into compact unified hunks with surrounding context lines. */
export function diffHunks(lines: DiffLine[], context = 2): DiffHunk[] {
	const changed: number[] = [];
	for (let i = 0; i < lines.length; i++) if (lines[i].kind !== 'same') changed.push(i);
	if (!changed.length) return [];
	const ranges: [number, number][] = [];
	for (const idx of changed) {
		const lo = Math.max(0, idx - context);
		const hi = Math.min(lines.length - 1, idx + context);
		if (ranges.length && lo <= ranges[ranges.length - 1][1] + 1) ranges[ranges.length - 1][1] = hi;
		else ranges.push([lo, hi]);
	}
	return ranges.map(([lo, hi]) => {
		const slice = lines.slice(lo, hi + 1);
		const oldStart = slice.find((l) => l.oldLine !== null)?.oldLine ?? 0;
		const newStart = slice.find((l) => l.newLine !== null)?.newLine ?? 0;
		const oldCount = slice.filter((l) => l.kind !== 'add').length;
		const newCount = slice.filter((l) => l.kind !== 'del').length;
		return { header: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`, lines: slice };
	});
}
