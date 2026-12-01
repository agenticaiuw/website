// Browser side of passkey signing. See $lib/server/passkeys.ts for how the Hub checks it.

const b64url = (buf: ArrayBuffer | Uint8Array) => {
	const arr = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
	let s = '';
	for (const b of arr) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (s: string) => {
	const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
	return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const hexToBytes = (hex: string) => Uint8Array.from({ length: hex.length / 2 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));

export const passkeysSupported = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;

/** Makes a passkey on this device and registers its public key with the Hub. */
export async function addPasskey(label: string): Promise<{ ok: true; fingerprint: string } | { ok: false; reason: string }> {
	if (!passkeysSupported()) return { ok: false, reason: 'This browser doesn’t support passkeys.' };
	type Opts = { challenge: string; rp: PublicKeyCredentialRpEntity; user: { id: string; name: string; displayName: string }; pubKeyCredParams: PublicKeyCredentialParameters[]; excludeCredentials: { id: string }[]; authenticatorSelection: AuthenticatorSelectionCriteria; timeout: number };
	const opts = (await fetch('/passkeys/options', { method: 'POST' }).then((r) => r.json())) as Opts;
	let cred: PublicKeyCredential | null;
	try {
		cred = (await navigator.credentials.create({
			publicKey: {
				challenge: fromB64url(opts.challenge),
				rp: opts.rp,
				user: { ...opts.user, id: fromB64url(opts.user.id) },
				pubKeyCredParams: opts.pubKeyCredParams,
				excludeCredentials: opts.excludeCredentials.map((c: { id: string }) => ({ type: 'public-key', id: fromB64url(c.id) })),
				authenticatorSelection: opts.authenticatorSelection,
				attestation: 'none',
				timeout: opts.timeout
			}
		})) as PublicKeyCredential | null;
	} catch (e) {
		return { ok: false, reason: e instanceof DOMException && e.name === 'NotAllowedError' ? 'Cancelled.' : e instanceof DOMException && e.name === 'InvalidStateError' ? 'This device already has a passkey for your account.' : 'Your device couldn’t make a passkey.' };
	}
	if (!cred) return { ok: false, reason: 'Cancelled.' };
	const resp = cred.response as AuthenticatorAttestationResponse;
	const spki = resp.getPublicKey?.();
	const alg = resp.getPublicKeyAlgorithm?.();
	if (!spki || alg === undefined) return { ok: false, reason: 'This browser can’t share the passkey’s public key. Update it, or try Safari or Chrome.' };
	const res = await fetch('/passkeys/register', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ id: cred.id, clientDataJSON: b64url(resp.clientDataJSON), publicKey: b64url(spki), alg, label })
	}).then((r) => r.json() as Promise<{ ok: boolean; fingerprint: string; reason?: string }>);
	return res.ok ? { ok: true, fingerprint: res.fingerprint } : { ok: false, reason: res.reason ?? 'Couldn’t save the passkey.' };
}

export type SignRequest = { kind: 'page' | 'team' | 'structure'; pageId?: number; teamId?: number; body?: string; note?: string; base?: string | number; json?: string };

export type SignOutcome =
	| { status: 'signed'; fields: Record<string, string> }
	| { status: 'cancelled' }
	| { status: 'no-key' }
	| { status: 'stale' }
	| { status: 'error'; message: string };

/** Asks the Hub for the exact commit hash this save will make, then has the device sign it. */
export async function signCommit(req: SignRequest): Promise<SignOutcome> {
	const res = await fetch('/commits/prepare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) });
	if (res.status === 409) return { status: 'stale' };
	if (!res.ok) return { status: 'error', message: ((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Couldn’t prepare the signature.' };
	const prep = (await res.json()) as { signedAt: string; commitHash: string; credentials: string[] };
	if (!prep.credentials.length) return { status: 'no-key' };
	let assertion: PublicKeyCredential | null;
	try {
		assertion = (await navigator.credentials.get({
			publicKey: {
				challenge: hexToBytes(prep.commitHash),
				rpId: location.hostname,
				allowCredentials: prep.credentials.map((id) => ({ type: 'public-key', id: fromB64url(id) })),
				userVerification: 'required',
				timeout: 120_000
			}
		})) as PublicKeyCredential | null;
	} catch (e) {
		if (e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return { status: 'cancelled' };
		return { status: 'error', message: 'Your device couldn’t sign this change.' };
	}
	if (!assertion) return { status: 'cancelled' };
	const r = assertion.response as AuthenticatorAssertionResponse;
	return {
		status: 'signed',
		fields: { sig_cred: assertion.id, sig_auth: b64url(r.authenticatorData), sig_client: b64url(r.clientDataJSON), sig_sig: b64url(r.signature), sig_at: prep.signedAt }
	};
}

export type SignedCommitParams = { kind: SignRequest['kind']; pageId?: number; teamId?: number; hasPasskey: boolean };

/**
 * Svelte action for a save form. With a passkey, submitting first asks the device to sign the
 * change (Face ID / Touch ID / PIN), adds the signature as hidden fields, then submits as usual.
 * Without one, the form submits as before and the change is Hub-verified only.
 */
export function signedCommit(form: HTMLFormElement, params: SignedCommitParams) {
	let p = params;
	let signing = false;
	const onSubmit = async (e: SubmitEvent) => {
		if (form.dataset.signed === '1' || !p.hasPasskey || !passkeysSupported()) return;
		e.preventDefault();
		if (signing) return;
		signing = true;
		const button = (e.submitter as HTMLButtonElement | null) ?? form.querySelector<HTMLButtonElement>('button:not([type="button"])');
		const label = button?.textContent ?? '';
		if (button) {
			button.disabled = true;
			button.textContent = 'Confirm with your passkey…';
		}
		const fd = new FormData(form);
		const val = (k: string) => (typeof fd.get(k) === 'string' ? (fd.get(k) as string) : undefined);
		const out = await signCommit({ kind: p.kind, pageId: p.pageId, teamId: p.teamId, body: val('body'), note: val('note'), base: val('base'), json: val('json') }).catch(
			(): SignOutcome => ({ status: 'error', message: 'Network error while signing.' })
		);
		const restore = () => {
			signing = false;
			if (button) {
				button.disabled = false;
				button.textContent = label;
			}
		};
		if (out.status === 'stale') {
			restore();
			alert('Someone else saved a change while you were editing. Copy your text, reload, and try again.');
			return;
		}
		if (out.status === 'signed') {
			for (const [name, value] of Object.entries(out.fields)) {
				const input = document.createElement('input');
				input.type = 'hidden';
				input.name = name;
				input.value = value;
				form.appendChild(input);
			}
		} else if (out.status !== 'no-key') {
			const why = out.status === 'cancelled' ? 'You cancelled the passkey prompt.' : out.message;
			if (!confirm(`${why}\n\nSave anyway without your personal signature? It will show as “Hub-verified” instead of “Signed by you”.`)) {
				restore();
				return;
			}
		}
		form.dataset.signed = '1';
		restore();
		if (button) button.disabled = true;
		form.submit();
	};
	form.addEventListener('submit', onSubmit);
	return {
		update(next: SignedCommitParams) {
			p = next;
		},
		destroy() {
			form.removeEventListener('submit', onSubmit);
		}
	};
}
