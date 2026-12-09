import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url }) => {
	const p = new URLSearchParams({ tab: 'decisions' });
	for (const k of ['status', 'scope', 'team']) {
		const val = url.searchParams.get(k);
		if (val) p.set(k, val);
	}
	redirect(302, `/handbook?${p.toString()}`);
};
