import { error, redirect } from '@sveltejs/kit';
import { readForm, str, type FormData } from '$lib/server/form';
import { recordEdit, snapshotOutreach } from '$lib/server/history';
import { addOutreach, bulkDeleteOutreach, bulkUpdateOutreach, businessTeamId, isBulkField, parseOutreachIds, readOutreach } from '$lib/server/outreach';
import { businessOnly } from '$lib/server/form';
import type { Actions, PageServerLoad } from './$types';

const backToOutreach = (form: FormData, key: 'ok' | 'error', value: string) => {
	const next = new URLSearchParams({ [key]: value });
	for (const [field, param] of [['contact_q', 'q'], ['contact_status', 'status'], ['contact_scope', 'scope'], ['contact_kind', 'kind'], ['contact_view', 'view']]) {
		const v = str(form[field], 100);
		if (v) next.set(param, v);
	}
	return `/outreach?${next}`;
};

/** The contacts list moved to the Business team's page. Old links and filters land there. */
export const load: PageServerLoad = async ({ url, locals: { env, viewer } }) => {
	businessOnly(viewer);
	const team = await businessTeamId(env.DB);
	if (!team) error(404, 'Not found');
	const next = new URLSearchParams();
	for (const [from, to] of [['ok', 'ok'], ['error', 'error'], ['q', 'contact_q'], ['status', 'contact_status'], ['scope', 'contact_scope'], ['kind', 'contact_kind'], ['view', 'contact_view']])
		if (url.searchParams.get(from)) next.set(to, url.searchParams.get(from)!);
	next.set('tab', 'contacts');
	redirect(303, `/teams/${team}?${next}`);
};

export const actions: Actions = {
	add: async ({ request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const { values, error } = readOutreach(await readForm(request));
		if (error) redirect(303, `/outreach?error=${error}`);
		const newId = await addOutreach(env.DB, values);
		const after = await snapshotOutreach(env.DB, newId);
		await recordEdit(env.DB, {
			entityType: 'outreach',
			entityId: newId,
			action: 'create',
			summary: `Added ${values.organization || values.name}`,
			after,
			editor: viewer
		});
		redirect(303, '/outreach?ok=created');
	},

	bulkUpdate: async ({ request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const form = await readForm(request);
		const ids = parseOutreachIds(form.id);
		if (!ids.length) redirect(303, backToOutreach(form, 'error', 'contacts-none'));
		const field = str(form.field, 40);
		if (!isBulkField(field)) redirect(303, backToOutreach(form, 'error', 'missing'));
		const value = str(form.value, 200);
		const befores = await Promise.all(ids.map((cid) => snapshotOutreach(env.DB, cid)));
		await bulkUpdateOutreach(env.DB, ids, field, value);
		for (let i = 0; i < ids.length; i++) {
			const after = await snapshotOutreach(env.DB, ids[i]);
			await recordEdit(env.DB, {
				entityType: 'outreach',
				entityId: ids[i],
				action: 'bulk_update',
				summary: `Bulk set ${field} to "${value}" on ${befores[i]?.row.organization || befores[i]?.row.name || `#${ids[i]}`}`,
				before: befores[i],
				after,
				editor: viewer
			});
		}
		redirect(303, backToOutreach(form, 'ok', 'contacts-updated'));
	},

	bulkDelete: async ({ request, locals: { env, viewer } }) => {
		businessOnly(viewer);
		const form = await readForm(request);
		const ids = parseOutreachIds(form.id);
		if (!ids.length) redirect(303, backToOutreach(form, 'error', 'contacts-none'));
		const befores = await Promise.all(ids.map((cid) => snapshotOutreach(env.DB, cid)));
		await bulkDeleteOutreach(env.DB, ids);
		for (let i = 0; i < ids.length; i++) {
			await recordEdit(env.DB, {
				entityType: 'outreach',
				entityId: ids[i],
				action: 'delete',
				summary: `Deleted ${befores[i]?.row.organization || befores[i]?.row.name || `#${ids[i]}`}`,
				before: befores[i],
				after: null,
				editor: viewer
			});
		}
		redirect(303, backToOutreach(form, 'ok', 'contacts-deleted'));
	}
};
