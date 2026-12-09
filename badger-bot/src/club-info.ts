// What the bot knows about the club as it is now: the website's briefing for AI
// assistants, built from the text execs edit in the hub. It's read live, so it
// changes when the club's info does, with no redeploy.

const SOURCE = "https://agenticaiuw.com/llms.txt";
/** Keep a copy this long, so a burst of questions makes one request. */
const FRESH_MS = 10 * 60_000;
const TIMEOUT_MS = 5_000;

let cached: { at: number; text: string } | null = null;

/** The club's current facts, or the last good copy if the website can't be reached. */
export async function clubInfo(): Promise<string> {
	if (cached && Date.now() - cached.at < FRESH_MS) return cached.text;
	try {
		const res = await fetch(SOURCE, { signal: AbortSignal.timeout(TIMEOUT_MS) });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const text = (await res.text()).trim();
		if (!text.startsWith("#")) throw new Error("not the briefing");
		cached = { at: Date.now(), text };
	} catch (error) {
		console.error("club info unreachable", String(error));
		if (cached) return cached.text;
		return `The club's current info couldn't be loaded just now. Point people to https://agenticaiuw.com and say you couldn't check.`;
	}
	return cached.text;
}
