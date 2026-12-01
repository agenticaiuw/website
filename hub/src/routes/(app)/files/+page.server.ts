import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/** The club's files are archived: they're kept, and their links still download, but they have no page. */
export const load: PageServerLoad = () => redirect(301, '/handbook#archive');
