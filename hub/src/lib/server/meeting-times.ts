// When each team meets next, for the website's team cards and the phone app.
import { formatDate, formatTimeRange } from '../dates.ts';
import { all } from './db.ts';
import { clubNow, notOver } from './meeting-content.ts';

type Row = { team_id: number; date: string; time: string; end_time: string; location: string };

/** "Sun, Dec 6, 12:00–4:00 PM · Room": the one meeting itself, so a Sunday at an unusual time never reads as every Sunday. */
export const meetingLine = (m: Omit<Row, 'team_id'>, today: string) => [`${formatDate(m.date, today)}, ${formatTimeRange(m.time, m.end_time)}`, m.location].filter(Boolean).join(' · ');

/**
 * Each team's next repeating meeting that isn't over yet. Only repeating ones: a one-off on a
 * team's calendar can be a private call. A joint meeting counts for each of its teams. A team
 * with nothing coming gets no line.
 */
export async function nextTeamMeetings(db: D1Database, timeZone: string, now = new Date()): Promise<Map<number, string>> {
	const { date, time } = clubNow(timeZone, now);
	const rows = await all<Row>(
		db,
		`SELECT COALESCE(mt.team_id, m.team_id) AS team_id, m.date, m.time, m.end_time, m.location
		 FROM meetings m LEFT JOIN meeting_teams mt ON mt.meeting_id = m.id
		 WHERE m.kind = 'meeting' AND m.series_id IS NOT NULL AND m.time != '' AND ${notOver('m', '?1', '?2')}
		 ORDER BY m.date, m.time`,
		date,
		time
	);
	const out = new Map<number, string>();
	for (const r of rows) if (r.team_id && !out.has(r.team_id)) out.set(r.team_id, meetingLine(r, date));
	return out;
}
