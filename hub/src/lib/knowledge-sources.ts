/** Sections are assigned to topics by kb_website_fields. Readers outside the knowledge base
 * expand these same references to values. Editors follow them to the owning section. */
export type Sources = Record<string, { title: string; href: string }>;

const groups: Record<string, string[]> = {
	club: ['club', 'short_name', 'university', 'founded', 'motto', 'sub_motto'],
	vision: ['vision', 'summary', 'vision_source'],
	project: ['hive_goal', 'hive_why', 'hive_summary', 'hive_semester', 'hive_repo'],
	links: ['email', 'social', 'social_channels'],
	teams: ['team_overview', 'teams', 'teams_sentence'],
	board: ['board', 'board_sentence'],
	stats: ['stats_sentence', 'stat'],
	join: ['join_steps', 'join_eligibility'],
	press: ['press_story', 'press_url'],
	partners: ['partnerships']
};
const owner = new Map(Object.entries(groups).flatMap(([section, names]) => names.map(name => [name, section] as const)));
const token = /\{\{\s*([a-z_]+)(?::[^}]+)?\s*\}\}/gi;

export function referencedSources(text: string, sources: Sources) {
	return [...new Set(Array.from(text.matchAll(token), m => sources[owner.get(m[1].toLowerCase()) ?? '']).filter(Boolean))];
}
