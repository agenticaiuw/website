import { clubBranding } from '$lib/server/website';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals: { env } }) => {
	const branding = await clubBranding(env.DB);
	return {
		clubName: branding.name,
		university: branding.university
	};
};
