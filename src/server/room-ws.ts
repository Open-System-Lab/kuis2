/**
 * kuis2 WebSocket fan-out. Runs in the app process (started from
 * instrumentation.ts) on its own loopback port (KUIS2_WS_PORT, default 3006);
 * nginx proxies /ws there. Clients only receive text frames: question,
 * reveal and update notifications. Answers go over POST.
 */
import * as http from "node:http";
import { createHash } from "node:crypto";
import { getRoomByCode, hostOwnsRoom, getGuest, sharedSnapshot } from "./rooms.ts";
import { hostIdFromCookieHeader } from "./host-access.ts";
import type { Socket } from "node:net";

interface Conn { socket: Socket; code: string }
const rooms = new Map<string, Set<Conn>>();
let started = false;

function acceptKey(key: string): string {
	return createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
}

function frame(text: string): Buffer {
	const payload = Buffer.from(text, "utf8");
	const len = payload.length;
	let header: Buffer;
	if (len < 126) {
		header = Buffer.from([0x81, len]);
	} else if (len < 65536) {
		header = Buffer.alloc(4);
		header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2);
	} else {
		header = Buffer.alloc(10);
		header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2);
	}
	return Buffer.concat([header, payload]);
}

function send(conn: Conn, text: string): void {
	if (conn.socket.destroyed) return;
	try { conn.socket.write(frame(text)); } catch { /* closed */ }
}

function drop(conn: Conn): void {
	const set = rooms.get(conn.code);
	if (!set) return;
	set.delete(conn);
	if (set.size === 0) rooms.delete(conn.code);
}

export function broadcast(code: string, event: Record<string, unknown>): void {
	const set = rooms.get(code.toUpperCase());
	if (!set) return;
	const text = JSON.stringify(event);
	for (const conn of set) send(conn, text);
}

export function startRoomWs(): void {
	if (started) return;
	started = true;
	const port = Number(process.env.KUIS2_WS_PORT || 3006);
	const host = process.env.KUIS2_WS_HOST || "127.0.0.1";
	const server = http.createServer((req, res) => {
		if (req.url === "/health") { res.writeHead(200, { "content-type": "text/plain" }); res.end("ok"); return; }
		res.writeHead(426, { "content-type": "text/plain" });
		res.end("Upgrade required");
	});
	server.on("upgrade", (req, socket) => {
		try {
			const url = new URL(req.url ?? "/", "http://localhost");
			if (url.pathname !== "/ws") { socket.write("HTTP/1.1 404 Not Found\r\n\r\n"); socket.destroy(); return; }
			const code = (url.searchParams.get("code") ?? "").toUpperCase();
			const room = getRoomByCode(code);
			if (!code || !room) { socket.write("HTTP/1.1 404 Not Found\r\n\r\n"); socket.destroy(); return; }
			const hostId = hostIdFromCookieHeader(typeof req.headers.cookie === "string" ? req.headers.cookie : null);
			const guestId = url.searchParams.get("guestId") ?? "";
			const allowed = hostId ? hostOwnsRoom(room, hostId) : (!!guestId && getGuest(room.code, guestId) !== null);
			if (!allowed) { socket.write("HTTP/1.1 403 Forbidden\r\n\r\n"); socket.destroy(); return; }
			const key = req.headers["sec-websocket-key"];
			if (typeof key !== "string") { socket.write("HTTP/1.1 400 Bad Request\r\n\r\n"); socket.destroy(); return; }
			socket.write(
				"HTTP/1.1 101 Switching Protocols\r\n" +
				"Upgrade: websocket\r\n" +
				"Connection: Upgrade\r\n" +
				`Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`,
			);
			const conn: Conn = { socket: socket as Socket, code };
			let set = rooms.get(code);
			if (!set) { set = new Set(); rooms.set(code, set); }
			set.add(conn);
			send(conn, JSON.stringify({ t: "hello", code }));
			socket.on("data", (buf: Buffer) => {
				// only care about close (opcode 8) from browsers; ignore the rest
				if (buf.length && (buf[0]! & 0x0f) === 8) { try { socket.end(); } catch { /* */ } drop(conn); }
			});
			socket.on("close", () => drop(conn));
			socket.on("error", () => drop(conn));
		} catch {
			try { socket.destroy(); } catch { /* */ }
		}
	});
	const last = new Map<string, string>();
	const poll = setInterval(() => {
		for (const code of [...rooms.keys()]) {
			try {
				const snap = sharedSnapshot(code);
				if (!snap) continue;
				const text = JSON.stringify(snap);
				const prev = last.get(code);
				if (prev === undefined) { last.set(code, text); continue; }
				if (prev === text) continue;
				last.set(code, text);
				const before = prev ? JSON.parse(prev) as { question?: { id?: number } | null; revealed?: boolean } : {};
				const after = snap as { question?: { id?: number } | null; revealed?: boolean };
				const type = (before.question?.id ?? null) !== (after.question?.id ?? null) ? "question"
					: before.revealed !== after.revealed ? "reveal" : "update";
				broadcast(code, { t: type, code, snapshot: snap });
			} catch (err) {
				console.error("[kuis2-ws] poll error:", err instanceof Error ? err.message : err);
			}
		}
	}, 700);
	server.listen(port, host, () => {
		console.log(`[kuis2-ws] listening on ws://${host}:${port}/ws`);
	});
	if (typeof server.unref === "function") {
		// keep the event loop alive through the interval; unref only the server handle
		// (interval holds it in the app process)
		void server.unref;
	}
	void poll;
}
