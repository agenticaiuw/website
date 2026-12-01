// The knowledge base layout document, shared by the server (kb-structure.ts) and the inline
// layout editors. Layers: Section → Page → Block → Field. Each layer's name is itself editable
// (`terminology`), so a club can call Sections "Areas" or Pages "Articles".

export type Audience = 'members' | 'execs';

export type KbTerminology = {
	hubLabel: string;
	sectionLabel: string;
	pageLabel: string;
	blockLabel: string;
	fieldLabel: string;
};

export type KbFieldNode = {
	k: string;
	label: string;
	hint?: string;
	fields?: KbFieldNode[];
};

export type KbBlockNode = {
	key: string;
	title: string;
	where: string;
	fields: KbFieldNode[];
};

export type KbPageNode = {
	id?: number;
	slug: string;
	title: string;
	audience: Audience;
	teamId?: number | null;
	removed?: boolean;
	blocks: KbBlockNode[];
};

export type KbSectionNode = {
	name: string;
	description?: string;
	pages: KbPageNode[];
};

export type KbStructureDocument = {
	terminology: KbTerminology;
	sections: KbSectionNode[];
};

/** Moves `list[i]` by `by` places (−1 up, +1 down), in place. */
export function move<T>(list: T[], i: number, by: number) {
	const j = i + by;
	if (j < 0 || j >= list.length) return;
	[list[i], list[j]] = [list[j], list[i]];
}

/** Parses a layout the server sent back after a failed save, or null. */
export function parseDoc(raw: string | null | undefined): KbStructureDocument | null {
	if (!raw) return null;
	try {
		const d = JSON.parse(raw);
		return d && typeof d === 'object' && Array.isArray(d.sections) ? (d as KbStructureDocument) : null;
	} catch {
		return null;
	}
}

/** URL-safe version of a title, matching the server's slugify. */
export const slugPreview = (s: string) =>
	s
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 60) || 'page';
