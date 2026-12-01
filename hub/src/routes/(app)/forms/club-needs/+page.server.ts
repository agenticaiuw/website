import { error, fail, redirect } from '@sveltejs/kit';
import { surveyPath, type Answers } from '$lib/club-needs';
import { canRunBusiness } from '$lib/perm';
import { all, nowIso } from '$lib/server/db';
import { id } from '$lib/server/form';
import { extractProfileSync, loadClubNeedsForm, parseSurveyQuestions, readSurveyResponse, saveClubNeedsForm } from '$lib/server/club-needs';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, locals: { env, viewer } }) => {
	const selected = url.searchParams.has('response');
	const member = selected ? id(url.searchParams.get('response')) : viewer.id;
	if (!member) error(404, 'Response not found');
	const [formConfig, response, responses, tasks] = await Promise.all([
		loadClubNeedsForm(env.DB),
		readSurveyResponse(env.DB, viewer, member),
		canRunBusiness(viewer)
			? all<{ member_id: number; name: string }>(
					env.DB,
					'SELECT r.member_id,m.name FROM club_needs_responses r JOIN members m ON m.id=r.member_id ORDER BY r.updated_at DESC'
				)
			: [],
		all<{ id: number; title: string; status: string; assignee_name: string; club_needs_form: number }>(
			env.DB,
			`SELECT t.id,t.title,t.status,t.club_needs_form,a.name AS assignee_name FROM tasks t
			JOIN members a ON a.id=t.assignee_id WHERE (t.club_needs_form=1 AND t.assignee_id=?1) OR t.club_needs_response=?1 ORDER BY t.id DESC`,
			member
		)
	]);
	if (selected && !response) error(404, 'Response not found');
	return {
		title: formConfig.title,
		active: 'handbook' as const,
		formConfig,
		member,
		selected,
		response,
		responses,
		tasks
	};
};

export const actions: Actions = {
	submit: async ({ request, locals: { env, viewer } }) => {
		const [form, formConfig] = await Promise.all([request.formData(), loadClubNeedsForm(env.DB)]);
		const answers: Answers = {};
		for (const q of formConfig.questions) {
			const value = form.get(q.id);
			answers[q.id] = typeof value === 'string' ? value.trim() : '';
		}
		for (const q of formConfig.questions) {
			const v = answers[q.id] ?? '';
			const required = q.required !== false;
			if ((required && !v) || v.length > 2000) {
				return fail(400, {
					kind: 'submit' as const,
					answers,
					problem: q.id,
					message: required ? 'Answer this question in 2,000 characters or fewer.' : 'Keep your answer to 2,000 characters or fewer.'
				});
			}
		}
		const db = env.DB,
			now = nowIso();
		const sync = extractProfileSync(formConfig.questions, answers);
		const stmts: D1PreparedStatement[] = [
			db
				.prepare(
					`INSERT INTO club_needs_responses(member_id,answers,updated_at) VALUES(?,?,?)
					 ON CONFLICT(member_id) DO UPDATE SET answers=excluded.answers,updated_at=excluded.updated_at`
				)
				.bind(viewer.id, JSON.stringify(answers), now),
			db
				.prepare(
					`INSERT INTO task_activity(task_id,member_id,kind,body)
					 SELECT id,assignee_id,'done',? FROM tasks
					 WHERE club_needs_form=1 AND assignee_id=? AND status='open'`
				)
				.bind(`Submitted the ${formConfig.title}`, viewer.id),
			db
				.prepare(
					`UPDATE tasks SET status='done',board_in_progress=0,updated_at=?,completed_at=?
					 WHERE club_needs_form=1 AND assignee_id=? AND status='open'`
				)
				.bind(now, now, viewer.id)
		];
		if (sync.github !== null) {
			stmts.push(db.prepare('UPDATE members SET github = ? WHERE id = ?').bind(sync.github, viewer.id));
		}
		if (sync.availableHours !== null) {
			stmts.push(db.prepare('UPDATE members SET available_hours = ? WHERE id = ?').bind(sync.availableHours, viewer.id));
		}
		await db.batch(stmts);
		redirect(303, surveyPath + '?submitted=1');
	},
	saveForm: async ({ request, locals: { env, viewer } }) => {
		if (!canRunBusiness(viewer)) error(403, 'Forbidden');
		const form = await request.formData();
		const title = String(form.get('title') ?? '').trim().slice(0, 120);
		const description = String(form.get('description') ?? '').trim().slice(0, 500);
		let rawQuestions: unknown = [];
		try {
			rawQuestions = JSON.parse(String(form.get('questions') ?? '[]'));
		} catch {
			rawQuestions = [];
		}
		const questions = parseSurveyQuestions(rawQuestions);
		if (!title) {
			return fail(400, {
				kind: 'configure' as const,
				draft: { title, description, questions: Array.isArray(rawQuestions) ? rawQuestions : [] },
				error: 'Give the form a title.'
			});
		}
		if (!questions.length) {
			return fail(400, {
				kind: 'configure' as const,
				draft: { title, description, questions: Array.isArray(rawQuestions) ? rawQuestions : [] },
				error: 'Add at least one question.'
			});
		}
		await saveClubNeedsForm(env.DB, { title, description, questions }, viewer.id);
		redirect(303, surveyPath + '?saved=1');
	}
};
