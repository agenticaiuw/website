// Live values in Handbook pages. A page writes {{board}} or {{motto}} instead of copying the fact, and
// the hub fills it in from the one place that fact is kept, so the two can't drift apart.

export type Live = Record<string, string>;

/** The values a Handbook page can show, listed under its editor. The website's own placeholders work too. */
export const LIVE_TOKENS: [string, string][] = [
	['{{club}}', 'Club name'],
	['{{vision}}', 'Club vision'],
	['{{join_steps}}', 'How to join'],
	['{{motto}}', 'Motto'],
	['{{sub_motto}}', 'Second motto line'],
	['{{email}}', 'Contact email'],
	['{{board}}', 'Every board member, title and team, as a list'],
	['{{board_sentence}}', 'Every board member, title and team'],
	['{{teams}}', 'Every project team, its head and what it does, as a list'],
	['{{teams_sentence}}', 'Every team and its head'],
	['{{hive_goal}}', 'Hive’s goal'],
	['{{hive_summary}}', 'Hive in a sentence or two'],
	['{{hive_semester}}', 'This semester’s plan for Hive, as a list'],
	['{{stat:discord}}', 'A community number, by its key']
];

const TOKEN = /\{\{\s*([a-z_]+)(?::([^}]+))?\s*\}\}/gi;

/** Fills each {{token}} it knows. One it doesn't know is left as written, so a typo shows. */
export const fillLive = (text: string, live: Live) =>
	text.replace(TOKEN, (m, name: string, arg?: string) => live[arg === undefined ? name.toLowerCase() : `${name.toLowerCase()}:${arg.trim().toLowerCase()}`] ?? (name.toLowerCase() === 'team_overview' && /^\d+$/.test(arg?.trim() ?? '') ? '' : m));

/** Whether the text has any placeholder at all, so pages without one skip looking the values up. */
export const hasLive = (text: string | null | undefined) => !!text && /\{\{\s*[a-z_]+/i.test(text);
