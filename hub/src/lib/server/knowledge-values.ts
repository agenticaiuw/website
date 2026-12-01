import type { Live } from '../live';


type Data = Record<string, unknown>;

const str = (x: unknown) => (typeof x === 'string' ? x.trim() : typeof x === 'number' ? String(x) : '');
const rows = (x: unknown) => (Array.isArray(x) ? x.filter((r): r is Data => !!r && typeof r === 'object') : []);
const andList = (xs: string[]) => (xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const bullets = (xs: string[]) => xs.filter(Boolean).map((x) => `- ${x}`).join('\n');

export function valuesFromSections(sections: Record<string, Data>): Live {
	const { club, links, stats, board, project } = sections;
	const members = rows(board.members);
	const teams = rows(sections.teams.items).map((t) => ({
		name: str(t.name),
		line: str(t.line),
		heads: Array.isArray(t.heads) ? t.heads.map(str).filter(Boolean) : []
	}));
	const headed = (t: (typeof teams)[number]) => (t.heads.length ? `${t.name} (headed by ${andList(t.heads)})` : t.name);
	const outlets = rows(links.social).map(item => str(item.name)).filter(Boolean);
	const press = sections.press;
	const pressDate = new Date(str(press?.date) + 'T12:00:00Z');
	const live: Live = {
		social_channels: outlets.length ? 'Follow the club on ' + andList(outlets) + '.' : 'See the club contact information below.',
		hive_repo: str(project.repoHref),
		press_url: str(press?.href),
		press_story: [str(press?.name), Number.isNaN(pressDate.getTime()) ? '' : pressDate.toLocaleDateString('en-US', {year:'numeric', month:'long', day:'numeric', timeZone:'UTC'}), str(press?.headline)].filter(Boolean).join(' · '),
		partnerships: str(sections.partners?.lede),
		join_eligibility: str(sections.join.eligibility),
		vision: str(sections.vision.text),
		join_steps: str(sections.join.lede),
		club: str(club.name),
		short_name: str(club.shortName),
		university: str(club.university),
		founded: str(club.founded),
		motto: str(club.motto),
		sub_motto: str(club.subMotto),
		email: str(links.email),
		board: bullets(members.map((m) => `${str(m.name)}: ${str(m.title)}${str(m.leads) ? `, heads ${str(m.leads)}` : ''}`)),
		board_sentence: andList(members.map((m) => `${str(m.name)} (${str(m.title)}, heads the ${str(m.leads)} team)`)),
		teams: bullets(teams.map((t) => `**${headed(t)}:** ${t.line}`)),
		teams_sentence: andList(teams.map(headed)),
		stats_sentence: andList(rows(stats.items).map((i) => `${i.approx ? 'nearly ' : ''}${str(i.n)} ${str(i.prose)}`)),
		hive_goal: str(project.goal),
		hive_why: str(project.why),
		hive_summary: str(project.summary),
		hive_semester: bullets(Array.isArray(project.semester) ? project.semester.map(str) : [])
	};
	for (const t of rows(sections.teams.items)) {
		const goals = Array.isArray(t.goals) ? bullets(t.goals.map(str)) : '';
		live[`team_overview:${t.team}`] = [str(t.line), goals && `## ${str(sections.teams.goalsLabel) || 'Goals'}\n\n${goals}`].filter(Boolean).join('\n\n');
	}
	for (const s of rows(stats.items)) if (str(s.key)) live[`stat:${str(s.key).toLowerCase()}`] = str(s.n);
	for (const s of rows(links.social)) if (str(s.name)) live[`social:${str(s.name).toLowerCase()}`] = str(s.href);
	return live;
}
