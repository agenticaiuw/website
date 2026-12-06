import assert from 'node:assert/strict';
import test from 'node:test';
import { docToPlainText, isRichHtml, markdownToEditorHtml, sanitizeDocHtml, toEditorHtml } from '../src/lib/doc-html.ts';

test('sanitizeDocHtml keeps safe TipTap HTML and strips scripts/handlers/javascript links', () => {
	const dirty =
		'<p>Hello <strong>world</strong> <a href="https://agenticaiuw.com/teams/" onclick="alert(1)">Teams</a></p>' +
		'<img src="/files/abc?inline=1" alt="whiteboard" onerror="alert(1)">' +
		'<img src="javascript:evil()" alt="bad">' +
		'<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Done</p></li></ul>' +
		'<script>alert(1)</script><a href="javascript:evil()">Bad</a>';
	const clean = sanitizeDocHtml(dirty);
	assert.match(clean, /<strong>world<\/strong>/);
	assert.match(clean, /<a href="https:\/\/agenticaiuw\.com\/teams\/" target="_blank" rel="noopener noreferrer">Teams<\/a>/);
	assert.match(clean, /<img src="\/files\/abc\?inline=1" alt="whiteboard" loading="lazy">/);
	assert.match(clean, /<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Done<\/p><\/li><\/ul>/);
	assert.doesNotMatch(clean, /<script|onclick|onerror|javascript:/i);
});

test('markdownToEditorHtml converts legacy checklist, nested bullets, links, and quotes to TipTap HTML', () => {
	const md = [
		'- [ ] Confirm Team Documents:',
		'  [Cloud Team Document](/handbook/cloud)',
		'  - [Hardware Team Document](/handbook/hardware)',
		'> Decided to ship tonight'
	].join('\n');
	const html = markdownToEditorHtml(md);
	assert.equal(isRichHtml(html), true);
	assert.match(html, /<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Confirm Team Documents:<br><a href="\/handbook\/cloud"/);
	assert.match(html, /<ul><li><p><a href="\/handbook\/hardware"/);
	assert.match(html, /<blockquote><p>Decided to ship tonight<\/p><\/blockquote>/);
});

test('toEditorHtml preserves existing HTML and docToPlainText formats readable email text', () => {
	const html = '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Confirm docs</p></li></ul><ul><li><p>Cloud &amp; Hardware</p></li></ul>';
	assert.equal(toEditorHtml(html), html);
	const plain = docToPlainText(html);
	assert.match(plain, /☐ Confirm docs/);
	assert.match(plain, /• Cloud & Hardware/);
});
