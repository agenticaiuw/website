import { error } from '@sveltejs/kit';
import {
	DEFAULT_CLUB_NEEDS_DESCRIPTION,
	DEFAULT_CLUB_NEEDS_TITLE,
	defaultQuestions,
	type Answers,
	type ClubNeedsForm,
	type SurveyQuestion
} from '../club-needs.ts';
import { canRunBusiness } from '../perm.ts';
import type { Viewer } from '../types.ts';
import { first, nowIso, run } from './db.ts';

const MAX_QUESTIONS = 30;
const VALID_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;

function newQuestionId(used: Set<string>): string {
	for (;;) {
		const candidate = `q${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
		if (!used.has(candidate)) {
			used.add(candidate);
			return candidate;
		}
	}
}

/** Validates and normalizes a list of survey questions, preserving existing IDs and assigning fresh IDs to new ones. */
export function parseSurveyQuestions(raw: unknown): SurveyQuestion[] {
	if (!Array.isArray(raw)) return [];
	const used = new Set<string>();
	const out: SurveyQuestion[] = [];
	for (const item of raw) {
		if (!item || typeof item !== 'object') continue;
		const obj = item as Record<string, unknown>;
		const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 300) : '';
		if (!label) continue;
		const rawId = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : '';
		const id = VALID_ID.test(rawId) && !used.has(rawId) ? rawId : newQuestionId(used);
		used.add(id);
		out.push({
			id,
			label,
			long: Boolean(obj.long),
			required: obj.required === undefined ? true : Boolean(obj.required)
		});
		if (out.length >= MAX_QUESTIONS) break;
	}
	return out;
}

export async function loadClubNeedsForm(db: D1Database): Promise<ClubNeedsForm> {
	const row = await first<{ title: string; description: string; questions: string }>(
		db,
		'SELECT title, description, questions FROM club_needs_form WHERE id = 1'
	).catch(() => null);
	if (!row) {
		return {
			title: DEFAULT_CLUB_NEEDS_TITLE,
			description: DEFAULT_CLUB_NEEDS_DESCRIPTION,
			questions: defaultQuestions.map((q) => ({ ...q }))
		};
	}
	let parsed: SurveyQuestion[] = [];
	try {
		parsed = parseSurveyQuestions(JSON.parse(row.questions));
	} catch {
		parsed = [];
	}
	return {
		title: row.title.trim() || DEFAULT_CLUB_NEEDS_TITLE,
		description: row.description.trim(),
		questions: parsed.length ? parsed : defaultQuestions.map((q) => ({ ...q }))
	};
}

export async function saveClubNeedsForm(db: D1Database, form: ClubNeedsForm, editedBy: number) {
	await run(
		db,
		`INSERT INTO club_needs_form (id, title, description, questions, updated_by, updated_at)
		 VALUES (1, ?, ?, ?, ?, ?)
		 ON CONFLICT (id) DO UPDATE SET
		   title = excluded.title,
		   description = excluded.description,
		   questions = excluded.questions,
		   updated_by = excluded.updated_by,
		   updated_at = excluded.updated_at`,
		form.title,
		form.description,
		JSON.stringify(form.questions),
		editedBy,
		nowIso()
	);
}

export async function readSurveyResponse(db: D1Database, viewer: Viewer, member: number) {
	if (member !== viewer.id && !canRunBusiness(viewer)) error(404, 'Response not found');
	const row = await first<{ name: string; answers: string; updated_at: string }>(
		db,
		'SELECT m.name,r.answers,r.updated_at FROM club_needs_responses r JOIN members m ON m.id=r.member_id WHERE r.member_id=?',
		member
	);
	return row && { name: row.name, updated: row.updated_at, answers: JSON.parse(row.answers) as Answers };
}

const SKIP_GITHUB = new Set(['n/a', 'na', 'none', 'no', 'idk', '-', 'null', 'tbd']);

/** Extracts a clean GitHub username from a form answer (handle, @handle, or github.com URL). */
export function parseGithubHandle(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed || SKIP_GITHUB.has(trimmed.toLowerCase())) return null;
	const cleaned = trimmed
		.replace(/^@/, '')
		.replace(/^https?:\/\/(www\.)?github\.com\//i, '')
		.replace(/[/?#\s].*$/, '')
		.trim();
	if (!cleaned || SKIP_GITHUB.has(cleaned.toLowerCase())) return null;
	return /^[A-Za-z0-9-]{1,39}$/.test(cleaned) ? cleaned : null;
}

/** Extracts weekly hours from a form answer (e.g. "6", "5-10", "5-7 hours per week", "3-5 ish?"). */
export function parseWeeklyHours(raw: string): number | null {
	const text = raw.trim();
	if (!text) return null;
	const range = text.match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|\bto\b)\s*(\d+(?:\.\d+)?)/i);
	let value: number;
	if (range) {
		const a = Number(range[1]);
		const b = Number(range[2]);
		if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
		value = (a + b) / 2;
	} else {
		const single = text.match(/(\d+(?:\.\d+)?)/);
		if (!single) return null;
		value = Number(single[1]);
	}
	if (!Number.isFinite(value) || value < 0 || value > 168) return null;
	return Math.round(value * 2) / 2;
}

/** Pulls GitHub handle and weekly availability hours out of a Club Needs form submission. */
export function extractProfileSync(
	questions: SurveyQuestion[],
	answers: Answers
): { github: string | null; availableHours: number | null } {
	const githubQ = questions.find((q) => q.id === 'github' || /\bgithub\b/i.test(q.label));
	const hoursQ = questions.find((q) => q.id === 'hours' || /\bhours?\b/i.test(q.label));
	return {
		github: githubQ ? parseGithubHandle(answers[githubQ.id] ?? '') : null,
		availableHours: hoursQ ? parseWeeklyHours(answers[hoursQ.id] ?? '') : null
	};
}
