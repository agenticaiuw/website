<script lang="ts">
	import { page } from '$app/state';
	import PageHead from '$lib/components/PageHead.svelte';
	import { responseHref, surveyPath, type SurveyQuestion } from '$lib/club-needs';
	import { canAssign, canRunBusiness } from '$lib/perm';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const canEditForm = $derived(canRunBusiness(data.viewer));
	const configuring = $derived(canEditForm && (page.url.searchParams.has('configure') || form?.kind === 'configure'));
	const submitForm = $derived(form?.kind === 'submit' ? form : null);
	const configForm = $derived(form?.kind === 'configure' ? form : null);
	const questions = $derived(data.formConfig.questions);
	const edit = $derived(
		!configuring &&
			data.member === data.viewer.id &&
			(!data.response ||
				(!data.selected && data.tasks.some((t) => t.club_needs_form && t.status === 'open')) ||
				page.url.searchParams.has('edit') ||
				!!submitForm)
	);

	// Extra answers saved against questions that were later removed from the form.
	const archivedAnswers = $derived.by(() => {
		if (!data.response) return [] as [string, string][];
		const known = new Set(questions.map((q) => q.id));
		return Object.entries(data.response.answers).filter(([k, v]) => !known.has(k) && v.trim());
	});

	let share = $state<'ready' | 'copied' | 'manual'>('ready');
	const shareUrl = $derived(page.url.origin + surveyPath);
	async function copyFormLink() {
		try {
			await navigator.clipboard.writeText(shareUrl);
			share = 'copied';
		} catch {
			share = 'manual';
		}
	}

	// Editable draft state when configuring the form.
	let draftTitle = $state('');
	let draftDescription = $state('');
	let draftQuestions = $state<SurveyQuestion[]>([]);
	$effect(() => {
		if (!configuring) return;
		const d = configForm?.draft;
		draftTitle = d?.title ?? data.formConfig.title;
		draftDescription = d?.description ?? data.formConfig.description;
		const src = Array.isArray(d?.questions) && d.questions.length ? (d.questions as SurveyQuestion[]) : data.formConfig.questions;
		draftQuestions = src.map((q) => ({ id: q.id ?? '', label: q.label ?? '', long: !!q.long, required: q.required !== false }));
	});

	function addQuestion() {
		draftQuestions = [...draftQuestions, { id: '', label: '', long: false, required: true }];
	}
	function removeQuestion(index: number) {
		draftQuestions = draftQuestions.filter((_, i) => i !== index);
	}
	function moveQuestion(index: number, delta: number) {
		const next = index + delta;
		if (next < 0 || next >= draftQuestions.length) return;
		const copy = [...draftQuestions];
		[copy[index], copy[next]] = [copy[next], copy[index]];
		draftQuestions = copy;
	}
</script>

<PageHead eyebrow="Forms" title={data.formConfig.title} sub={data.formConfig.description || undefined}>
	{#snippet actions()}
		{#if configuring}
			<a class="btn ghost" href={surveyPath}>Cancel</a>
		{:else}
			{#if canEditForm}<a class="btn" href="{surveyPath}?configure">Edit form</a>{/if}
			<button class="btn js-only" type="button" onclick={copyFormLink}>{share === 'copied' ? 'Link copied' : 'Copy form link'}</button>
			{#if share === 'manual'}<input readonly aria-label="Form link" value={shareUrl} onfocus={(e) => e.currentTarget.select()} />{/if}
			{#if canAssign(data.viewer)}<a class="btn" href="/tasks/new?survey=club-needs">Assign survey</a>{/if}
		{/if}
	{/snippet}
</PageHead>

{#if page.url.searchParams.has('submitted')}<p role="status" class="card">Your response was saved.</p>{/if}
{#if page.url.searchParams.has('saved')}<p role="status" class="card">Form updated.</p>{/if}

{#if configuring}
	<form method="post" action="{surveyPath}?/saveForm" class="card stack">
		<h2>Edit form</h2>
		{#if configForm?.error}<p role="alert" class="form-error">{configForm.error}</p>{/if}
		<label class="field">
			<span class="label">Title</span>
			<input name="title" required maxlength="120" bind:value={draftTitle} />
		</label>
		<label class="field">
			<span class="label">Description</span>
			<textarea name="description" maxlength="500" rows="2" bind:value={draftDescription}></textarea>
		</label>
		<div class="stack">
			<span class="label">Questions</span>
			{#each draftQuestions as q, i}
				<div class="q-edit">
					<div class="q-edit-main">
						<input
							aria-label="Question {i + 1}"
							maxlength="300"
							placeholder="Question text"
							bind:value={q.label}
						/>
						<select aria-label="Answer length for question {i + 1}" value={q.long ? 'long' : 'short'} onchange={(e) => (q.long = e.currentTarget.value === 'long')}>
							<option value="short">Short answer</option>
							<option value="long">Long answer</option>
						</select>
					</div>
					<div class="q-edit-bar">
						<label class="check"><input type="checkbox" bind:checked={q.required} /> Required</label>
						<div class="q-edit-btns">
							<button type="button" class="btn small ghost" disabled={i === 0} onclick={() => moveQuestion(i, -1)} aria-label="Move up">↑</button>
							<button type="button" class="btn small ghost" disabled={i === draftQuestions.length - 1} onclick={() => moveQuestion(i, 1)} aria-label="Move down">↓</button>
							<button type="button" class="btn small danger" disabled={draftQuestions.length <= 1} onclick={() => removeQuestion(i)}>Remove</button>
						</div>
					</div>
				</div>
			{/each}
			<div><button type="button" class="btn ghost small" onclick={addQuestion}>+ Add question</button></div>
		</div>
		<input type="hidden" name="questions" value={JSON.stringify(draftQuestions)} />
		<div class="actions">
			<button class="btn primary">Save form</button>
			<a class="btn ghost" href={surveyPath}>Cancel</a>
		</div>
	</form>
{:else if edit}
	<form method="post" action="{surveyPath}?/submit" class="card stack">
		{#each questions as q (q.id)}
			<label class="field">
				<span class="label">{q.label}{#if q.required === false}<span class="muted"> (optional)</span>{/if}</span>
				<textarea
					name={q.id}
					required={q.required !== false}
					maxlength="2000"
					rows={q.long ? 3 : 1}
					aria-invalid={submitForm?.problem === q.id}
					value={submitForm?.answers[q.id] ?? data.response?.answers[q.id] ?? ''}
				></textarea>
				{#if submitForm?.problem === q.id}<span role="alert">{submitForm.message}</span>{/if}
			</label>
		{/each}
		<div><button class="btn primary">{data.response ? 'Save changes' : 'Submit response'}</button></div>
	</form>
{:else if data.response}
	<section class="card stack">
		<h2>{data.member === data.viewer.id ? 'Your response' : data.response.name + '’s response'}</h2>
		{#each questions as q (q.id)}
			<div>
				<strong>{q.label}</strong>
				<p class="answer">{data.response.answers[q.id]?.trim() || '—'}</p>
			</div>
		{/each}
		{#if archivedAnswers.length}
			<details class="disclose">
				<summary>Earlier questions</summary>
				<div class="stack" style="margin-top: 8px;">
					{#each archivedAnswers as [key, value]}
						<div><strong>{key}</strong><p class="answer">{value}</p></div>
					{/each}
				</div>
			</details>
		{/if}
		<div class="actions">
			{#if data.member === data.viewer.id}<a class="btn" href="{surveyPath}?edit">Edit response</a>{/if}
			{#if canAssign(data.viewer)}<a class="btn" href="/tasks/new?needs_response={data.member}">Assign follow-up task</a>{/if}
			<a href={responseHref(data.member)}>Link to this response</a>
		</div>
	</section>
{/if}

{#if !configuring && data.tasks.length}
	<section class="card stack"><h2>Linked tasks</h2>
		{#each data.tasks as task}<div><a href="/tasks/{task.id}">{task.title}</a> · {task.assignee_name} · {task.status}</div>{/each}
	</section>
{/if}

{#if !configuring && canRunBusiness(data.viewer)}
	<section class="card stack"><h2>Responses ({data.responses.length})</h2>
		{#each data.responses as response}<a href={responseHref(response.member_id)}>{response.name}</a>{:else}<p>No responses submitted in the Hub yet.</p>{/each}
	</section>
{/if}

<style>
	.card { max-width: 48rem; margin-bottom: 1rem; }
	.answer { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0.3rem 0; }
	h2 { margin: 0; }
	.form-error { color: var(--danger); margin: 0; }
	.q-edit { display: grid; gap: 8px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; }
	.q-edit-main { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
	.q-edit-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
	.q-edit-btns { display: flex; gap: 6px; }
	.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
	@media (max-width: 640px) {
		.q-edit-main { grid-template-columns: minmax(0, 1fr); }
	}
</style>
