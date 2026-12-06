import { error, redirect } from '@sveltejs/kit';
import { foldDaily } from '../tasks';
import { boardTasks } from './board';
import { addDays, todayIn } from '../dates';
import { all, BUSINESS_TEAM, first, groupStats, MEETING_SELECT, MEETING_VISIBLE, TASK_ON_TEAM, TASK_SELECT, TASK_VISIBLE, visible as canSee } from './db';
import { activeDecisionsForTeam } from './decisions';
import { canRemoveFile, type ClubFile } from './files';
import { id, isHttpUrl } from './form';
import { commitLog } from './kb-commits';
import { clubNow, notOver } from './meeting-content';
import { teamLibrary, teamRoster, teamSubteams } from './teams';
import { fillLive, hasLive } from '../live';
import { canRunBusiness, isExec } from '../perm';
import { valuesFromSections } from './knowledge-values';
import { contactsSection } from './outreach';
import { headBookings, teamSignups } from './signups';
import { loadClubNeedsForm } from './club-needs';
import { canRead, canEdit as canEditPage, latestVersion, teamPage } from './knowledge';
import { siteFeed } from './website';
import type { Env, MeetingRow, TaskRow, Team, Viewer } from '../types';

export type TeamTab = 'docs' | 'tasks' | 'meetings' | 'files' | 'members' | 'contacts';

const TEAM_TABS: TeamTab[] = ['docs', 'tasks', 'meetings', 'files', 'members', 'contacts'];

/** Everything the team page (and a subteam's view of it) shows. `subteamParam` is set on /teams/:id/subteams/:subteam. */
export async function loadTeamPage(env: Env, v: Viewer, url: URL, teamParam: string, subteamParam?: string) {
	const db = env.DB;
	const team = await first<Team>(db, 'SELECT * FROM teams WHERE id = ?', id(teamParam));
	if (!team || (team.kind === 'exec' && !isExec(v))) error(404, 'Not found');
	const root = `/teams/${team.id}`;
	const { date: today, time: nowTime } = clubNow(env.TIMEZONE);
	const [members, subteams] = await Promise.all([teamRoster(db, team.id), teamSubteams(db, team.id)]);
	const editable = isExec(v) || members.some((m) => m.id === v.id && m.can_manage_page);
	const visible = subteams.filter((s) => !s.archived || editable);
	const legacySubteam = url.searchParams.get('subteam');
	if (!subteamParam && legacySubteam && id(legacySubteam)) redirect(303, `${root}/subteams/${id(legacySubteam)}`);
	const subteamId = subteamParam ? id(subteamParam) : null;
	const selected = subteamId ? visible.find((s) => s.id === subteamId) : undefined;
	if (subteamParam && !selected) error(404, 'Not found');
	const selectedIds = selected ? [selected.id] : [];
	const meetingsOn = `m.id IN (SELECT meeting_id FROM meeting_teams WHERE team_id = ?2) AND ${canSee(v, MEETING_VISIBLE)}`;
	const manager = isExec(v) || v.leadOf.has(team.id);
	const canAddMember = !team.archived && (isExec(v) || (team.kind === 'project' && v.leadOf.has(team.id)));
	const canUploadFile = !team.archived && (isExec(v) || v.teamIds.has(team.id));
	const isBusinessTeam = team.is_business !== undefined ? !!team.is_business : team.name === BUSINESS_TEAM;
	const showClubNeeds = !selected && (team.kind === 'exec' || isBusinessTeam);
	const canSeeBusinessTools = canRunBusiness(v);
	const [tasks, everyDay, subRoster, library, upcoming, recent, contacts, signups, rawTeamFiles, rawTeamFolders, availablePeople, clubNeedsRow, clubNeedsForm, decisions] = await Promise.all([
		boardTasks(db, v.id, { team: team.id, subteams: selectedIds }),
		// The hub's regular tasks for this team, as the viewer may see them; finished ones for 30 days.
		selectedIds.length
			? Promise.resolve([])
			: all<TaskRow>(db, `${TASK_SELECT} WHERE ${TASK_ON_TEAM(2)} AND ${canSee(v, TASK_VISIBLE)} AND COALESCE(t.club_needs_form, 0) = 0 AND (t.status = 'open' OR t.completed_at >= ?3) ORDER BY t.due_date, t.id LIMIT 300`, v.id, team.id, addDays(today, -30)),
		all<{ subteam_id: number; member_id: number }>(db, 'SELECT subteam_id, member_id FROM subteam_members WHERE team_id = ?', team.id),
		teamLibrary(db, v, team.id),
		// A meeting moves from upcoming to recent when it ends, not at midnight.
		selected ? Promise.resolve([]) : all<MeetingRow>(db, `${MEETING_SELECT} WHERE ${meetingsOn} AND ${notOver('m', '?3', '?4')} ORDER BY m.date, m.time LIMIT 10`, v.id, team.id, today, nowTime),
		selected ? Promise.resolve([]) : all<MeetingRow>(db, `${MEETING_SELECT} WHERE ${meetingsOn} AND NOT ${notOver('m', '?3', '?4')} ORDER BY m.date DESC, m.time DESC LIMIT 5`, v.id, team.id, today, nowTime),
		// Outside contacts live on the Business team's page, for execs and the team.
		!selected && isBusinessTeam && canSeeBusinessTools ? contactsSection(db, url) : Promise.resolve(null),
		// People who signed up for the team at /join, for its execs and leads.
		!selected && manager && team.kind === 'project' ? teamSignups(db, team.id) : Promise.resolve([]),
		selected
			? Promise.resolve([])
			: all<ClubFile>(
					db,
					`SELECT f.key, f.name, f.media_type, f.size, f.updated_at, f.team_id, t.name AS team_name, t.kind AS team_kind,
						f.uploaded_by, up.name AS uploader, f.removed_at, rm.name AS remover,
						COALESCE(f.folder, '') AS folder, COALESCE(f.taken_at, '') AS taken_at, COALESCE(f.photo_group, '') AS photo_group
					 FROM club_files f
					 LEFT JOIN teams t ON t.id = f.team_id
					 LEFT JOIN members up ON up.id = f.uploaded_by
					 LEFT JOIN members rm ON rm.id = f.removed_by
					 WHERE f.team_id = ? AND f.removed_at = ''
					 ORDER BY COALESCE(NULLIF(f.taken_at, ''), f.updated_at) DESC, f.name COLLATE NOCASE`,
					team.id
				).catch(() =>
					all<ClubFile>(
						db,
						`SELECT f.key, f.name, f.media_type, f.size, f.updated_at, f.team_id, t.name AS team_name, t.kind AS team_kind,
							f.uploaded_by, up.name AS uploader, f.removed_at, rm.name AS remover
						 FROM club_files f
						 LEFT JOIN teams t ON t.id = f.team_id
						 LEFT JOIN members up ON up.id = f.uploaded_by
						 LEFT JOIN members rm ON rm.id = f.removed_by
						 WHERE f.team_id = ? AND f.removed_at = ''
						 ORDER BY f.updated_at DESC, f.name COLLATE NOCASE`,
						team.id
					)
				),
		selected
			? Promise.resolve([])
			: all<{ name: string }>(
					db,
					'SELECT name FROM team_file_folders WHERE team_id = ? ORDER BY name COLLATE NOCASE',
					team.id
				).catch(() => []),
		!selected && canAddMember
			? all<{ id: number; name: string; email: string }>(
					db,
					`SELECT id, name, email FROM members
					 WHERE active = 1 AND id NOT IN (SELECT member_id FROM team_members WHERE team_id = ?)
					 ORDER BY name COLLATE NOCASE`,
					team.id
				)
			: Promise.resolve([]),
		showClubNeeds && canSeeBusinessTools
			? first<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM club_needs_responses').catch(() => null)
			: Promise.resolve(null),
		showClubNeeds ? loadClubNeedsForm(db) : Promise.resolve(null),
		selected ? Promise.resolve([]) : activeDecisionsForTeam(db, v, team.id)
	]);
	// One row per person for a daily task, however many days are open.
	const legacy = foldDaily(everyDay);
	const requestedTab = url.searchParams.get('tab') as TeamTab | null;
	const hasContactFilter = !!(url.searchParams.get('contact_q') || url.searchParams.get('contact_status') || url.searchParams.get('contact_scope') || url.searchParams.get('contact_kind') || url.searchParams.get('contact_view'));
	const hasLibraryFilter = !!(
		url.searchParams.get('library_type') ||
		url.searchParams.get('library_person') ||
		url.searchParams.get('library_creator') ||
		url.searchParams.get('library_meeting') ||
		url.searchParams.get('library_group')
	);
	let tab: TeamTab = requestedTab && TEAM_TABS.includes(requestedTab) ? requestedTab : hasContactFilter && contacts ? 'contacts' : hasLibraryFilter ? 'files' : 'docs';
	if (tab === 'contacts' && !contacts) tab = 'docs';
	const back = selected ? `${root}/subteams/${selected.id}` : `${root}?tab=${tab}`;
	// People on the team open the page on what is next: the next meeting and the open tasks, above the document.
	// Everyone who can open an exec team's page is an exec, so they all count as on it.
	const onTeam = !selected && !team.archived && (team.kind === 'exec' || v.teamIds.has(team.id));
	const [about, groups] = await Promise.all([
		selected ? null : teamAbout(env, v, team),
		// A shared task shows once in that list, with everyone's progress.
		onTeam ? groupStats(db, legacy) : new Map<number, { total: number; done: number }>()
	]);
	if (!selected && !team.archived && url.searchParams.get('edit') === '1' && about?.pageEditable) {
		redirect(303, about.page ? `/handbook/${about.page.slug}?edit` : `${root}/context`);
	}
	const canCreate = !team.archived && !selected?.archived && (isExec(v) || v.teamIds.has(team.id));
	const resources = (
		[
			['Discord', team.discord_url],
			['GitHub', team.github_url]
		] as [string, string | undefined][]
	).filter((pair): pair is [string, string] => !!pair[1] && isHttpUrl(pair[1]));
	const q = (key: string) => url.searchParams.get(key) ?? '';
	const teamFiles = rawTeamFiles.map((f) => ({
		key: f.key,
		name: f.name,
		media_type: f.media_type,
		size: f.size,
		updated_at: f.updated_at,
		uploader: f.uploader,
		folder: f.folder ?? '',
		taken_at: f.taken_at ?? '',
		photo_group: f.photo_group ?? '',
		canRemove: canRemoveFile(v, f)
	}));
	const folderSet = new Set<string>(rawTeamFolders.map((r) => r.name));
	for (const f of teamFiles) {
		if (f.folder) folderSet.add(f.folder);
	}
	const teamFolders = [...folderSet].sort((a, b) => a.localeCompare(b));
	const activeFolder = q('folder').trim();
	return {
		title: selected?.name ?? team.name,
		active: 'teams' as const,
		zone: env.TIMEZONE,
		today,
		root,
		back,
		tab,
		team: { id: team.id, name: team.name, kind: team.kind, archived: team.archived, discord_url: team.discord_url ?? '', github_url: team.github_url ?? '', cal_url: team.cal_url ?? '' },
		about,
		// Emails only go to people who pick team members (and need NetIDs to tell names apart).
		members: editable || manager ? members : members.map((m) => ({ ...m, email: '' })),
		availablePeople,
		canAddMember,
		subteams: visible,
		selected: selected ?? null,
		selectedIds,
		subRoster,
		editable,
		manager,
		canCreate,
		canUploadFile,
		onTeam,
		tasks,
		legacy,
		groups,
		teamFiles,
		teamFolders,
		activeFolder: teamFolders.includes(activeFolder) ? activeFolder : '',
		library,
		libraryFilters: { type: q('library_type'), person: q('library_person'), creator: q('library_creator'), meeting: q('library_meeting'), group: q('library_group') },
		upcoming,
		recent,
		decisions,
		contacts,
		clubNeedsSurvey: showClubNeeds ? { title: clubNeedsForm?.title ?? 'Club Needs Survey', responseCount: canSeeBusinessTools ? (clubNeedsRow?.n ?? 0) : null } : null,
		signups: signups.map((s) => ({ name: s.name, major: s.major, day: todayIn(env.TIMEZONE, new Date(s.created_at)) })),
		resources,
		due: addDays(today, 7),
		assignedPeople: new Set(!selectedIds.length && v.teamIds.has(team.id) ? [v.id] : []),
		assignedSubteams: new Set(manager ? selectedIds : [])
	};
}

/**
 * What the team does, each part written once: the public website card (line, goals, code) and the
 * team's official Markdown document are both edited on the team's own Knowledge Base page.
 */
async function teamAbout(env: Env, v: Viewer, team: Pick<Team, 'id' | 'kind'>) {
	const db = env.DB;
	const teamId = team.id;
	const [{ sections }, candidate] = await Promise.all([siteFeed(db), teamPage(db, teamId)]);
	const page = candidate && canRead(v, candidate) ? candidate : null;
	const site = sections.teams;
	const items = (Array.isArray(site.items) ? site.items : []) as { team?: unknown; k?: unknown; line?: unknown; goals?: unknown; code?: unknown }[];
	const item = items.find((i) => Number(i.team) === teamId);
	const [latest, commits] = page ? await Promise.all([latestVersion(db, page.id), commitLog(db, env.APP_SECRET, page.id)]) : [null, []];
	const body = latest?.body ?? '';
	const live = valuesFromSections(sections);
	const pageEditable = page ? await canEditPage(db, v, page) : isExec(v) || v.leadOf.has(teamId);
	const repoHref = typeof sections.project?.repoHref === 'string' ? sections.project.repoHref.trim().replace(/\/$/, '') : '';
	return {
		bookings: headBookings({ id: teamId, name: '' }, { teams: site, board: sections.board }),
		k: typeof item?.k === 'string' ? item.k : '',
		line: typeof item?.line === 'string' ? item.line : '',
		goals: Array.isArray(item?.goals) ? item.goals.filter((g): g is string => typeof g === 'string' && !!g.trim()) : [],
		code: Array.isArray(item?.code) ? item.code.filter((c): c is string => typeof c === 'string' && !!c.trim()) : [],
		goalsLabel: typeof site.goalsLabel === 'string' && site.goalsLabel ? site.goalsLabel : 'Goals',
		codeLabel: typeof site.codeLabel === 'string' && site.codeLabel ? site.codeLabel : 'Code',
		repoHref,
		overviewInDocument: body.includes(`{{team_overview:${teamId}}}`),
		website: !!item,
		canEditWebsite: team.kind === 'project' && (canRunBusiness(v) || pageEditable),
		page: page
			? {
					id: page.id,
					slug: page.slug,
					title: page.title,
					body: hasLive(body) ? fillLive(body, live) : body,
					rawBody: pageEditable ? body : '',
					latestId: latest?.id ?? 0,
					edited_at: latest?.edited_at ?? null,
					editor: latest?.name ?? null
				}
			: null,
		live,
		commits,
		pageEditable
	};
}

export type TeamPageData = Awaited<ReturnType<typeof loadTeamPage>>;
