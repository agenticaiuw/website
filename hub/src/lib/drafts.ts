/**
 * Text someone is in the middle of typing, kept for this browser tab. The agenda and the notes are
 * edited on the meeting's page while the rest of it stays in use, and adding an action item (say)
 * reloads the page: the text comes back as it was.
 */
const key = (name: string) => `hub:draft:${name}`;

export function readDraft(name: string): string | null {
	try {
		return sessionStorage.getItem(key(name));
	} catch {
		return null;
	}
}

export function keepDraft(name: string, text: string) {
	try {
		sessionStorage.setItem(key(name), text);
	} catch {
		// Storage is off or full: the text just isn't kept across a reload.
	}
}

export function dropDraft(name: string) {
	try {
		sessionStorage.removeItem(key(name));
	} catch {
		// Nothing was kept.
	}
}
