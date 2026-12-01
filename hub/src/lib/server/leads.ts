// The people on the all-lead meetings, as one group: everyone marked Lead on an active team, and the
// active execs. Nobody is added to it by hand; the `all_lead_attendees` view reads the lead marks.
import { all, first } from './db.ts';
import type { Role, Viewer } from '../types.ts';

/** The Knowledge base page that is the group's document. */
export const ALL_LEADS_SLUG = 'all-leads';
export const ALL_LEADS_PATH = '/teams/leads';

export const onAllLeads = async (db: D1Database, v: Pick<Viewer, 'id' | 'role'>) =>
	v.role === 'exec' || !!(await first(db, 'SELECT 1 FROM all_lead_attendees WHERE member_id = ?', v.id));

export type AllLeadsMember = { id: number; name: string; role: Role; available_hours: number | null; leads: string };

/** Execs first, then leads by name. `leads` names the teams a person leads. */
export const allLeadsRoster = (db: D1Database) =>
	all<AllLeadsMember>(
		db,
		`SELECT m.id, m.name, m.role, m.available_hours,
			COALESCE((SELECT group_concat(name, ', ') FROM (
				SELECT t.name FROM team_members tm JOIN teams t ON t.id = tm.team_id
				WHERE tm.member_id = m.id AND tm.is_lead = 1 AND t.archived = 0 AND m.role != 'exec'
				ORDER BY t.name COLLATE NOCASE)), '') AS leads
		 FROM members m
		 WHERE m.id IN (SELECT member_id FROM all_lead_attendees)
		 ORDER BY m.role = 'exec' DESC, m.name COLLATE NOCASE`
	);
