import { error } from '@sveltejs/kit';
import { addDays } from '$lib/dates';
import { fillLive, hasLive } from '$lib/live';
import { isExec } from '$lib/perm';
import { all, first, groupStats, MEETING_SELECT, TASK_SELECT } from '$lib/server/db';
import { canEdit, latestVersion, pageBySlug } from '$lib/server/knowledge';
import { valuesFromSections } from '$lib/server/knowledge-values';
import { ALL_LEADS_SLUG, allLeadsRoster, onAllLeads } from '$lib/server/leads';
import { clubNow, notOver } from '$lib/server/meeting-content';
import { siteFeed } from '$lib/server/website';
import type { MeetingRow, TaskRow } from '$lib/types';
import type { PageServerLoad } from './$types';

/**
 * The All Leads page: what a team page is for a team, for the people on the all-lead meetings (everyone
 * marked Lead on a team, and the execs). It has no roster of its own to keep: the lead marks are the roster.
 */
export const load: PageServerLoad = async ({ locals: { env, viewer: v } }) => {
	const db = env.DB;
	if (!(await onAllLeads(db, v))) error(404, 'Not found');
	const { date: today, time: nowTime } = clubNow(env.TIMEZONE);
	const [upcoming, tasks, roster, page] = await Promise.all([
		// A meeting stays here until it ends, as on a team's page.
		all<MeetingRow>(db, `${MEETING_SELECT} WHERE m.all_leads = 1 AND ${notOver('m', '?1', '?2')} ORDER BY m.date, m.time LIMIT 10`, today, nowTime),
		// Open action items from the all-lead meetings: everyone on those meetings already sees them there.
		all<TaskRow>(db, `${TASK_SELECT} WHERE t.status = 'open' AND t.meeting_id IN (SELECT id FROM meetings WHERE all_leads = 1) ORDER BY t.due_date, t.id LIMIT 300`),
		allLeadsRoster(db),
		pageBySlug(db, ALL_LEADS_SLUG)
	]);
	const [latest, editable, groups] = await Promise.all([page ? latestVersion(db, page.id) : null, page ? canEdit(db, v, page) : isExec(v), groupStats(db, tasks)]);
	const body = latest?.body ?? '';
	return {
		title: 'All Leads',
		active: 'teams' as const,
		zone: env.TIMEZONE,
		today,
		due: addDays(today, 7),
		upcoming,
		tasks,
		groups,
		roster,
		doc: page
			? {
					slug: page.slug,
					body: hasLive(body) ? fillLive(body, valuesFromSections((await siteFeed(db)).sections)) : body,
					edited_at: latest?.edited_at ?? null,
					editor: latest?.name ?? null,
					editable
				}
			: null
	};
};
