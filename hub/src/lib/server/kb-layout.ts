import { fail, redirect } from '@sveltejs/kit';
import { isExec } from '../perm';
import { str, type FormData } from './form';
import { applyStructureJson } from './kb-structure';
import { readProof } from './passkeys';
import type { Env, Viewer } from '../types';

/**
 * Saves the knowledge base's layout (names, order, which page holds which block, field labels)
 * from an inline layout editor or the raw JSON editor. Both post the same `json` document.
 * `back` gets the page to return to, given the saved doc (a page's slug may have changed).
 */
export async function saveLayout(form: FormData, env: Env, v: Viewer, url: URL, back: (json: unknown) => string) {
	if (!isExec(v)) redirect(303, '/handbook?error=forbidden');
	const raw = str(form.json, 500_000);
	const note = str(form.note, 200);
	const base = Number(str(form.base)) || 0;
	const res = await applyStructureJson(env.DB, env.APP_SECRET, v, raw, note, { base, proof: readProof(form), origin: url.origin });
	if (!res.ok) return fail(400, { layoutErrors: res.errors, layoutDraft: raw, layoutNote: note });
	let doc: unknown = null;
	try {
		doc = JSON.parse(raw);
	} catch {
		/* already validated */
	}
	redirect(303, `${back(doc)}${back(doc).includes('?') ? '&' : '?'}ok=${res.signed ? 'signed' : 'saved'}`);
}
