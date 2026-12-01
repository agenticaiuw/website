export const surveyPath = '/forms/club-needs';
export const surveyArchiveKey = '70dacb27-c06f-45c5-8afe-1d3eceb260df';

export type SurveyQuestion = {
	id: string;
	label: string;
	long?: boolean;
	required?: boolean;
};

export type ClubNeedsForm = {
	title: string;
	description: string;
	questions: SurveyQuestion[];
};

export const DEFAULT_CLUB_NEEDS_TITLE = 'Club Needs Survey';
export const DEFAULT_CLUB_NEEDS_DESCRIPTION = 'Tell the club what tools and support you need. Execs and the Business team can review your answers.';

export const defaultQuestions: SurveyQuestion[] = [
	{ id: 'hours', label: 'How many hours a week do you plan to spend on software development in the club?', long: false, required: true },
	{ id: 'plan', label: 'What AI plan are you currently on?', long: false, required: true },
	{ id: 'enough', label: 'Is your current plan enough for your development work in the club?', long: false, required: true },
	{ id: 'team', label: 'What team are you on?', long: false, required: true },
	{ id: 'examples', label: 'Give us some examples of how you use your coding subscriptions.', long: true, required: true },
	{ id: 'needs', label: 'What other needs can the club help with?', long: true, required: true }
];

export type Answers = Record<string, string>;
export const responseHref = (member: number) => surveyPath + '?response=' + member;
