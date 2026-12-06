import { handbookPdf } from '$lib/server/handbook-pdf';
import { liveValues } from '$lib/server/live';
import { sectionData } from '$lib/server/site/store';
import { isExec } from '$lib/perm';
import type { RequestHandler } from './$types';

/** The whole knowledge base as one PDF, generated from the database on every download. */
export const GET: RequestHandler = async ({ url, locals: { env, viewer: v } }) => {
	const [live, club] = await Promise.all([liveValues(env.DB), sectionData(env.DB, 'club')]);
	const clubName = String(club.data.name ?? '').trim() || 'Agentic AI UW';
	const bytes = await handbookPdf(env.DB, { exec: isExec(v), clubName, zone: env.TIMEZONE, live });
	const filename = `${clubName.replace(/[^A-Za-z0-9]+/g, '-')}-Handbook.pdf`;
	return new Response(bytes, {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Disposition': `${url.searchParams.has('download') ? 'attachment' : 'inline'}; filename="${filename}"`,
			'Cache-Control': 'no-store'
		}
	});
};
