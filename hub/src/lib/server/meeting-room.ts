/**
 * Cloudflare Durable Object for real-time WebRTC signaling and presence in a meeting video call.
 * One Durable Object instance per meeting (`meeting-${id}`), using the WebSocket Hibernation API
 * so idle rooms cost nothing and active rooms broadcast peer join/leave/SDP/ICE/state in-memory.
 */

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

		if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
			return new Response('Expected WebSocket upgrade', { status: 426 });
		}

		const memberId = Number(request.headers.get('x-member-id') || '0');
		const name = (request.headers.get('x-member-name') || 'Member').slice(0, 100);
		const mic = url.searchParams.get('mic') !== '0';
		const cam = url.searchParams.get('cam') !== '0';

		const peerId = crypto.randomUUID();
		const peer: PeerState = {
			peerId,
			memberId,
			name,
			mic,
			cam,
			screen: false,
			hand: false,
			joinedAt: new Date().toISOString()
		};

		const existing = this.allPeers();
		const pair = new WebSocketPair();
		const [client, server] = Object.values(pair);

		this.ctx.acceptWebSocket(server);
		server.serializeAttachment(peer);

		// Send welcome + current peer list to the newly joined participant.
		this.safeSend(server, { type: 'welcome', peerId, peers: existing });

		// Notify everyone else in the room.
		this.broadcast({ type: 'peer-joined', peer }, server);

		return new Response(null, { status: 101, webSocket: client });
	}

	async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
		const sender = this.peerOf(ws);
		if (!sender) return;
		if (typeof raw !== 'string') return;

		let msg: ClientMessage;
		try {
			msg = JSON.parse(raw) as ClientMessage;
		} catch {
			return;
		}
		if (!msg || typeof msg.type !== 'string') return;

		if (msg.type === 'ping') {
			this.safeSend(ws, { type: 'pong' });
			return;
		}

		if (msg.type === 'state') {
			const next: PeerState = {
				...sender,
				mic: typeof msg.mic === 'boolean' ? msg.mic : sender.mic,
				cam: typeof msg.cam === 'boolean' ? msg.cam : sender.cam,
				screen: typeof msg.screen === 'boolean' ? msg.screen : sender.screen,
				hand: typeof msg.hand === 'boolean' ? msg.hand : sender.hand
			};
			ws.serializeAttachment(next);
			this.broadcast(
				{
					type: 'peer-state',
					peerId: next.peerId,
					mic: next.mic,
					cam: next.cam,
					screen: next.screen,
					hand: next.hand
				},
				ws
			);
			return;
		}

		if (msg.type === 'offer' || msg.type === 'answer' || msg.type === 'ice') {
			if (typeof msg.to !== 'string' || !msg.to) return;
			const target = this.socketForPeer(msg.to);
			if (!target) return;
			if (msg.type === 'ice') {
				this.safeSend(target, { type: 'ice', from: sender.peerId, candidate: msg.candidate });
			} else {
				this.safeSend(target, { type: msg.type, from: sender.peerId, sdp: msg.sdp });
			}
		}
	}

	async webSocketClose(ws: WebSocket): Promise<void> {
		this.handleDisconnect(ws);
	}

	async webSocketError(ws: WebSocket): Promise<void> {
		this.handleDisconnect(ws);
		try {
			ws.close(1011, 'Socket error');
		} catch {
			// Ignore close errors.
		}
	}

	private handleDisconnect(ws: WebSocket) {
		const peer = this.peerOf(ws);
		if (!peer) return;
		this.broadcast({ type: 'peer-left', peerId: peer.peerId }, ws);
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
		const list: PeerState[] = [];
		for (const ws of this.ctx.getWebSockets()) {
			const p = this.peerOf(ws);
			if (p) list.push(p);
		}
		return list;
	}

	private socketForPeer(peerId: string): WebSocket | null {
		for (const ws of this.ctx.getWebSockets()) {
			const p = this.peerOf(ws);
			if (p?.peerId === peerId) return ws;
		}
		return null;
	}

	private broadcast(payload: unknown, exclude?: WebSocket) {
		const text = JSON.stringify(payload);
		for (const ws of this.ctx.getWebSockets()) {
			if (ws === exclude) continue;
			try {
				ws.send(text);
			} catch {
				// Ignore dead sockets; webSocketClose/Error will clean them up.
			}
		}
	}

	private safeSend(ws: WebSocket, payload: unknown) {
		try {
			ws.send(JSON.stringify(payload));
		} catch {
			// Ignore dead socket.
		}
	}
}
