import { isExec } from './perm.ts';
import type { Member, Viewer } from './types.ts';

export type DecisionScope = 'club' | 'all_leads' | 'exec' | 'team';
export type DecisionStatus = 'proposed' | 'active' | 'superseded' | 'retired';
export type DecisionVoteChoice = 'agree' | 'tweak' | 'disagree';

export const DECISION_SCOPES: readonly DecisionScope[] = ['club', 'all_leads', 'exec', 'team'];
export const DECISION_STATUSES: readonly DecisionStatus[] = ['proposed', 'active', 'superseded', 'retired'];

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

/** President holds ultimate decision authority (site owner or President title, excluding Vice President). */
export function isPresident(v: Pick<Member, 'is_owner' | 'title'>): boolean {
	if (v.is_owner) return true;
	const t = v.title ?? '';
	return /\bpresident\b/i.test(t) && !/\bvice\s+president\b/i.test(t);
}

export function normalizeScope(raw: unknown): DecisionScope {
	const s = String(raw ?? '').trim().toLowerCase();
	if (s === 'all_leads' || s === 'exec' || s === 'team') return s;
	return 'club';
}

export function normalizeStatus(raw: unknown): DecisionStatus {
	const s = String(raw ?? '').trim().toLowerCase();
	if (s === 'proposed' || s === 'superseded' || s === 'retired') return s;
	return 'active';
}

export function normalizeDecisionVote(raw: unknown): DecisionVoteChoice | '' {
	const s = String(raw ?? '').trim().toLowerCase();
	if (s === 'agree' || s === 'support' || s === 'approve' || s === 'up') return 'agree';
	if (s === 'tweak' || s === 'refine' || s === 'amend' || s === 'nuance' || s === 'sideways') return 'tweak';
	if (s === 'disagree' || s === 'oppose' || s === 'object' || s === 'concern' || s === 'down') return 'disagree';
	return '';
}

export function voteLabel(choice: DecisionVoteChoice): string {
	if (choice === 'agree') return 'Support';
	if (choice === 'tweak') return 'Refine';
	return 'Oppose';
}

/** Normalizes any legacy emoji vote_summary string into clean text. */
export function formatVoteSummary(summary: string): string {
	if (!summary) return '';
	const legacy = /👍\s*(\d+)\s*·\s*✋\s*(\d+)\s*·\s*👎\s*(\d+)/.exec(summary);
	if (legacy) return `${legacy[1]} Support · ${legacy[2]} Refine · ${legacy[3]} Oppose`;
	return summary.replace(/[👍✋👎]\s*/g, '');
}

export function computeVoteStats(votes: Pick<DecisionVoteRow, 'vote'>[]): DecisionVoteStats {
	let agree = 0;
	let tweak = 0;
	let disagree = 0;
	for (const v of votes) {
		if (v.vote === 'agree') agree++;
		else if (v.vote === 'tweak') tweak++;
		else if (v.vote === 'disagree') disagree++;
	}
	const total = agree + tweak + disagree;
	const hasMajority = total > 0 && agree > total / 2;
	const summary = total > 0 ? `${agree} Support · ${tweak} Refine · ${disagree} Oppose` : '';
	return { agree, tweak, disagree, total, hasMajority, summary };
}

export function scopeLabel(d: Pick<DecisionRow, 'scope' | 'team_name'>): string {
	if (d.scope === 'club') return 'Club-wide';
	if (d.scope === 'all_leads') return 'All Leads';
	if (d.scope === 'exec') return 'Exec Board';
	return d.team_name || 'Team';
}

export function statusLabel(status: DecisionStatus): string {
	if (status === 'active') return 'Active';
	if (status === 'proposed') return 'Proposed';
	if (status === 'superseded') return 'Superseded';
	return 'Retired';
}

export function decidedHowLabel(how: string): string {
	if (how === 'majority_vote') return 'Confirmed by majority vote';
	if (how === 'president_decision') return 'Confirmed by President';
	if (how === 'president_override') return 'Overturned by President';
	if (how === 'president_veto') return 'Vetoed by President';
	return '';
}

export function isReviewDue(d: Pick<DecisionRow, 'status' | 'review_on'>, today: string): boolean {
	return d.status === 'active' && !!d.review_on && d.review_on <= today;
}

/** Visibility mirrors the Hub: Exec decisions are exec-only, All-Leads for leads+execs, Club/project team for active members. */
export function canSeeDecision(v: Viewer, d: Pick<DecisionRow, 'scope' | 'team_id' | 'team_kind'>): boolean {
	if (isExec(v)) return true;
	if (d.scope === 'exec') return false;
	if (d.scope === 'all_leads') return v.leadOf.size > 0;
	if (d.scope === 'team' && d.team_kind === 'exec') return false;
	return true;
}

/** Who can cast an agree/tweak/disagree vote on a decision. */
export function canVoteOnDecision(v: Viewer, d: Pick<DecisionRow, 'scope' | 'team_id' | 'team_kind'>): boolean {
	if (!canSeeDecision(v, d)) return false;
	if (isExec(v)) return true;
	if (d.scope === 'exec') return false;
	if (d.scope === 'all_leads' || d.scope === 'club') return v.leadOf.size > 0;
	if (d.scope === 'team') return d.team_id !== null && (v.leadOf.has(d.team_id) || v.teamIds.has(d.team_id));
	return false;
}

/** Execs can manage any decision; team leads can manage decisions scoped to a team they lead. */
export function canManageDecision(v: Viewer, d: Pick<DecisionRow, 'scope' | 'team_id'>): boolean {
	if (isExec(v)) return true;
	return d.scope === 'team' && d.team_id !== null && v.leadOf.has(d.team_id);
}

/** Execs and leads can create/propose decisions. */
export function canCreateAnyDecision(v: Viewer): boolean {
	return isExec(v) || v.leadOf.size > 0;
}
