import { isExec } from './perm.ts';
import type { Member, Viewer } from './types.ts';

export type DecisionScope = 'club' | 'all_leads' | 'exec' | 'team';
export type DecisionStatus = 'proposed' | 'active' | 'rejected' | 'superseded' | 'retired';
export type DecisionVoteChoice = 'agree' | 'tweak' | 'disagree';

export type DecisionVoteRow = {
	id: number;
	decision_id: number;
	member_id: number;
	member_name: string;
	vote: DecisionVoteChoice;
	reason: string;
	voted_at: string;
};

export type DecisionRow = {
	id: number;
	title: string;
	rule: string;
	rationale: string;
	scope: DecisionScope;
	team_id: number | null;
	team_name: string | null;
	team_kind: string | null;
	status: DecisionStatus;
	owner_id: number | null;
	owner_name: string | null;
	decided_on: string;
	review_on: string;
	source_meeting_id: number | null;
	source_meeting_title: string | null;
	source_meeting_date: string | null;
	source_round_id: number | null;
	vote_summary: string;
	decided_how: string;
	replaces_id: number | null;
	replaces_title: string | null;
	superseded_by: number | null;
	superseded_by_title: string | null;
	kb_slug: string;
	created_by: number | null;
	created_by_name: string | null;
	updated_by: number | null;
	created_at: string;
	updated_at: string;
	agree_count?: number;
	tweak_count?: number;
	disagree_count?: number;
};

export type DecisionVoteStats = {
	agree: number;
	tweak: number;
	disagree: number;
	total: number;
	hasMajority: boolean;
	summary: string;
};

export const isPresident = (v: Pick<Member, 'is_owner' | 'title'>) =>
	!!v.is_owner || (/\bpresident\b/i.test(v.title ?? '') && !/\bvice\s+president\b/i.test(v.title ?? ''));

export const normalizeScope = (raw: unknown): DecisionScope => {
	const s = String(raw ?? '').trim().toLowerCase();
	return s === 'all_leads' || s === 'exec' || s === 'team' ? s : 'club';
};

export const normalizeStatus = (raw: unknown): DecisionStatus => {
	const s = String(raw ?? '').trim().toLowerCase();
	return s === 'proposed' || s === 'rejected' || s === 'superseded' || s === 'retired' ? s : 'active';
};

export function normalizeDecisionVote(raw: unknown): DecisionVoteChoice | '' {
	const s = String(raw ?? '').trim().toLowerCase();
	if (s === 'agree' || s === 'support' || s === 'approve' || s === 'up') return 'agree';
	if (s === 'tweak' || s === 'refine' || s === 'amend' || s === 'nuance' || s === 'sideways') return 'tweak';
	if (s === 'disagree' || s === 'oppose' || s === 'object' || s === 'concern' || s === 'down') return 'disagree';
	return '';
}

export const voteLabel = (c: DecisionVoteChoice) => (c === 'agree' ? 'Support' : c === 'tweak' ? 'Refine' : 'Oppose');

export function formatVoteSummary(summary: string): string {
	if (!summary) return '';
	const legacy = /👍\s*(\d+)\s*·\s*✋\s*(\d+)\s*·\s*👎\s*(\d+)/.exec(summary);
	return legacy ? `${legacy[1]} Support · ${legacy[2]} Refine · ${legacy[3]} Oppose` : summary.replace(/[👍✋👎]\s*/g, '');
}

export function computeVoteStats(votes: Pick<DecisionVoteRow, 'vote'>[]): DecisionVoteStats {
	let agree = 0, tweak = 0, disagree = 0;
	for (const v of votes) {
		if (v.vote === 'agree') agree++;
		else if (v.vote === 'tweak') tweak++;
		else if (v.vote === 'disagree') disagree++;
	}
	const total = agree + tweak + disagree;
	return {
		agree,
		tweak,
		disagree,
		total,
		hasMajority: total > 0 && agree > total / 2,
		summary: total > 0 ? `${agree} Support · ${tweak} Refine · ${disagree} Oppose` : ''
	};
}

export const scopeLabel = (d: Pick<DecisionRow, 'scope' | 'team_name'>) =>
	d.scope === 'club' ? 'Club-wide' : d.scope === 'all_leads' ? 'All Leads' : d.scope === 'exec' ? 'Exec Board' : d.team_name || 'Team';

export const statusLabel = (s: DecisionStatus) =>
	s === 'active' ? 'Active' : s === 'proposed' ? 'Proposed' : s === 'rejected' ? 'Rejected' : s === 'superseded' ? 'Superseded' : 'Retired';

export const decidedHowLabel = (how: string) =>
	({
		majority_vote: 'Majority vote',
		president_decision: 'President',
		president_override: 'Overturned by President',
		president_veto: 'Vetoed by President',
		majority_reject: 'Rejected by vote',
		president_reject: 'Rejected by President'
	})[how] ?? '';

export const isReviewDue = (d: Pick<DecisionRow, 'status' | 'review_on'>, today: string) =>
	d.status === 'active' && !!d.review_on && d.review_on <= today;

export const isPastDecision = (s: DecisionStatus) => s === 'rejected' || s === 'superseded' || s === 'retired';

export function canSeeDecision(v: Viewer, d: Pick<DecisionRow, 'scope' | 'team_id' | 'team_kind'>): boolean {
	if (isExec(v)) return true;
	if (d.scope === 'exec' || (d.scope === 'team' && d.team_kind === 'exec')) return false;
	return d.scope !== 'all_leads' || v.leadOf.size > 0;
}

export function canVoteOnDecision(v: Viewer, d: Pick<DecisionRow, 'scope' | 'team_id' | 'team_kind'>): boolean {
	if (!canSeeDecision(v, d)) return false;
	if (isExec(v)) return true;
	if (d.scope === 'all_leads' || d.scope === 'club') return v.leadOf.size > 0;
	return d.scope === 'team' && d.team_id !== null && (v.leadOf.has(d.team_id) || v.teamIds.has(d.team_id));
}

export const canManageDecision = (v: Viewer, d: Pick<DecisionRow, 'scope' | 'team_id'>) =>
	isExec(v) || (d.scope === 'team' && d.team_id !== null && v.leadOf.has(d.team_id));

export const canCreateAnyDecision = (v: Viewer) => isExec(v) || v.leadOf.size > 0;
