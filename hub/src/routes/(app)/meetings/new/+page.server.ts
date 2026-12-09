import { redirect } from '@sveltejs/kit';
import { todayIn } from '$lib/dates';
import { canAssign, teamsFor } from '$lib/perm';
import { activeMembers, roster, teams, teamsByMember } from '$lib/server/db';
import type { MeetingKind } from '$lib/types';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, locals: { env, viewer: v } }) => {
	if (!canAssign(v)) redirect(303, '/meetings?error=forbidden');
	const kind: MeetingKind = url.searchParams.get('kind') === 'event' ? 'event' : 'meeting';
	const allLeads = url.searchParams.get('all_leads') === '1';
	const [allTeams, people, teamsOf] = await Promise.all([teams(env.DB), activeMembers(env.DB), teamsByMember(env.DB)]);
	const teamList = teamsFor(v, allTeams);
	const reqTeam = Number(url.searchParams.get('team'));
	const initialTeamId = teamList.some((t) => t.id === reqTeam) ? reqTeam : teamList[0]?.id;
	const picked = new Set(people.filter((p) => kind === 'event' || (initialTeamId !== undefined && teamsOf.get(p.id)?.includes(initialTeamId))).map((p) => p.id));
	return {
		title: kind === 'event' ? 'New club event' : 'New meeting',
		active: 'meetings' as const,
		kind,
		allLeads,
		initialTeamId: initialTeamId ?? null,
		today: todayIn(env.TIMEZONE),
		teamList: teamList.map(({ id, name }) => ({ id, name })),
		people: roster(people),
		picked,
		teamsOf
	};
};
