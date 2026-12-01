import { siteFeed } from './website';
import { valuesFromSections } from './knowledge-values';

export async function liveValues(db: D1Database) {
	return valuesFromSections((await siteFeed(db)).sections);
}
