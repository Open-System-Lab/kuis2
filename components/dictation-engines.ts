"use client";

import { deepgramListenUrl, DICTATION_MAX_PCM_BYTES, DICTATION_ENGINES, DICTATION_SAMPLE_RATE, dictationWallText } from "@/src/core";
import type { DictationRunConfig } from "./dictation-preference";

export const DICTATION_KEYLESS = "Dictation needs a Deepgram key";
export const WARM_TOKEN_TTL_MS = 3 * 60_000;
export type WarmMinter<T = string> = { mint: () => Promise<T>; refresh: () => void };

export function createWarmMinter<T = string>(mint: () => Promise<T>, now: () => number = Date.now, ttlMs = WARM_TOKEN_TTL_MS): WarmMinter<T> {
	let warm: { p: Promise<T>; at: number } | null = null;
	const m: WarmMinter<T> = {
		mint: () => {
			if (!warm || now() - warm.at > ttlMs) {
				const p = mint().catch((error: unknown) => {
					if (warm?.p === p) warm = null;
					throw error;
				});
				warm = { p, at: now() };
			}
			return warm.p;
		},
		refresh: () => { warm = null; m.mint().catch(() => {}); },
	};
	return m;
}

export class DictationSetupError extends Error {
	constructor(message: string, readonly row: string) { super(message); }
}

/** Host credit balance does not cover a started dictation minute: the wall. */
export class DictationCreditError extends Error {
	constructor(message = dictationWallText()) { super(message); }
}

/** One minted streaming run: token + the host's credit-bounded recording window. */
export type DictationGrant = { token: string; maxMs: number; balance: number };

async function mintFreshGrant(): Promise<DictationGrant> {
	const res = await fetch("/api/stt/token");
	const data = await res.json() as { token?: string; max_ms?: unknown; balance?: unknown; message?: string; code?: string };
	if (res.status === 402 || data.code === "credit_exhausted") throw new DictationCreditError(typeof data.message === "string" ? data.message : undefined);
	if (!res.ok || !data.token) {
		if (res.status === 503) throw new DictationSetupError(DICTATION_KEYLESS, "DEEPGRAM_API_KEY");
		throw new Error(data.message ?? `Deepgram token route ${res.status}`);
	}
	const maxMs = typeof data.max_ms === "number" && Number.isFinite(data.max_ms) ? data.max_ms : 0;
	const balance = typeof data.balance === "number" && Number.isFinite(data.balance) ? data.balance : 0;
	if (maxMs <= 0) throw new DictationCreditError();
	return { token: data.token, maxMs, balance };
}
const warmTokens = createWarmMinter(mintFreshGrant);
export const warmDeepgram = () => warmTokens.refresh();

/** Non-streaming engines read the same credit allowance before the mic. */
async function fetchAllowanceMs(signal: AbortSignal): Promise<number> {
	const res = await fetch("/api/stt/quota", { signal, cache: "no-store" });
	const body = await res.json() as { allowance_ms?: unknown; message?: string };
	if (res.status === 402 || body.message === dictationWallText()) throw new DictationCreditError();
	const allowance = typeof body.allowance_ms === "number" && Number.isFinite(body.allowance_ms) ? body.allowance_ms : 0;
	if (!res.ok) throw new Error(body.message ?? `Could not check dictation credits (${res.status})`);
	if (allowance <= 0) throw new DictationCreditError();
	return allowance;
}

/** One transport for one immutable recording. Only the recorder delivers text.
 * A transport that ends itself settles the same promise as an explicit Stop. */
export interface DictationSession {
	connect(): void;
	push(frame: Int16Array): void;
	finish(): void;
	cancel(): void;
	result: Promise<string>;
	/** Credits the host was charged for this recording (null until charged). */
	creditsUsed(): number | null;
}
interface SessionEvents { ready(): void; limit(): void }

/** A terminal streaming failure can still carry finalized speech. Unlike
 * cancel, transport failure must deliver these words before rejecting Finish. */
export class DictationTransportError extends Error {
	constructor(readonly transcript: string, cause: unknown) {
		super(cause instanceof Error ? cause.message : "Deepgram connection lost", { cause });
	}
}

function completion() {
	let resolve!: (text: string) => void;
	let reject!: (error: unknown) => void;
	const result = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
	return { result, resolve, reject };
}

function newSessionRef(): string {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
	return `dictation-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Deepgram wire protocol, token cache, reconnect and completion live here.
 * Socket opens only after the mic graph is live; startup speech is queued. */
function deepgramSession(config: DictationRunConfig, token: Promise<DictationGrant>, events: SessionEvents): DictationSession {
	const done = completion();
	const ref = newSessionRef();
	let samples = 0;
	let maxSamples = Infinity;
	let charged: number | null = null;
	let chargeStarted: Promise<void> | null = null;
	// Charge the recorded audio once, after the stream settles (1 started
	// minute = 2 credits server-side; the ref makes a retry idempotent).
	const charge = () => {
		if (chargeStarted) return chargeStarted;
		const ms = samples > 0 ? Math.round((samples / DICTATION_SAMPLE_RATE) * 1000) : 0;
		chargeStarted = ms > 0
			? fetch("/api/stt/usage", {
				method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref, ms }),
			})
				.then((res) => (res.ok ? res.json() : null))
				.then((body: { credits?: unknown } | null) => {
					if (body && typeof body.credits === "number") charged = body.credits;
				})
				.catch(() => {})
			: Promise.resolve();
		return chargeStarted;
	};
	const result = done.result.then(
		async (text) => { await charge(); return text; },
		async (error) => { await charge(); throw error; },
	);
	let socket: WebSocket | null = null;
	let pending: Int16Array[] = [];
	const finals: string[] = [];
	let ended = false;
	let stopping = false;
	let reconnects = 0;
	let safety: ReturnType<typeof setTimeout> | undefined;
	function close() {
		clearTimeout(safety);
		const ws = socket;
		socket = null;
		pending = [];
		try { ws?.close(); } catch {}
	}
	function settle(error?: unknown) {
		if (ended) return;
		ended = true;
		close();
		const text = finals.join(" ");
		if (error) done.reject(text ? new DictationTransportError(text, error) : error);
		else done.resolve(text);
	}
	function closeStream() {
		if (!socket || socket.readyState !== WebSocket.OPEN) return;
		try { socket.send(JSON.stringify({ type: "CloseStream" })); }
		catch { settle(new Error("Deepgram connection lost")); return; }
		clearTimeout(safety);
		safety = setTimeout(() => settle(), 3000);
	}
	function open(jwt: string) {
		if (ended) return;
		let ws: WebSocket;
		try { ws = new WebSocket(deepgramListenUrl(config.language), ["bearer", jwt]); }
		catch { settle(new Error("Could not connect to Deepgram")); return; }
		socket = ws;
		const live = () => !ended && socket === ws;
		ws.addEventListener("open", () => {
			if (!live()) return;
			try { for (const frame of pending) ws.send(frame); }
			catch { settle(new Error("Deepgram connection lost")); return; }
			pending = [];
			if (stopping) closeStream(); else events.ready();
		});
		ws.addEventListener("message", event => {
			if (!live()) return;
			try {
				const msg = JSON.parse(event.data as string);
				const text: unknown = msg.channel?.alternatives?.[0]?.transcript;
				if (msg.type === "Results" && msg.is_final && typeof text === "string" && text) finals.push(text);
			} catch { /* ignore non-transcript events */ }
		});
		ws.addEventListener("close", event => {
			if (!live()) return;
			if (event.code === 1000) { settle(); return; }
			socket = null;
			if (!stopping && reconnects++ < 1) {
				mintFreshGrant().then(grant => { maxSamples = Math.round((grant.maxMs / 1000) * DICTATION_SAMPLE_RATE); open(grant.token); }, settle);
			} else settle(new Error(`Deepgram connection lost (${event.code})`));
		});
	}
	return {
		result,
		creditsUsed: () => charged,
		connect: () => {
			void token.then(grant => {
				maxSamples = Math.round((grant.maxMs / 1000) * DICTATION_SAMPLE_RATE);
				open(grant.token);
			}, settle);
		},
		push(frame) {
			if (ended || stopping) return;
			samples += frame.length;
			if (socket?.readyState === WebSocket.OPEN) {
				try { socket.send(frame); } catch { settle(new Error("Deepgram connection lost")); return; }
			} else { pending.push(frame); if (pending.length > 256) pending.shift(); }
			if (samples >= maxSamples) events.limit();
		},
		finish() {
			if (ended || stopping) return;
			stopping = true;
			if (socket?.readyState === WebSocket.OPEN) closeStream();
			else if (!pending.length) settle();
			else safety = setTimeout(() => settle(new Error("Deepgram connection timed out")), 10_000);
		},
		cancel() { if (!ended) { ended = true; close(); done.resolve(""); } },
	};
}

function batchSession(config: DictationRunConfig, events: SessionEvents, maxMs: number): DictationSession {
	const done = completion();
	const controller = new AbortController();
	const maxBytes = Math.min(DICTATION_MAX_PCM_BYTES, Math.floor((maxMs / 1000) * DICTATION_SAMPLE_RATE * 2));
	let frames: Int16Array[] = [];
	let bytes = 0;
	let charged: number | null = null;
	let finishing = false;
	const label = DICTATION_ENGINES.find(engine => engine.id === config.engine)!.label;
	return {
		result: done.result,
		creditsUsed: () => charged,
		connect: events.ready,
		push(frame) {
			if (finishing || controller.signal.aborted) return;
			const remaining = maxBytes - bytes;
			if (frame.byteLength > remaining) frame = frame.slice(0, remaining / 2);
			if (frame.length) { frames.push(frame); bytes += frame.byteLength; }
			if (bytes >= maxBytes) events.limit();
		},
		finish() {
			if (finishing || controller.signal.aborted) return;
			finishing = true;
			const pcm = new Uint8Array(bytes);
			let offset = 0;
			for (const frame of frames) {
				pcm.set(new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength), offset);
				offset += frame.byteLength;
			}
			frames = [];
			if (!pcm.length) { done.resolve(""); return; }
			void (async () => {
				try {
					const response = await fetch(`/api/stt/transcribe/${config.engine}`, {
						method: "POST", headers: { "Content-Type": "application/octet-stream", "x-dictation-config": encodeURIComponent(JSON.stringify(config)) },
						body: pcm, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]),
					});
					const body = await response.json() as { text?: unknown; message?: unknown; code?: unknown; credits?: unknown };
					if (response.status === 402 || body.code === "credit_exhausted") throw new DictationCreditError(typeof body.message === "string" ? body.message : undefined);
					if (!response.ok || typeof body.text !== "string") throw new Error(typeof body.message === "string" ? body.message : `${label} transcription failed`);
					if (typeof body.credits === "number") charged = body.credits;
					done.resolve(body.text);
				} catch (error) { done.reject(error); }
			})();
		},
		cancel() { frames = []; controller.abort(); done.resolve(""); },
	};
}

/** Refuse missing setup before opening the mic. No other engine is tried. */
export async function startDictationSession(config: DictationRunConfig, events: SessionEvents, signal: AbortSignal): Promise<DictationSession> {
	if (config.engine === "deepgram") {
		// Mint concurrently with mic initialization; the socket remains mic-gated.
		const token = warmTokens.mint();
		void token.catch(() => {});
		return deepgramSession(config, token, events);
	}
	// Dictation is credit-only: refuse before capturing when the balance is out.
	const maxMs = await fetchAllowanceMs(signal);
	if (config.engine === "parakeet") {
		const response = await fetch("/api/stt/local", { signal });
		const status = await response.json() as { model?: { state?: string } };
		if (!response.ok || status.model?.state !== "ready") throw new DictationSetupError("Download the Parakeet speech model", "dictation");
	} else if (config.engine === "custom") {
		if (!config.customBaseUrl || !config.customModel) throw new DictationSetupError("Set up the transcription server", "dictation");
	} else {
		const keyId = config.engine === "openai" ? "OPENAI_API_KEY" : "GROQ_API_KEY";
		const response = await fetch("/api/keys", { signal });
		const body = await response.json() as { keys?: { id: string; present: boolean }[] };
		if (!response.ok || !Array.isArray(body.keys)) throw new Error("Could not check dictation credentials");
		if (!body.keys.some(key => key.id === keyId && key.present)) throw new DictationSetupError(`Dictation needs ${config.engine === "openai" ? "an OpenAI" : "a Groq"} API key`, "dictation");
	}
	return batchSession(config, events, maxMs);
}
