/**
 * Extract the earliest date (YYYY-MM-DD) from an email thread, inspecting both
 * message `created_at` timestamps and quoted/forwarded `Date:` / `Sent:` / `On ... wrote:`
 * headers inside message text so forwarded chains reflect when outreach actually began.
 */

const MONTHS: Record<string, number> = {
	jan: 1,
	january: 1,
	feb: 2,
	february: 2,
	mar: 3,
	march: 3,
	apr: 4,
	april: 4,
	may: 5,
	jun: 6,
	june: 6,
	jul: 7,
	july: 7,
	aug: 8,
	august: 8,
	sep: 9,
	sept: 9,
	september: 9,
	oct: 10,
	october: 10,
	nov: 11,
	november: 11,
	dec: 12,
	december: 12
};

const MIN_YEAR = 2020;

function toIsoDate(year: number, month: number, day: number): string | null {
	if (year < MIN_YEAR || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
	const d = new Date(Date.UTC(year, month - 1, day));
	if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
	return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Parse a date substring from an email header or quote line into `YYYY-MM-DD`. */
export function parseHeaderDate(raw: string): string | null {
	const cleaned = raw
		.replace(/[\u00a0\u202f]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	if (!cleaned) return null;

	// ISO: 2026-10-07
	let m = cleaned.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
	if (m) return toIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));

	// Month Day, Year: "October 7, 2026", "Sep 15, 2026", "Apr 21 2026"
	m = cleaned.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/);
	if (m) {
		const month = MONTHS[m[1].toLowerCase()];
		if (month) return toIsoDate(Number(m[3]), month, Number(m[2]));
	}

	// Day Month Year: "25 October 2026", "7 Oct 2026"
	m = cleaned.match(/\b(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(20\d{2})\b/);
	if (m) {
		const month = MONTHS[m[2].toLowerCase()];
		if (month) return toIsoDate(Number(m[3]), month, Number(m[1]));
	}

	// US slash date: "10/7/2026" or "10/07/26"
	m = cleaned.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/);
	if (m) {
		let y = Number(m[3]);
		if (y < 100) y += 2000;
		return toIsoDate(y, Number(m[1]), Number(m[2]));
	}

	return null;
}

/** Extract all plausible header/quote dates (`YYYY-MM-DD`) from a message's plain text body. */
export function extractBodyDates(text: string, maxDate?: string): string[] {
	if (!text) return [];
	const dates: string[] = [];
	// 1. Header lines: "Date: ...", "Sent: ..." (with optional quote prefix "> ")
	const headerRe = /^[>\s]*(?:Date|Sent)\s*:\s*(.+)$/gim;
	for (const match of text.matchAll(headerRe)) {
		const d = parseHeaderDate(match[1]);
		if (d && (!maxDate || d <= maxDate)) dates.push(d);
	}
	// 2. Quote attribution lines: "On Tue, Sep 15, 2026 at 2:14 PM ... wrote:"
	const quoteRe = /^[>\s]*On\s+([^\n]{6,90}?)\bwrote\s*:/gim;
	for (const match of text.matchAll(quoteRe)) {
		const d = parseHeaderDate(match[1]);
		if (d && (!maxDate || d <= maxDate)) dates.push(d);
	}
	return dates;
}

/**
 * Given all messages in a thread (and an optional fallback ISO timestamp),
 * return the earliest `YYYY-MM-DD` date found across `created_at` and forwarded/quoted headers.
 */
export function earliestThreadDate(
	messages: { created_at: string; text?: string | null }[],
	fallback = ''
): string {
	let maxDate = '';
	const candidates: string[] = [];

	const addIso = (iso: string) => {
		const d = iso.slice(0, 10);
		if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
			candidates.push(d);
			if (!maxDate || d > maxDate) maxDate = d;
		}
	};

	if (fallback) addIso(fallback);
	for (const msg of messages) {
		if (msg.created_at) addIso(msg.created_at);
	}
	for (const msg of messages) {
		if (msg.text) {
			for (const d of extractBodyDates(msg.text, maxDate || undefined)) {
				candidates.push(d);
			}
		}
	}

	if (!candidates.length) return '';
	candidates.sort();
	return candidates[0];
}
