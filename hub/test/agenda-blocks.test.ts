import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMarkdownToBlocks, serializeBlocksToMarkdown } from '../src/lib/agenda-blocks.ts';
import { renderMarkdown } from '../src/lib/markdown.ts';

let seq = 1;
const uid = () => `b${seq++}`;

test('multi-line check items round-trip through Markdown without collapsing onto line 1', () => {
	const input = [
		{
			id: 'b1',
			kind: 'check' as const,
			checked: false,
			text: 'Confirm the Team Documents:\n[Cloud Team Document](/handbook/cloud)\n[Product Design · Document](/handbook/product-design)\n[Hardware Team Document](/handbook/hardware)'
		},
		{
			id: 'b2',
			kind: 'check' as const,
			checked: false,
			text: 'Pull requests? Who decides?'
		}
	];

	const md = serializeBlocksToMarkdown(input);
	assert.equal(
		md,
		[
			'- [ ] Confirm the Team Documents:',
			'  [Cloud Team Document](/handbook/cloud)',
			'  [Product Design · Document](/handbook/product-design)',
			'  [Hardware Team Document](/handbook/hardware)',
			'- [ ] Pull requests? Who decides?'
		].join('\n')
	);

	const parsed = parseMarkdownToBlocks(md, uid);
	assert.equal(parsed.length, 2);
	assert.equal(parsed[0].kind, 'check');
	assert.equal(parsed[0].text, input[0].text);
	assert.equal(parsed[1].kind, 'check');
	assert.equal(parsed[1].text, input[1].text);
});

test('multi-line notes and renderMarkdown preserve continuation lines inside the same item', () => {
	const md = [
		'- [ ] Confirm the Team Documents:',
		'  [Cloud Team Document](/handbook/cloud)',
		'  [Hardware Team Document](/handbook/hardware)',
		'> First note line',
		'  Second note line'
	].join('\n');

	const parsed = parseMarkdownToBlocks(md, uid);
	assert.equal(parsed.length, 2);
	assert.equal(parsed[0].kind, 'check');
	assert.equal(parsed[0].text.split('\n').length, 3);
	assert.equal(parsed[1].kind, 'note');
	assert.equal(parsed[1].text, 'First note line\nSecond note line');

	const html = renderMarkdown(md, { checklistBullets: true });
	assert.match(html, /Confirm the Team Documents:<br><a href="\/handbook\/cloud"/);
	assert.match(html, /Cloud Team Document<\/a><br><a href="\/handbook\/hardware"/);
	assert.match(html, /First note line<br>Second note line/);
});

test('bullet points (top-level and indented) round-trip alongside checklist items', () => {
	const input = [
		{ id: 'b1', kind: 'check' as const, checked: false, text: 'Confirm Team Documents' },
		{ id: 'b2', kind: 'bullet' as const, indent: 1 as const, text: '[Cloud Team Document](/handbook/cloud)' },
		{ id: 'b3', kind: 'bullet' as const, indent: 1 as const, text: '[Hardware Team Document](/handbook/hardware)' },
		{ id: 'b4', kind: 'bullet' as const, indent: 2 as const, text: 'Sub-detail' },
		{ id: 'b5', kind: 'bullet' as const, indent: 0 as const, text: 'Top-level bullet' }
	];

	const md = serializeBlocksToMarkdown(input);
	assert.equal(
		md,
		[
			'- [ ] Confirm Team Documents',
			'  - [Cloud Team Document](/handbook/cloud)',
			'  - [Hardware Team Document](/handbook/hardware)',
			'    - Sub-detail',
			'- Top-level bullet'
		].join('\n')
	);

	const parsed = parseMarkdownToBlocks(md, uid);
	assert.equal(parsed.length, 5);
	assert.equal(parsed[0].kind, 'check');
	assert.equal(parsed[1].kind, 'bullet');
	if (parsed[1].kind === 'bullet') assert.equal(parsed[1].indent, 1);
	assert.equal(parsed[3].kind, 'bullet');
	if (parsed[3].kind === 'bullet') assert.equal(parsed[3].indent, 2);
	assert.equal(parsed[4].kind, 'bullet');
	if (parsed[4].kind === 'bullet') assert.equal(parsed[4].indent, 0);
});
