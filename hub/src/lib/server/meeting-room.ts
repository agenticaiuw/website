/** Cloudflare Durable Object for real-time WebRTC signaling and presence in a meeting video call. */
export type PeerState = {
	peerId: string;
	memberId: number;
	name: string;
	mic: boolean;
	cam: boolean;
	screen: boolean;
	hand: boolean;
	joinedAt: string;
};

type ClientMessage =
	| { type: 'ping' }
	| { type: 'state'; mic?: boolean; cam?: boolean; screen?: boolean; hand?: boolean }
	| { type: 'offer'; to: string; sdp: RTCSessionDescriptionInit }
	| { type: 'answer'; to: string; sdp: RTCSessionDescriptionInit }
	| { type: 'ice'; to: string; candidate: RTCIceCandidateInit };

export class MeetingRoom implements DurableObject {
	private ctx: DurableObjectState;
	constructor(ctx: DurableObjectState) {
		this.ctx = ctx;
	}

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname.endsWith('/presence')) {
			const peers = this.allPeers();
			return Response.json({ count: peers.length, peers });
		}
		if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected WebSocket upgrade', { status: 426 });

		const peerId = crypto.randomUUID();
		const peer: PeerState = {
			peerId,
			memberId: Number(request.headers.get('x-member-id') || '0'),
			name: (request.headers.get('x-member-name') || 'Member').slice(0, 100),
			mic: url.searchParams.get('mic') !== '0',
			cam: url.searchParams.get('cam') !== '0',
			screen: false,
			hand: false,
			joinedAt: new Date().toISOString()
		};
		const existing = this.allPeers();
		const [client, server] = Object.values(new WebSocketPair());
		this.ctx.acceptWebSocket(server);
		server.serializeAttachment(peer);
		this.send(server, { type: 'welcome', peerId, peers: existing });
		this.broadcast({ type: 'peer-joined', peer }, server);
		return new Response(null, { status: 101, webSocket: client });
	}

	async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
		const sender = this.peerOf(ws);
		if (!sender || typeof raw !== 'string') return;
		let msg: ClientMessage;
		try {
			msg = JSON.parse(raw) as ClientMessage;
		} catch {
			return;
		}
		if (!msg || typeof msg.type !== 'string') return;
		if (msg.type === 'ping') return this.send(ws, { type: 'pong' });
		if (msg.type === 'state') {
			const next: PeerState = {
				...sender,
				mic: typeof msg.mic === 'boolean' ? msg.mic : sender.mic,
				cam: typeof msg.cam === 'boolean' ? msg.cam : sender.cam,
				screen: typeof msg.screen === 'boolean' ? msg.screen : sender.screen,
				hand: typeof msg.hand === 'boolean' ? msg.hand : sender.hand
			};
			ws.serializeAttachment(next);
			this.broadcast({ type: 'peer-state', peerId: next.peerId, mic: next.mic, cam: next.cam, screen: next.screen, hand: next.hand }, ws);
			return;
		}
		if ((msg.type === 'offer' || msg.type === 'answer' || msg.type === 'ice') && typeof msg.to === 'string' && msg.to) {
			const target = this.ctx.getWebSockets().find((s) => this.peerOf(s)?.peerId === msg.to);
			if (!target) return;
			this.send(target, msg.type === 'ice' ? { type: 'ice', from: sender.peerId, candidate: msg.candidate } : { type: msg.type, from: sender.peerId, sdp: msg.sdp });
		}
	}

	async webSocketClose(ws: WebSocket) {
		this.disconnect(ws);
	}

	async webSocketError(ws: WebSocket) {
		this.disconnect(ws);
		try {
			ws.close(1011, 'Socket error');
		} catch {}
	}

	private disconnect(ws: WebSocket) {
		const peer = this.peerOf(ws);
		if (peer) this.broadcast({ type: 'peer-left', peerId: peer.peerId }, ws);
	}

	private peerOf(ws: WebSocket): PeerState | null {
		try {
			const att = ws.deserializeAttachment() as PeerState | null;
			return att && typeof att.peerId === 'string' ? att : null;
		} catch {
			return null;
		}
	}

	private allPeers(): PeerState[] {
		return this.ctx.getWebSockets().map((ws) => this.peerOf(ws)).filter((p): p is PeerState => !!p);
	}

	private broadcast(payload: unknown, exclude?: WebSocket) {
		const text = JSON.stringify(payload);
		for (const ws of this.ctx.getWebSockets()) {
			if (ws === exclude) continue;
			try { ws.send(text); } catch {}
		}
	}

	private send(ws: WebSocket, payload: unknown) {
		try { ws.send(JSON.stringify(payload)); } catch {}
	}
}
