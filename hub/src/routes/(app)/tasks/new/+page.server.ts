import { error } from '@sveltejs/kit';
import { loadClubNeedsForm, readSurveyResponse } from '$lib/server/club-needs';
import { addDays, todayIn } from '$lib/dates';
import { activeMembers, roster, teams, teamsByMember } from '$lib/server/db';
import { id } from '$lib/server/form';
import { isExec, teamsFor } from '$lib/perm';
import type { Team, Viewer } from '$lib/types';
import type { PageServerLoad } from './$types';

function assignableTeams(v: Viewer, all: Team[]) {
	// Anyone can file a task for themselves under a team they're on.
	return isExec(v) ? all : all.filter((t) => v.leadOf.has(t.id) || (t.kind === 'project' && v.teamIds.has(t.id)));
}

export const load: PageServerLoad = async ({ url, locals: { env, viewer: v } }) => {
	const survey = url.searchParams.get('survey') === 'club-needs';
	const responseId = id(url.searchParams.get('needs_response'));
	const [response, surveyForm] = await Promise.all([
		responseId ? readSurveyResponse(env.DB, v, responseId) : Promise.resolve(null),
		survey || responseId ? loadClubNeedsForm(env.DB) : Promise.resolve(null)
	]);
	if (responseId && !response) error(404, 'Response not found');
	const today = todayIn(env.TIMEZONE);
	const [people, teamList, teamsOf] = await Promise.all([activeMembers(env.DB), teams(env.DB), teamsByMember(env.DB)]);
	const onTeam = (memberId: number, teamId: number) => teamsOf.get(memberId)?.includes(teamId) ?? false;
	const preTeam = id(url.searchParams.get('team'));
	const preAssignee = id(url.searchParams.get('assignee'));
	const short = (t: Team) => ({ id: t.id, name: t.name });
	return {
		title: 'New task',
		survey,
		surveyTitle: surveyForm?.title ?? 'Club Needs Survey',
		responseId,
		responder: response?.name,
		active: 'tasks' as const,
		today,
		nowMs: Date.now(),
		timeZone: env.TIMEZONE,
		due: addDays(today, 7),
		minDue: addDays(today, -365),
		people: roster((survey || responseId) && !isExec(v) ? people.filter(p => p.id === v.id || [...v.leadOf].some(t => onTeam(p.id,t))) : people),
		teamsOf,
		pickTeams: teamsFor(v, teamList).filter((t) => people.some((p) => onTeam(p.id, t.id))).map(short),
		ownTeams: assignableTeams(v, teamList).map(short),
		preTeam,
		picked: new Set(preTeam ? people.filter((p) => onTeam(p.id, preTeam)).map((p) => p.id) : (survey || responseId) && !preAssignee ? [] : [preAssignee ?? v.id])
	};
};
