/** Parses Antigravity CLI (`agy --output-format json`) stdout, tolerating leading log lines. */
export function parseGeminiCliOutput(stdout: string, stderr = ""): { text: string; error?: string } {
	const combined = `${stdout}\n${stderr}`;
	if (/authentication required|not signed in|sign in/i.test(combined) && !stdout.includes('"status":"SUCCESS"')) {
		return { text: "", error: "agy_not_signed_in" };
	}
	if (/quota|rate[_\s-]?limit|resource_exhausted|429/i.test(stderr) && !stdout.trim()) {
		return { text: "", error: "agy_quota" };
	}

	const trimmed = stdout.trim();
	if (!trimmed) return { text: "" };

	const firstBrace = trimmed.indexOf("{");
	const lastBrace = trimmed.lastIndexOf("}");
	if (firstBrace !== -1 && lastBrace > firstBrace) {
		try {
			const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as {
				status?: string;
				response?: unknown;
				text?: unknown;
				error?: { message?: string } | string;
			};
			if (parsed.error) {
				const msg = typeof parsed.error === "string" ? parsed.error : parsed.error.message ?? "Antigravity CLI error";
				return { text: "", error: msg };
			}
			if (parsed.status && parsed.status !== "SUCCESS" && !parsed.response) {
				return { text: "", error: `Antigravity CLI status: ${parsed.status}` };
			}
			if (typeof parsed.response === "string") return { text: parsed.response.trim() };
			if (typeof parsed.text === "string") return { text: parsed.text.trim() };
		} catch {
			// Fall through to plain text.
		}
	}
	return { text: trimmed };
}
