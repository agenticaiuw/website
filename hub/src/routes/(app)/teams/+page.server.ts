import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/** Teams are listed directly in the sidebar now. */
export const load: PageServerLoad = () => redirect(303, '/');
