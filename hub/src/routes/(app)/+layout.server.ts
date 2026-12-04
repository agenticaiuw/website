import { canRunBusiness, isExec } from '$lib/perm';
import { all, first, TASK_COUNT } from '$lib/server/db';
import { unreadCount } from '$lib/server/inbox';
import { loadKbConfig } from '$lib/server/kb-structure';
import { onAllLeads } from '$lib/server/leads';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals: { viewer, env } }) => {
	const exec = isExec(viewer);
	type TeamRow = { id: number; name: string; kind: 'exec' | 'project'; is_mine: number };
	const [unread, openRow, teamRows, kbConfig, allLeads] = await Promise.all([
		canRunBusiness(viewer) ? unreadCount(env.DB).catch(() => 0) : Promise.resolve(0),
		first<{ n: number }>(
			env.DB,
			`SELECT
				(SELECT ${TASK_COUNT} FROM tasks t WHERE t.assignee_id = ?1 AND t.status = 'open') +
				(SELECT COUNT(*) FROM board_tasks b WHERE b.status IN ('open', 'in_progress')
				 AND EXISTS (SELECT 1 FROM board_task_recipients r WHERE r.task_id = b.id AND r.member_id = ?1)) AS n`,
			viewer.id
		).catch(() => ({ n: 0 })),
		all<TeamRow>(
			env.DB,
			`SELECT DISTINCT t.id, t.name, t.kind,
				CASE WHEN tm.member_id IS NOT NULL OR (?2 = 1 AND t.kind = 'exec') THEN 1 ELSE 0 END AS is_mine
			 FROM teams t
			 LEFT JOIN team_members tm ON tm.team_id = t.id AND tm.member_id = ?1
			 LEFT JOIN kb_pages p ON p.team_id = t.id AND p.removed_at = ''
			 WHERE t.archived = 0 AND (t.kind != 'exec' OR ?2 = 1)
			 ORDER BY CASE WHEN t.kind = 'exec' THEN 0 ELSE 1 END, COALESCE(p.sort, 999999), t.name COLLATE NOCASE`,
			viewer.id,
			exec ? 1 : 0
		).catch(() =>
			all<TeamRow>(
				env.DB,
				`SELECT DISTINCT t.id, t.name, t.kind,
					CASE WHEN tm.member_id IS NOT NULL OR (?2 = 1 AND t.kind = 'exec') THEN 1 ELSE 0 END AS is_mine
				 FROM teams t LEFT JOIN team_members tm ON tm.team_id = t.id AND tm.member_id = ?1
				 WHERE t.archived = 0 AND (t.kind != 'exec' OR ?2 = 1)
				 ORDER BY CASE WHEN t.kind = 'exec' THEN 0 ELSE 1 END, t.name COLLATE NOCASE`,
				viewer.id,
				exec ? 1 : 0
			).catch(() => [])
		),
		loadKbConfig(env.DB).catch(() => ({ terminology: { hubLabel: 'Knowledge base' } })),
		// Leads and execs get the All Leads page among their teams.
		onAllLeads(env.DB, viewer).catch(() => false)
	]);
	const allTeams = teamRows.map(({ id, name, kind }) => ({ id, name, kind }));
	const myTeams = teamRows.filter((t) => t.is_mine === 1).map(({ id, name, kind }) => ({ id, name, kind }));
	const hasPasskey = !!(await first<{ n: number }>(env.DB, "SELECT 1 AS n FROM member_passkeys WHERE member_id = ? AND revoked_at = '' LIMIT 1", viewer.id).catch(() => null));
	return {
		viewer,
		collab: !!env.COLLAB_ORIGIN,
		unread,
		openWork: openRow?.n ?? 0,
		myTeams,
		allLeads,
		allTeams,
		kbLabel: kbConfig.terminology.hubLabel,
		hasPasskey
	};
};
