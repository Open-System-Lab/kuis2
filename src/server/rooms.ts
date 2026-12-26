/**
 * kuis2 room layer. A room binds one ll chat (the host session) to a 6-char
 * code. The host session is the ONLY writer to the ll chat record; this
 * module reads chat JSON and writes solely to its own SQLite file
 * (LH_DATA_DIR/rooms.db). Guest answers never become learner messages —
 * they live in `answers`, so they can never 409 the host's in-flight turn.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { PATHS } from "../../config.ts";
import { pendingQuestionOf, type LhMessage } from "../core/native-messages.ts";
import { QUESTION_TOOLS } from "../core/pending.ts";
import { parseQuestionInput } from "../core/tool-parts.ts";
import { dismissedAnswer, questionDisplayOptions, resolveCorrect, type QuizOption } from "../core/question-core.ts";
import { FREE_LIMITS, UNLIMITED, monthStartMs, type PlanId, type PlanLimits } from "../core/plans.ts";

export type RoomKind = "quiz" | "ask" | "explain";
export interface RoomOption { letter: string; label: string; value: string }
export interface QuestionPayload {
	toolCallId: string;
	tool: string;
	kind: RoomKind;
	question: string;
	context?: string;
	mode: "single-select" | "multi-select" | "text";
	multiSelect: boolean;
	options: RoomOption[];
	/** Committed explanation / committed answer — host + post-reveal guests only. */
	explanation?: string;
	correctLetters?: string[];
	correctValues?: string[];
}
interface QuestionRow {
	id: number;
	code: string;
	tool_call_id: string;
	tool: string;
	payload: QuestionPayload;
	created_at: number;
	revealed_at: number | null;
	resolved_at: number | null;
}
interface GuestRow { id: string; code: string; name: string; created_at: number }
interface AnswerRow { question_id: number; guest_id: string; letters: string[]; text: string | null; confidence: number | null; thinking: string | null; created_at: number }
interface ChatRecordLite { id: string; title?: string; messages?: LhMessage[]; kind?: string }

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Room data (guests, answers, questions, reactions, transcript entries) is
 *  kept for 24 h after the room's last activity (host turn or guest action).
 *  KUIS2_RETENTION_HOURS overrides for tests/ops; default stays 24. */
export const ROOM_RETENTION_HOURS = Number(process.env.KUIS2_RETENTION_HOURS) > 0 ? Number(process.env.KUIS2_RETENTION_HOURS) : 24;
export function roomRetentionMs(): number { return ROOM_RETENTION_HOURS * 3600 * 1000; }
function sweepLogPath(): string {
	return process.env.KUIS2_SWEEP_LOG || path.join(PATHS.data, "sweep.log");
}

let dbSingleton: DatabaseSync | null = null;

function dbPath(): string {
	return process.env.KUIS2_DB_PATH || path.join(PATHS.data, "rooms.db");
}

export function roomDb(): DatabaseSync {
	if (dbSingleton) return dbSingleton;
	const file = dbPath();
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const db = new DatabaseSync(file);
	db.exec(`
		CREATE TABLE IF NOT EXISTS rooms (
			code TEXT PRIMARY KEY,
			chat_id TEXT NOT NULL UNIQUE,
			host_id TEXT,
			created_at INTEGER NOT NULL,
			last_activity_at INTEGER
		);
		CREATE TABLE IF NOT EXISTS hosts (
			id TEXT PRIMARY KEY,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT NOT NULL DEFAULT '',
			display_name TEXT NOT NULL,
			google_sub TEXT,
			created_at INTEGER NOT NULL,
			status TEXT NOT NULL DEFAULT 'active',
			plan TEXT NOT NULL DEFAULT 'free',
			plan_until INTEGER,
			role TEXT NOT NULL DEFAULT 'host',
			rooms_limit INTEGER,
			session_version INTEGER NOT NULL DEFAULT 0
		);
		CREATE TABLE IF NOT EXISTS invoices (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			number TEXT NOT NULL UNIQUE,
			host_id TEXT NOT NULL,
			plan TEXT NOT NULL,
			amount INTEGER NOT NULL,
			status TEXT NOT NULL DEFAULT 'pending',
			doku_url TEXT NOT NULL DEFAULT '',
			doku_session TEXT NOT NULL DEFAULT '',
			created_at INTEGER NOT NULL,
			paid_at INTEGER
		);
		CREATE INDEX IF NOT EXISTS invoices_host ON invoices (host_id, status);
		CREATE TABLE IF NOT EXISTS chats (
			chat_id TEXT PRIMARY KEY,
			host_id TEXT NOT NULL,
			kind TEXT NOT NULL DEFAULT 'teaching',
			audience TEXT NOT NULL DEFAULT 'solo',
			created_at INTEGER NOT NULL
		);
		CREATE TABLE IF NOT EXISTS guests (
			id TEXT PRIMARY KEY,
			code TEXT NOT NULL,
			name TEXT NOT NULL,
			created_at INTEGER NOT NULL
		);
		CREATE TABLE IF NOT EXISTS questions (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			code TEXT NOT NULL,
			tool_call_id TEXT NOT NULL,
			tool TEXT NOT NULL,
			payload TEXT NOT NULL,
			created_at INTEGER NOT NULL,
			revealed_at INTEGER,
			UNIQUE(code, tool_call_id)
		);
		CREATE TABLE IF NOT EXISTS answers (
			question_id INTEGER NOT NULL,
			guest_id TEXT NOT NULL,
			letters TEXT NOT NULL,
			text TEXT,
			confidence INTEGER,
			thinking TEXT,
			created_at INTEGER NOT NULL,
			PRIMARY KEY (question_id, guest_id)
		);
		CREATE TABLE IF NOT EXISTS reactions (
			question_id INTEGER NOT NULL,
			signature TEXT NOT NULL,
			text TEXT NOT NULL,
			created_at INTEGER NOT NULL,
			PRIMARY KEY (question_id, signature)
		);
		CREATE TABLE IF NOT EXISTS turn_meter (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			host_id TEXT NOT NULL,
			chat_id TEXT NOT NULL,
			created_at INTEGER NOT NULL
		);
		CREATE INDEX IF NOT EXISTS turn_meter_host ON turn_meter (host_id, created_at);
		CREATE INDEX IF NOT EXISTS turn_meter_chat ON turn_meter (chat_id);
		CREATE TABLE IF NOT EXISTS credit_ledger (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			host_id TEXT NOT NULL,
			delta INTEGER NOT NULL,
			reason TEXT NOT NULL DEFAULT '',
			ref TEXT NOT NULL DEFAULT '',
			created_at INTEGER NOT NULL
		);
		CREATE INDEX IF NOT EXISTS credit_ledger_host ON credit_ledger (host_id);
		CREATE UNIQUE INDEX IF NOT EXISTS credit_ledger_pack_ref ON credit_ledger (ref) WHERE reason = 'pack';
		CREATE TABLE IF NOT EXISTS billing_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			number TEXT NOT NULL,
			status TEXT NOT NULL,
			granted INTEGER NOT NULL,
			reason TEXT NOT NULL DEFAULT '',
			created_at INTEGER NOT NULL
		);
	`);
	dbSingleton = db;
	try { db.exec("ALTER TABLE questions ADD COLUMN resolved_at INTEGER"); } catch { /* already present */ }
	try { db.exec("ALTER TABLE chats ADD COLUMN audience TEXT NOT NULL DEFAULT 'solo'"); } catch { /* already present */ }
	try { db.exec("ALTER TABLE rooms ADD COLUMN host_id TEXT"); } catch { /* already present */ }
	try { db.exec("ALTER TABLE rooms ADD COLUMN last_activity_at INTEGER"); } catch { /* already present */ }
	try { db.exec("ALTER TABLE hosts ADD COLUMN plan TEXT NOT NULL DEFAULT 'free'"); } catch { /* already present */ }
	try { db.exec("ALTER TABLE hosts ADD COLUMN plan_until INTEGER"); } catch { /* already present */ }
	try { db.exec("ALTER TABLE hosts ADD COLUMN role TEXT NOT NULL DEFAULT 'host'"); } catch { /* already present */ }
	try { db.exec("ALTER TABLE hosts ADD COLUMN rooms_limit INTEGER"); } catch { /* already present */ }
	try { db.exec("ALTER TABLE hosts ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0"); } catch { /* already present */ }
	// Google-only accounts store password_hash = '' (the legacy NOT NULL column is not rebuilt); blank = no password.
	try { db.exec("ALTER TABLE hosts ADD COLUMN google_sub TEXT"); } catch { /* already present */ }
	// Google-only: no password is stored anywhere — wipe any legacy argon2 hash.
	db.exec("UPDATE hosts SET password_hash = '' WHERE password_hash != ''");
	db.exec("CREATE UNIQUE INDEX IF NOT EXISTS hosts_google_sub ON hosts (google_sub) WHERE google_sub IS NOT NULL AND google_sub != ''");
	// Backfill from the newest room-scoped row; rooms older than retention go on
	// the next sweep. New rooms and activity write the column directly.
	db.exec(`UPDATE rooms SET last_activity_at = MAX(
		created_at,
		COALESCE((SELECT MAX(created_at) FROM guests WHERE guests.code = rooms.code), 0),
		COALESCE((SELECT MAX(created_at) FROM questions WHERE questions.code = rooms.code), 0)
	) WHERE last_activity_at IS NULL`);
	db.exec("CREATE INDEX IF NOT EXISTS rooms_activity ON rooms (last_activity_at)");
	// Legacy rooms/chats predate accounts: attribute them to the break-glass
	// admin so the operator can still open them; new hosts only see their own.
	db.exec("UPDATE rooms SET host_id = 'breakglass' WHERE host_id IS NULL");
	db.exec("INSERT OR IGNORE INTO chats (chat_id, host_id, kind, created_at) SELECT chat_id, COALESCE(host_id, 'breakglass'), 'teaching', created_at FROM rooms");
	// Existing chat files without a room also belong to the admin until an
	// account claims them; scan once at boot so break-glass keeps them.
	try {
		for (const f of fs.readdirSync(/* turbopackIgnore: true */ PATHS.chats)) {
			if (!f.endsWith(".json")) continue;
			const id = f.slice(0, -5);
			if (!/^[A-Za-z0-9_-]+$/.test(id)) continue;
			const rec = readChatRecord(id);
			const kind = rec?.kind === "practice" ? "practice" : "teaching";
			db.prepare("INSERT OR IGNORE INTO chats (chat_id, host_id, kind, created_at) VALUES (?, 'breakglass', ?, ?)")
				.run(id, kind, Date.now());
		}
	} catch { /* no chats dir yet */ }
	// Audience migration (two-axis model): a chat with a LIVE room row is a
	// room session; everything else is solo. Keyed on the rooms table, never
	// on kind — an old teach chat whose room the 24 h sweep deleted has no
	// joinable code left, so it opens as solo.
	db.exec("UPDATE chats SET audience = 'room' WHERE chat_id IN (SELECT chat_id FROM rooms)");
	// Demo break-glass host row is retired; env KUIS2_HOST_PASSWORD login still works without a hosts row.
	return db;
}

export interface HostRow {
	id: string;
	email: string;
	password_hash: string;
	google_sub: string;
	display_name: string;
	created_at: number;
	status: string;
}

export interface HostView { id: string; email: string; displayName: string; createdAt: number; status: string }

function rowToHost(r: Record<string, unknown>): HostRow {
	return {
		id: String(r.id), email: String(r.email), password_hash: String(r.password_hash ?? ""),
		google_sub: String(r.google_sub ?? ""), display_name: String(r.display_name), created_at: Number(r.created_at), status: String(r.status),
	};
}
function hostView(h: HostRow): HostView {
	return { id: h.id, email: h.email, displayName: h.display_name, createdAt: h.created_at, status: h.status };
}

export function normalizeEmail(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const email = raw.trim().toLowerCase();
	if (email.length < 3 || email.length > 254) return null;
	return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** ADMIN_EMAILS (comma-separated, compared lowercased) grants /admin. Callers pass a Google-verified email. */
export function isAdminEmail(raw: unknown): boolean {
	const email = normalizeEmail(raw);
	if (!email) return false;
	const list = (process.env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
	return list.includes(email);
}

/** Monotonic per-host auth version embedded in the signed host cookie; logout bumps it. */
export function hostSessionVersion(hostId: string): number {
	const r = roomDb().prepare("SELECT session_version FROM hosts WHERE id = ?").get(hostId) as Record<string, unknown> | undefined;
	return Number(r?.session_version ?? 0);
}

/** Logout: invalidate every cookie minted for this host before now. */
export function revokeHostSessions(hostId: string): void {
	roomDb().prepare("UPDATE hosts SET session_version = session_version + 1 WHERE id = ?").run(hostId);
}

export function hostById(id: string): HostView | null {
	const r = roomDb().prepare("SELECT * FROM hosts WHERE id = ?").get(id) as Record<string, unknown> | undefined;
	return r ? hostView(rowToHost(r)) : null;
}

export function hostByEmail(rawEmail: unknown): HostRow | null {
	const email = normalizeEmail(rawEmail);
	if (!email) return null;
	const r = roomDb().prepare("SELECT * FROM hosts WHERE email = ?").get(email) as Record<string, unknown> | undefined;
	return r ? rowToHost(r) : null;
}

/**
 * Google sign-in: match by Google sub first, then link an existing host row
 * by verified email, else create a password-less host row. Only host rows are
 * touched — guest/room tables are never read or written here.
 */
export function resolveGoogleHost(input: { googleSub: string; email: string; displayName?: string }):
	| { ok: true; host: HostView; created: boolean }
	| { ok: false; status: number; error: string } {
	const googleSub = input.googleSub.trim();
	const email = normalizeEmail(input.email);
	if (!googleSub || googleSub.length > 255) return { ok: false, status: 400, error: "Invalid Google account" };
	if (!email) return { ok: false, status: 400, error: "Google account has no usable email" };
	const bySub = roomDb().prepare("SELECT * FROM hosts WHERE google_sub = ?").get(googleSub) as Record<string, unknown> | undefined;
	if (bySub) {
		const host = rowToHost(bySub);
		if (host.status !== "active") return { ok: false, status: 403, error: "Account is not active" };
		if (isAdminEmail(host.email)) grantAdmin(host.id);
		return { ok: true, host: hostById(host.id)!, created: false };
	}
	const byEmail = hostByEmail(email);
	if (byEmail) {
		if (byEmail.status !== "active") return { ok: false, status: 403, error: "Account is not active" };
		if (byEmail.google_sub && byEmail.google_sub !== googleSub) {
			return { ok: false, status: 409, error: "This email is already linked to a different Google account" };
		}
		if (!byEmail.google_sub) roomDb().prepare("UPDATE hosts SET google_sub = ? WHERE id = ? AND COALESCE(google_sub, '') = ''").run(googleSub, byEmail.id);
		if (isAdminEmail(email)) grantAdmin(byEmail.id);
		return { ok: true, host: hostById(byEmail.id)!, created: false };
	}
	const displayName = (input.displayName?.trim() || email.split("@")[0] || "Host").slice(0, 80);
	const id = `host_${randomBytes(8).toString("hex")}`;
	const admin = isAdminEmail(email);
	try {
		roomDb().prepare("INSERT INTO hosts (id, email, password_hash, display_name, created_at, status, google_sub, role) VALUES (?, ?, '', ?, ?, 'active', ?, ?)")
			.run(id, email, displayName, Date.now(), googleSub, admin ? "admin" : "host");
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		if (/UNIQUE/i.test(msg)) return { ok: false, status: 409, error: "An account with this email already exists" };
		return { ok: false, status: 500, error: "Could not create account" };
	}
	if (admin) grantAdmin(id);
	return { ok: true, host: hostById(id)!, created: true };
}

/** ADMIN_EMAILS host: role=admin plus legacy breakglass-owned sessions adopted on Google login. */
function grantAdmin(hostId: string): void {
	roomDb().prepare("UPDATE hosts SET role = 'admin' WHERE id = ? AND role != 'admin'").run(hostId);
	roomDb().prepare("UPDATE chats SET host_id = ? WHERE host_id = 'breakglass'").run(hostId);
	roomDb().prepare("UPDATE rooms SET host_id = ? WHERE host_id = 'breakglass'").run(hostId);
}

export type ChatAudience = "solo" | "room";
export interface ChatOwner { hostId: string; kind: "teaching" | "practice"; audience: ChatAudience }

export function chatOwnership(chatId: string): ChatOwner | null {
	const r = roomDb().prepare("SELECT host_id, kind, audience FROM chats WHERE chat_id = ?").get(chatId) as Record<string, unknown> | undefined;
	return r ? { hostId: String(r.host_id), kind: r.kind === "practice" ? "practice" : "teaching", audience: r.audience === "room" ? "room" : "solo" } : null;
}

/** Session audience at creation: solo (learn alone) or room (presenter-led). */
export function chatAudience(chatId: string): ChatAudience {
	return chatOwnership(chatId)?.audience ?? "solo";
}

export function setChatOwner(chatId: string, hostId: string, kind: "teaching" | "practice", audience: ChatAudience = "solo"): boolean {
	const existing = chatOwnership(chatId);
	if (existing) return existing.hostId === hostId;
	roomDb().prepare("INSERT OR IGNORE INTO chats (chat_id, host_id, kind, audience, created_at) VALUES (?, ?, ?, ?, ?)").run(chatId, hostId, kind, audience === "room" ? "room" : "solo", Date.now());
	return chatOwnership(chatId)?.hostId === hostId;
}

/** Solo -> room promotion: set the flag with the room row in the caller (createRoom). */
export function setChatAudience(chatId: string, hostId: string, audience: ChatAudience): boolean {
	const existing = chatOwnership(chatId);
	if (!existing || existing.hostId !== hostId) return false;
	roomDb().prepare("UPDATE chats SET audience = ? WHERE chat_id = ?").run(audience === "room" ? "room" : "solo", chatId);
	return true;
}

export function hostOwnsChat(chatId: string, hostId: string): boolean {
	const owner = chatOwnership(chatId);
	if (owner) return owner.hostId === hostId;
	// Pre-mapping legacy chat with no room: admin only.
	return hostId === "breakglass" && readChatRecord(chatId) !== null;
}

export function hostChatIds(hostId: string): Set<string> {
	const rows = roomDb().prepare("SELECT chat_id FROM chats WHERE host_id = ?").all(hostId) as { chat_id?: unknown }[];
	return new Set(rows.map((r) => String(r.chat_id)));
}

export function hostOwnsRoom(room: Room | null, hostId: string): boolean {
	return !!room && room.hostId === hostId;
}

// ─── plan + entitlement (hosts.plan / plan_until / role, see core/plans.ts) ──
export interface HostEntitlement {
	plan: PlanId;
	planUntil: number | null;
	role: string;
	limits: PlanLimits;
}

/** The host's entitlement right now: role (admin = unlimited) + the free caps.
 * Paid access is prepaid credits (credit_ledger), never a plan period; legacy
 * hosts.plan/plan_until values are ignored. */
export function hostEntitlement(hostId: string, _now = Date.now()): HostEntitlement {
	// Env-password break-glass admin has no hosts row and is never metered.
	if (hostId === "breakglass") return { plan: "free", planUntil: null, role: "admin", limits: UNLIMITED };
	const r = roomDb().prepare("SELECT role, rooms_limit FROM hosts WHERE id = ?").get(hostId) as Record<string, unknown> | undefined;
	const role = typeof r?.role === "string" ? r.role : "host";
	// Per-account rooms_limit is an explicit operator grant (null = no room cap).
	const override = r?.rooms_limit === null || r?.rooms_limit === undefined ? null : Number(r.rooms_limit);
	return {
		plan: "free",
		planUntil: null,
		role,
		limits: role === "admin" ? UNLIMITED : { ...FREE_LIMITS, monthlyRooms: override },
	};
}

/** Rooms (= chats, which outlive the 24 h room purge) this calendar month. */
export function roomsUsedThisMonth(hostId: string, now = Date.now()): number {
	const row = roomDb().prepare("SELECT count(*) AS n FROM chats WHERE host_id = ? AND created_at >= ?").get(hostId, monthStartMs(now)) as { n?: unknown } | undefined;
	return Number(row?.n ?? 0);
}

/** Per-account rooms cap override (hosts.rooms_limit): rooms (= chats, which outlive the 24 h room purge) this calendar month. */
export function roomQuotaExceeded(hostId: string, now = Date.now()): boolean {
	const cap = hostEntitlement(hostId, now).limits.monthlyRooms;
	if (cap === null) return false;
	return roomsUsedThisMonth(hostId, now) >= cap;
}

/** Test hook: drop the cached connection so a new KUIS2_DB_PATH is honoured. */
export function resetRoomDbForTests(): void {
	try { dbSingleton?.close(); } catch { /* ignore */ }
	dbSingleton = null;
}

function chatFile(chatId: string): string | null {
	if (!/^[A-Za-z0-9_-]+$/.test(chatId)) return null;
	return path.join(PATHS.chats, `${chatId}.json`);
}

export function readChatRecord(chatId: string): ChatRecordLite | null {
	const file = chatFile(chatId);
	if (!file) return null;
	try {
		return JSON.parse(fs.readFileSync(file, "utf8")) as ChatRecordLite;
	} catch {
		return null;
	}
}

function newCode(): string {
	for (;;) {
		let code = "";
		for (let i = 0; i < 6; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
		const exists = roomDb().prepare("SELECT 1 FROM rooms WHERE code = ?").get(code);
		if (!exists) return code;
	}
}

export interface Room { code: string; chatId: string; hostId: string | null; createdAt: number }

function rowToRoom(r: Record<string, unknown>): Room {
	return { code: String(r.code), chatId: String(r.chat_id), hostId: r.host_id === null || r.host_id === undefined ? null : String(r.host_id), createdAt: Number(r.created_at) };
}

export function getRoomByCode(code: string): Room | null {
	const r = roomDb().prepare("SELECT * FROM rooms WHERE code = ?").get(code.toUpperCase()) as Record<string, unknown> | undefined;
	return r ? rowToRoom(r) : null;
}

export function getRoomByChat(chatId: string): Room | null {
	const r = roomDb().prepare("SELECT * FROM rooms WHERE chat_id = ?").get(chatId) as Record<string, unknown> | undefined;
	return r ? rowToRoom(r) : null;
}

export function createRoom(chatId: string, hostId = "breakglass"): { ok: true; room: Room } | { ok: false; status: number; error: string } {
	const rec = readChatRecord(chatId);
	if (!rec) return { ok: false, status: 404, error: "Unknown session" };
	const ownership = chatOwnership(chatId);
	if (ownership && ownership.hostId !== hostId) return { ok: false, status: 403, error: "Not your session" };
	if (!ownership) {
		if (!setChatOwner(chatId, hostId, rec.kind === "practice" ? "practice" : "teaching", "room")) {
			return { ok: false, status: 403, error: "Not your session" };
		}
	}
	const existing = getRoomByChat(chatId);
	if (existing) {
		if (existing.hostId && existing.hostId !== hostId) return { ok: false, status: 403, error: "Not your session" };
		setChatAudience(chatId, hostId, "room");
		if (!existing.hostId) {
			roomDb().prepare("UPDATE rooms SET host_id = ? WHERE code = ?").run(hostId, existing.code);
			return { ok: true, room: { ...existing, hostId } };
		}
		return { ok: true, room: existing };
	}
	if (roomQuotaExceeded(hostId)) {
		return { ok: false, status: 402, error: "Batas ruang fair use paket ini tercapai bulan ini. Upgrade paket untuk lanjut." };
	}
	const room: Room = { code: newCode(), chatId, hostId, createdAt: Date.now() };
	roomDb().prepare("INSERT INTO rooms (code, chat_id, host_id, created_at, last_activity_at) VALUES (?, ?, ?, ?, ?)").run(room.code, room.chatId, room.hostId, room.createdAt, room.createdAt);
	// The flag lands with the row: starting a room is the one explicit
	// solo -> room promotion, and the sweep clears both together.
	setChatAudience(chatId, hostId, "room");
	return { ok: true, room };
}

/** Bump a room's retention clock (host turn, guest join, guest answer, reveal). */
export function touchRoomActivity(code: string, at = Date.now()): void {
	roomDb().prepare("UPDATE rooms SET last_activity_at = ? WHERE code = ?").run(at, code.toUpperCase());
}
export function touchRoomActivityByChat(chatId: string, at = Date.now()): void {
	roomDb().prepare("UPDATE rooms SET last_activity_at = ? WHERE chat_id = ?").run(at, chatId);
}

export function joinUrlFor(code: string): string {
	const base = (process.env.KUIS2_PUBLIC_URL || "https://kuis2.fitrafep.com").replace(/\/$/, "");
	return `${base}/join/${code}`;
}

export function joinGuest(code: string, rawName: unknown): { ok: true; guestId: string; name: string } | { ok: false; status: number; error: string } {
	const room = getRoomByCode(code);
	if (!room) return { ok: false, status: 404, error: "No such room" };
	const name = typeof rawName === "string" ? rawName.trim().slice(0, 40) : "";
	if (!name) return { ok: false, status: 400, error: "Name is required" };
	const id = `g_${randomBytes(6).toString("hex")}`;
	roomDb().prepare("INSERT INTO guests (id, code, name, created_at) VALUES (?, ?, ?, ?)").run(id, room.code, name, Date.now());
	touchRoomActivity(room.code);
	return { ok: true, guestId: id, name };
}

export function getGuest(code: string, guestId: string): GuestRow | null {
	const r = roomDb().prepare("SELECT * FROM guests WHERE id = ? AND code = ?").get(guestId, code.toUpperCase()) as Record<string, unknown> | undefined;
	return r ? { id: String(r.id), code: String(r.code), name: String(r.name), created_at: Number(r.created_at) } : null;
}

export function listGuests(code: string): GuestRow[] {
	const rows = roomDb().prepare("SELECT * FROM guests WHERE code = ? ORDER BY created_at ASC").all(code.toUpperCase()) as Record<string, unknown>[];
	return rows.map((r) => ({ id: String(r.id), code: String(r.code), name: String(r.name), created_at: Number(r.created_at) }));
}

// ─── question extraction (read-only over the chat record) ──────────────────

function normalizeQuestion(tool: string, toolCallId: string, input: unknown): QuestionPayload | null {
	if (!(QUESTION_TOOLS as readonly string[]).includes(tool)) return null;
	const raw = (input ?? {}) as Record<string, unknown>;
	const parsed = parseQuestionInput(tool, input) as unknown as Record<string, unknown> | undefined;
	const src = parsed ?? raw;
	const kind: RoomKind = tool === "quiz" || tool === "probe" ? "quiz" : tool === "explain" || tool === "recall" ? "explain" : "ask";
	const question = typeof src.question === "string" ? src.question : "";
	if (!question.trim()) return null;
	const multiSelect = src.multiSelect === true;
	let rawOptions = src.options;
	if (typeof rawOptions === "string") {
		try { rawOptions = JSON.parse(rawOptions); } catch { rawOptions = undefined; }
	}
	const { options } = questionDisplayOptions(Array.isArray(rawOptions) ? rawOptions as { label: string; value?: string }[] : undefined, kind, multiSelect, toolCallId);
	const opts: RoomOption[] = options.map((o: QuizOption, i: number) => ({ letter: LETTERS[i]!, label: o.label, value: o.value }));
	const mode: QuestionPayload["mode"] = opts.length === 0 ? "text" : multiSelect ? "multi-select" : "single-select";
	const payload: QuestionPayload = {
		toolCallId,
		tool,
		kind,
		question,
		...(typeof src.details === "string" && src.details.trim() ? { context: src.details } : {}),
		mode,
		multiSelect,
		options: opts,
	};
	if (kind === "quiz" && typeof src.explanation === "string") payload.explanation = src.explanation;
	if (kind === "quiz" && (typeof src.correctAnswer === "string" || Array.isArray(src.correctAnswer))) {
		const resolved = resolveCorrect(src.correctAnswer as string | string[], options);
		if (!resolved.error && resolved.indices.length > 0) {
			payload.correctLetters = resolved.indices.map((i) => LETTERS[i - 1]!).filter(Boolean);
			payload.correctValues = resolved.indices.map((i) => options[i - 1]?.value).filter((v): v is string => typeof v === "string");
		}
	}
	if (kind === "explain" && typeof src.correctAnswer === "string") payload.explanation = src.correctAnswer;
	return payload;
}

function rowToQuestion(r: Record<string, unknown>): QuestionRow {
	return {
		id: Number(r.id),
		code: String(r.code),
		tool_call_id: String(r.tool_call_id),
		tool: String(r.tool),
		payload: JSON.parse(String(r.payload)) as QuestionPayload,
		created_at: Number(r.created_at),
		revealed_at: r.revealed_at === null || r.revealed_at === undefined ? null : Number(r.revealed_at),
		resolved_at: r.resolved_at === null || r.resolved_at === undefined ? null : Number(r.resolved_at),
	};
}

/** Read the chat record and persist a room question row when a new pending
 *  question tool call is present. Read-only on the chat: never saves. */
export function syncRoomQuestion(code: string): QuestionRow | null {
	const room = getRoomByCode(code);
	if (!room) return null;
	const key = room.code;
	const record = readChatRecord(room.chatId);
	const pending = record?.messages ? pendingQuestionOf(record.messages) : null;
	if (pending) {
		const payload = normalizeQuestion(pending.tool, pending.toolCallId, pending.input);
		if (payload) {
			const exists = roomDb().prepare("SELECT 1 FROM questions WHERE code = ? AND tool_call_id = ?").get(key, pending.toolCallId);
			if (!exists) {
				roomDb().prepare("INSERT OR IGNORE INTO questions (code, tool_call_id, tool, payload, created_at) VALUES (?, ?, ?, ?, ?)")
					.run(key, pending.toolCallId, pending.tool, JSON.stringify(payload), Date.now());
			}
		}
	}
	return latestQuestion(key);
}

export function latestQuestion(code: string): QuestionRow | null {
	const r = roomDb().prepare("SELECT * FROM questions WHERE code = ? ORDER BY id DESC LIMIT 1").get(code.toUpperCase()) as Record<string, unknown> | undefined;
	return r ? rowToQuestion(r) : null;
}

function cleanText(s: unknown): unknown {
	if (typeof s !== "string") return s;
	// Models sometimes double-escape LaTeX commands ("\\mathrm", "\\rightarrow");
	// collapse to one backslash so KaTeX (the ll chat math path) renders them.
	// Then render literal "\n" escapes as newlines without touching commands
	// like \neq or \nabla (backslash-n followed by a lowercase command letter).
	let out = s.replace(/\\{2,}(?=[A-Za-z(\[{])/g, "\\");
	out = out.replace(/\\n(?![a-z])/g, "\n");
	return out;
}

export function safeQuestion(q: QuestionRow): Record<string, unknown> {
	const base: Record<string, unknown> = {
		id: q.id,
		toolCallId: q.tool_call_id,
		tool: q.tool,
		kind: q.payload.kind,
		question: cleanText(q.payload.question),
		...(q.payload.context ? { context: cleanText(q.payload.context) } : {}),
		mode: q.payload.mode,
		multiSelect: q.payload.multiSelect,
		options: q.payload.options.map((o) => ({ ...o, label: cleanText(o.label) })),
		revealed: q.revealed_at !== null,
	};
	if (q.revealed_at !== null) {
		if (q.payload.explanation !== undefined) base.explanation = cleanText(q.payload.explanation);
		if (q.payload.correctLetters) base.correctLetters = q.payload.correctLetters;
		if (q.payload.correctValues) base.correctValues = q.payload.correctValues;
	}
	return base;
}

// ─── answers ────────────────────────────────────────────────────────────────

function answersFor(questionId: number): AnswerRow[] {
	const rows = roomDb().prepare("SELECT * FROM answers WHERE question_id = ? ORDER BY created_at ASC").all(questionId) as Record<string, unknown>[];
	return rows.map((r) => ({
		question_id: Number(r.question_id),
		guest_id: String(r.guest_id),
		letters: JSON.parse(String(r.letters)) as string[],
		text: r.text === null ? null : String(r.text),
		confidence: r.confidence === null ? null : Number(r.confidence),
		thinking: r.thinking === null ? null : String(r.thinking),
		created_at: Number(r.created_at),
	}));
}

export interface SubmitAnswerInput { letters?: unknown; confidence?: unknown; thinking?: unknown; text?: unknown }

export function submitAnswer(code: string, guestId: string, questionId: number, input: SubmitAnswerInput):
	| { ok: true; questionId: number }
	| { ok: false; status: number; error: string } {
	const room = getRoomByCode(code);
	if (!room) return { ok: false, status: 404, error: "No such room" };
	const guest = getGuest(room.code, guestId);
	if (!guest) return { ok: false, status: 403, error: "Join the room first" };
	const r = roomDb().prepare("SELECT * FROM questions WHERE id = ? AND code = ?").get(questionId, room.code) as Record<string, unknown> | undefined;
	if (!r) return { ok: false, status: 404, error: "No such question" };
	const q = rowToQuestion(r);
	if (q.revealed_at !== null) return { ok: false, status: 409, error: "Question already revealed" };
	const valid = new Set(q.payload.options.map((o) => o.letter));
	let letters: string[] = [];
	if (Array.isArray(input.letters)) {
		letters = [...new Set(input.letters.filter((l): l is string => typeof l === "string").map((l) => l.trim().toUpperCase()))].filter((l) => valid.has(l));
		if (!q.payload.multiSelect && letters.length > 1) letters = letters.slice(0, 1);
		// keep display order
		letters.sort((a, b) => q.payload.options.findIndex((o) => o.letter === a) - q.payload.options.findIndex((o) => o.letter === b));
	}
	const text = typeof input.text === "string" && input.text.trim() ? input.text.trim().slice(0, 2000) : null;
	if (q.payload.mode !== "text" && letters.length === 0) return { ok: false, status: 400, error: "Pick at least one option" };
	if (q.payload.mode === "text" && !text && !(typeof input.thinking === "string" && input.thinking.trim())) {
		return { ok: false, status: 400, error: "Answer is required" };
	}
	let confidence = typeof input.confidence === "number" && Number.isFinite(input.confidence) ? Math.round(input.confidence) : 50;
	confidence = Math.max(0, Math.min(100, confidence));
	const thinking = typeof input.thinking === "string" ? input.thinking.trim().slice(0, 600) : "";
	const existing = roomDb().prepare("SELECT 1 FROM answers WHERE question_id = ? AND guest_id = ?").get(questionId, guest.id);
	if (existing) return { ok: false, status: 409, error: "Already answered" };
	// ROOM DB ONLY — the ll chat record is never written here.
	roomDb().prepare("INSERT INTO answers (question_id, guest_id, letters, text, confidence, thinking, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
		.run(questionId, guest.id, JSON.stringify(letters), text, confidence, thinking || null, Date.now());
	touchRoomActivity(room.code);
	return { ok: true, questionId };
}

export function revealQuestion(code: string, questionId?: number):
	| { ok: true; questionId: number }
	| { ok: false; status: number; error: string } {
	const room = getRoomByCode(code);
	if (!room) return { ok: false, status: 404, error: "No such room" };
	const q = questionId !== undefined
		? (() => { const r = roomDb().prepare("SELECT * FROM questions WHERE id = ? AND code = ?").get(questionId, room.code) as Record<string, unknown> | undefined; return r ? rowToQuestion(r) : null; })()
		: syncRoomQuestion(room.code);
	if (!q) return { ok: false, status: 404, error: "No question yet" };
	if (q.revealed_at === null) {
		roomDb().prepare("UPDATE questions SET revealed_at = ? WHERE id = ?").run(Date.now(), q.id);
	}
	touchRoomActivity(room.code);
	return { ok: true, questionId: q.id };
}

// ─── resolving the host session's pending question from the room ──────────
// The host never answers. When the host reveals/advances, the room layer
// builds the learner answer FROM GUEST ANSWERS (or an explicit Skip) and
// hands it to ll's own single-writer turn path. A guest answer POST still
// writes only the room DB — this runs only on an explicit host action and
// only when no host turn is in flight.

/**
 * The learner-facing label for a guest INSIDE THE HOST CHAT RECORD. The ll
 * chat is the host's long-lived transcript and is not room-scoped storage:
 * it gets an anonymous ordinal ("Peserta 1") and no guest name or guest
 * thinking. Names + thinking stay in rooms.db, which the 24 h sweep deletes.
 * Once resolved, rejoin order in listGuests() is stable, so the label matches
 * the pick summary for the whole room.
 */
/** Instruction appended to every room-answer summary fed to the model: labels
 * only, no nicknames, no invented names (the /privasi promise). */
const ROOM_LABELS_NOTE = " Refer to participants only by these labels (Peserta 1, Peserta 2, …); never repeat nicknames and never invent names.";
export function guestLabels(code: string): Map<string, string> {
	return new Map(listGuests(code).map((g, i) => [g.id, `Peserta ${i + 1}`]));
}

export function buildRoomAggregateAnswer(q: QuestionRow, answers: AnswerRow[], labels: Map<string, string>): Record<string, unknown> {
	const options = q.payload.options;
	const now = new Date().toISOString();
	const confs = answers.map((a) => a.confidence).filter((c): c is number => typeof c === "number");
	const meanConfidence = confs.length ? Math.round(confs.reduce((s, c) => s + c, 0) / confs.length) : undefined;
	const counts = new Map<string, number>();
	for (const o of options) counts.set(o.letter, 0);
	for (const a of answers) for (const l of a.letters) if (counts.has(l)) counts.set(l, (counts.get(l) ?? 0) + 1);
	let picked: string[] = [];
	// The transcript entry is stamped with its room so the retention sweep can
	// find and expire it without touching the host's own lesson history.
	const roomId = q.code;
	if (q.payload.mode === "text") {
		const texts = answers.map((a) => a.text?.trim()).filter((t): t is string => !!t);
		const textCounts = new Map<string, number>();
		for (const t of texts) textCounts.set(t, (textCounts.get(t) ?? 0) + 1);
		const topText = [...textCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
		const summary = `Room answers (${answers.length} peserta): ${answers.map((a, i) => `${labels.get(a.guest_id) ?? `Peserta ${i + 1}`}: ${a.text ?? "(no text)"}`).join("; ")}` + (meanConfidence !== undefined ? ` (mean confidence ${meanConfidence}%)` : "") + ROOM_LABELS_NOTE;
		return {
			kind: q.payload.kind,
			tool: q.payload.tool,
			roomId,
			questionText: q.payload.question,
			dontKnow: false,
			answers: [],
			...(topText ? { text: topText } : {}),
			thinking: summary,
			answeredAt: now,
		};
	}
	if (q.payload.multiSelect) {
		const top = Math.max(0, ...counts.values());
		picked = options.filter((o) => (counts.get(o.letter) ?? 0) === top && top > 0).map((o) => o.letter);
		const majority = Math.ceil(answers.length / 2);
		const majorityPicked = options.filter((o) => (counts.get(o.letter) ?? 0) >= majority).map((o) => o.letter);
		if (majorityPicked.length > 0) picked = majorityPicked;
	} else {
		let best = -1;
		for (const o of options) {
			const c = counts.get(o.letter) ?? 0;
			if (c > best) { best = c; picked = [o.letter]; }
		}
		if (best <= 0) picked = [];
	}
	const selected = picked.map((letter) => {
		const idx = options.findIndex((o) => o.letter === letter);
		const opt = options[idx]!;
		return { label: opt.label, value: opt.value, index: idx + 1 };
	});
	const correctLetters = q.payload.correctLetters ?? [];
	const correctIndices = correctLetters.map((l) => options.findIndex((o) => o.letter === l) + 1).filter((i) => i > 0);
	const correct = q.payload.kind === "quiz" && correctIndices.length > 0
		? selected.length === correctIndices.length && selected.every((s) => correctIndices.includes(s.index))
		: undefined;
	const pickSummary = options.map((o) => {
		const pickers = answers.filter((a) => a.letters.includes(o.letter)).map((a) => labels.get(a.guest_id) ?? "Peserta");
		return `${o.letter}: ${counts.get(o.letter) ?? 0}${pickers.length ? ` (${pickers.join(", ")})` : ""}`;
	}).join(" · ");
	// No guest names, no guest thinking: those live only in the room DB.
	const thinking = `Room answers (${answers.length} peserta): ${pickSummary}.` +
		(meanConfidence !== undefined ? ` Mean confidence ${meanConfidence}%.` : "") + ROOM_LABELS_NOTE;
	return {
		kind: q.payload.kind,
		tool: q.payload.tool,
		roomId,
		questionText: q.payload.question,
		options: options.map((o, i) => ({ index: i + 1, label: o.label })),
		dontKnow: false,
		answers: selected,
		...((q.payload.kind === "quiz" || q.payload.kind === "explain") ? {
			correctIndices,
			...(q.payload.explanation !== undefined ? { explanation: q.payload.explanation } : {}),
			...(correct !== undefined ? { correct } : {}),
		} : {}),
		...(meanConfidence !== undefined ? { confidence: meanConfidence } : {}),
		thinking,
		answeredAt: now,
	};
}

async function submitQuestionResolution(room: Room, q: QuestionRow, answer: Record<string, unknown>):
	Promise<{ ok: boolean; status?: number; already?: boolean; error?: string }> {
	const record = readChatRecord(room.chatId);
	const pending = record?.messages ? pendingQuestionOf(record.messages) : null;
	if (!pending || pending.toolCallId !== q.tool_call_id) {
		// Already resolved in the ll record (legacy host answer or earlier skip).
		if (q.resolved_at === null) roomDb().prepare("UPDATE questions SET resolved_at = ? WHERE id = ?").run(Date.now(), q.id);
		return { ok: true, already: true };
	}
	try {
		const { handleChatInput } = await import("./chat-handler.ts");
		const res = await handleChatInput(room.chatId, {
			type: "answer",
			toolCallId: q.tool_call_id,
			answer: answer as never,
		});
		if (!res.ok) {
			let message = "Could not submit room answer";
			try { const body = await res.json() as { error?: string }; if (body?.error) message = body.error; } catch { /* ignore */ }
			return { ok: false, status: res.status, error: message };
		}
		roomDb().prepare("UPDATE questions SET resolved_at = ? WHERE id = ?").run(Date.now(), q.id);
		touchRoomActivity(room.code);
		return { ok: true };
	} catch (err) {
		return { ok: false, status: 500, error: err instanceof Error ? err.message : "Could not resolve question" };
	}
}

function getQuestionRow(code: string, questionId?: number): QuestionRow | null {
	const room = getRoomByCode(code);
	if (!room) return null;
	if (questionId === undefined) return syncRoomQuestion(room.code);
	const r = roomDb().prepare("SELECT * FROM questions WHERE id = ? AND code = ?").get(questionId, room.code) as Record<string, unknown> | undefined;
	return r ? rowToQuestion(r) : null;
}

/** Host Reveal: reveals the explanation to guests; with guest answers it also
 *  advances the host session with the room aggregate. With zero answers it
 *  waits (unless force=true, an explicit host action that resolves the
 *  pending question as skipped so the turn never stalls silently). */
export async function hostRevealRoom(code: string, questionId?: number, force = false):
	Promise<{ ok: true; questionId: number; revealed: boolean; resolved: boolean; resolution?: Record<string, unknown> } | { ok: false; status: number; error: string; error2?: string }> {
	const room = getRoomByCode(code);
	if (!room) return { ok: false, status: 404, error: "No such room" };
	const q = getQuestionRow(room.code, questionId);
	if (!q) return { ok: false, status: 404, error: "No question yet" };
	if (q.revealed_at === null) roomDb().prepare("UPDATE questions SET revealed_at = ? WHERE id = ?").run(Date.now(), q.id);
	const answers = answersFor(q.id);
	let resolution: Record<string, unknown> | undefined;
	let resolved = q.resolved_at !== null;
	if (q.resolved_at === null) {
		if (answers.length > 0) {
			const labels = guestLabels(room.code);
			const agg = buildRoomAggregateAnswer(q, answers, labels);
			const r = await submitQuestionResolution(room, q, agg);
			if (!r.ok) return { ok: false, status: r.status ?? 409, error: r.error ?? "Could not resolve question" };
			resolution = r as unknown as Record<string, unknown>;
			resolved = true;
		} else if (force) {
			const r = await submitQuestionResolution(room, q, dismissedAnswer(q.payload.kind, q.payload.question) as unknown as Record<string, unknown>);
			if (!r.ok) return { ok: false, status: r.status ?? 409, error: r.error ?? "Could not skip question" };
			resolution = r as unknown as Record<string, unknown>;
			resolved = true;
		}
	}
	return { ok: true, questionId: q.id, revealed: true, resolved, ...(resolution ? { resolution } : {}) };
}

/** Host Skip: advance past the pending question without a guest answer
 *  (ll receives an explicit dismissed/skipped result — never an auto-answer). */
export async function skipRoomQuestion(code: string, questionId?: number, reveal = false):
	Promise<{ ok: true; questionId: number; resolved: boolean; resolution?: Record<string, unknown> } | { ok: false; status: number; error: string }> {
	const room = getRoomByCode(code);
	if (!room) return { ok: false, status: 404, error: "No such room" };
	const q = getQuestionRow(room.code, questionId);
	if (!q) return { ok: false, status: 404, error: "No question yet" };
	if (reveal && q.revealed_at === null) roomDb().prepare("UPDATE questions SET revealed_at = ? WHERE id = ?").run(Date.now(), q.id);
	if (q.resolved_at !== null) return { ok: true, questionId: q.id, resolved: true };
	const r = await submitQuestionResolution(room, q, dismissedAnswer(q.payload.kind, q.payload.question) as unknown as Record<string, unknown>);
	if (!r.ok) return { ok: false, status: r.status ?? 409, error: r.error ?? "Could not skip question" };
	return { ok: true, questionId: q.id, resolved: true, resolution: r as unknown as Record<string, unknown> };
}

// ─── AI reaction (same gateway as ll: 9router custom provider) ─────────────

interface AnswerView { guestId: string; name: string; letters: string[]; confidence: number | null; thinking: string | null; text: string | null; createdAt: number }

function answerViews(code: string, questionId: number): AnswerView[] {
	const names = new Map(listGuests(code).map((g) => [g.id, g.name]));
	return answersFor(questionId).map((a) => ({
		guestId: a.guest_id,
		name: names.get(a.guest_id) ?? "Guest",
		letters: a.letters,
		confidence: a.confidence,
		thinking: a.thinking,
		text: a.text,
		createdAt: a.created_at,
	}));
}

function routerKey(): string | null {
	try {
		const file = process.env.LH_AUTH_FILE || path.join(PATHS.data, "auth.json");
		const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
		if (typeof parsed.CUSTOM_OPENAI_API_KEY === "string" && parsed.CUSTOM_OPENAI_API_KEY) return parsed.CUSTOM_OPENAI_API_KEY;
	} catch { /* fall through */ }
	return process.env.KUIS2_ROUTER_KEY || process.env.OPENAI_API_KEY || null;
}

function reactionSignature(answers: AnswerView[]): string {
	return createHash("sha1").update(JSON.stringify(answers.map((a) => [a.guestId, a.letters, a.confidence]))).digest("hex");
}

const reactionsInFlight = new Set<string>();

function scheduleReaction(question: QuestionRow, answers: AnswerView[], signature: string): void {
	const key = `${question.id}:${signature}`;
	if (reactionsInFlight.has(key)) return;
	if (process.env.KUIS2_NO_AI === "1") return;
	const apiKey = routerKey();
	if (!apiKey) return;
	reactionsInFlight.add(key);
	const q = question.payload;
	const optLines = q.options.map((o) => `${o.letter}. ${o.label}`).join("\n");
	const answerLines = answers.map((a) => {
		const pick = a.letters.length ? a.letters.join(",") : (a.text ?? "(free text)");
		const conf = a.confidence !== null ? ` (${a.confidence}% confident)` : "";
		const think = a.thinking ? ` — thinking: "${a.thinking.slice(0, 200)}"` : "";
		return `- ${a.name}: ${pick}${conf}${think}`;
	}).join("\n");
	const prompt = `You are watching a live classroom quiz.\n\nQUESTION: ${q.question}\n\nOPTIONS:\n${optLines}\n\nPARTICIPANT PICKS:\n${answerLines}\n\nWrite 2-3 short sentences reacting to the room's picks: name who/what the majority chose, what misconception that reveals if they are wrong, and what the teacher should clarify next. Do not restate the whole question. Plain text, no markdown headers.`;
	const url = `${(process.env.KUIS2_ROUTER_URL || "http://127.0.0.1:20129/v1").replace(/\/$/, "")}/chat/completions`;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 30000);
	void fetch(url, {
		method: "POST",
		headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
		body: JSON.stringify({ model: "cheap", stream: false, max_tokens: 800, messages: [{ role: "user", content: prompt }] }),
		signal: controller.signal,
	}).then(async (res) => {
		const body = await res.text();
		let content = "";
		try {
			const json = JSON.parse(body) as { choices?: { message?: { content?: string } }[] };
			content = json.choices?.[0]?.message?.content ?? "";
		} catch {
			// tolerate SSE-framed bodies
			const lines = body.split(/\r?\n/).filter((l) => l.startsWith("data:") && !l.includes("[DONE]"));
			for (const line of lines) {
				try {
					const json = JSON.parse(line.slice(5).trim()) as { choices?: { delta?: { content?: string }; message?: { content?: string } }[] };
					content += json.choices?.[0]?.delta?.content ?? json.choices?.[0]?.message?.content ?? "";
				} catch { /* skip */ }
			}
		}
		content = content.trim();
		if (content) {
			roomDb().prepare("INSERT OR REPLACE INTO reactions (question_id, signature, text, created_at) VALUES (?, ?, ?, ?)").run(question.id, signature, content, Date.now());
		}
	}).catch((err) => {
		console.error("[kuis2] reaction failed:", err instanceof Error ? err.message : err);
	}).finally(() => {
		clearTimeout(timer);
		reactionsInFlight.delete(key);
	});
}

// ─── guest state / transcript ───────────────────────────────────────────────

function textOfContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content) {
		if (part && typeof part === "object" && (part as { type?: string }).type === "text") {
			const t = (part as { text?: unknown }).text;
			if (typeof t === "string") parts.push(t);
		}
	}
	return parts.join("\n").trim();
}

function parseArgs(args: unknown): unknown {
	if (typeof args === "string") {
		try { return JSON.parse(args); } catch { return args; }
	}
	return args;
}

export interface TranscriptEntry {
	t: "msg" | "q" | "thinking";
	role?: "user" | "assistant";
	text?: string;
	questionId?: number;
	/** Unrevealed question's own thinking: row exists collapsed, body withheld. */
	withheld?: boolean;
}

export function buildGuestTranscript(code: string, room: Room, guestId?: string): TranscriptEntry[] {
	const record = readChatRecord(room.chatId);
	if (!record?.messages) return [];
	const rows = roomDb().prepare("SELECT * FROM questions WHERE code = ? ORDER BY id ASC").all(room.code) as Record<string, unknown>[];
	const byCall = new Map(rows.map((r) => [rowToQuestion(r).tool_call_id, rowToQuestion(r)]));
	const latest = rows.length ? rowToQuestion(rows[rows.length - 1]!) : null;

	// If the latest question has not been revealed, stop the transcript at the
	// assistant message carrying that call — later turns may spell out the
	// answer/reasoning before the host reveals it. The thinking of that same
	// message is withheld by the same reveal gate (it often reasons out the
	// answer); thinking from earlier turns stays visible live.
	const stopAtCall = latest && latest.revealed_at === null ? latest.tool_call_id : null;
	// While the latest question is unrevealed, every thinking block produced
	// after the last user message / last resolved question result belongs to
	// this question's generation and is withheld (it can reason out the answer).
	// Earlier turns' thinking stays visible; after reveal everything is shown.
	let gateIndex = -1;
	if (stopAtCall !== null) {
		for (let i = 0; i < record.messages.length; i++) {
			const m = record.messages[i]!;
			if (m.role === "user") gateIndex = i;
			else if (m.role === "toolResult" && (QUESTION_TOOLS as readonly string[]).includes((m as { toolName?: string }).toolName ?? "")) gateIndex = i;
		}
	}
	const out: TranscriptEntry[] = [];
	for (const [mi, m] of record.messages.entries()) {
		if (m.role === "user") {
			// Host setup prompts / steering turns are host-side only: guests start
			// at the first assistant message and never receive user-message text,
			// including a resend of the setup prompt.
			continue;
		}
		if (m.role === "assistant") {
			let sawStop = false;
			const blocks = m.content as unknown[];
			const withholdThinking = stopAtCall !== null && mi > gateIndex;
			for (const block of blocks) {
				if (!block || typeof block !== "object") continue;
				const b = block as { type?: string; text?: string; thinking?: string; id?: string; name?: string; arguments?: unknown };
				if (b.type === "text" && typeof b.text === "string" && b.text.trim()) {
					out.push({ t: "msg", role: "assistant", text: cleanText(b.text) as string });
				} else if (b.type === "thinking" && typeof b.thinking === "string" && b.thinking.trim()) {
					if (withholdThinking) out.push({ t: "thinking", withheld: true });
					else out.push({ t: "thinking", text: cleanText(b.thinking) as string });
				} else if (b.type === "toolCall" && typeof b.name === "string" && typeof b.id === "string" && (QUESTION_TOOLS as readonly string[]).includes(b.name)) {
					const q = byCall.get(b.id);
					if (q) {
						out.push({ t: "q", questionId: q.id });
						if (stopAtCall && b.id === stopAtCall) sawStop = true;
					}
					// other question calls (not captured) are dropped
					void parseArgs(b.arguments);
				}
			}
			if (sawStop) break;
			continue;
		}
		// toolResult / custom markers are never shown to guests
	}
	return out;
}

export function guestState(code: string, guestId?: string): Record<string, unknown> | null {
	const room = getRoomByCode(code);
	if (!room) return null;
	const question = syncRoomQuestion(room.code);
	const record = readChatRecord(room.chatId);
	const guests = listGuests(room.code);
	const rows = roomDb().prepare("SELECT * FROM questions WHERE code = ? ORDER BY id ASC").all(room.code) as Record<string, unknown>[];
	const questions = new Map(rows.map((r) => { const q = rowToQuestion(r); return [q.id, q] as const; }));
	const mine = guestId
		? new Map(
			(roomDb().prepare("SELECT a.* FROM answers a JOIN questions q ON q.id = a.question_id WHERE q.code = ? AND a.guest_id = ?").all(room.code, guestId) as Record<string, unknown>[])
				.map((a) => [Number(a.question_id), { letters: JSON.parse(String(a.letters)) as string[], text: a.text === null ? null : String(a.text), confidence: a.confidence === null ? null : Number(a.confidence), thinking: a.thinking === null ? null : String(a.thinking) }] as const),
		)
		: new Map();
	const transcript = buildGuestTranscript(room.code, room, guestId).map((e) => {
		if (e.t === "msg" || e.t === "thinking") return e;
		const q = e.questionId !== undefined ? questions.get(e.questionId) : undefined;
		if (!q) return null;
		return { t: "q", question: safeQuestion(q), myAnswer: mine.get(q.id) ?? null };
	}).filter((e) => e !== null);
	const answersCount = question ? answersFor(question.id).length : 0;
	return {
		code: room.code,
		title: record?.title ?? "Session",
		guests: guests.length,
		activeQuestionId: question?.id ?? null,
		answeredCount: answersCount,
		transcript,
	};
}

// ─── host state ────────────────────────────────────────────────────────────

export function hostState(code: string): Record<string, unknown> | null {
	const room = getRoomByCode(code);
	if (!room) return null;
	const question = syncRoomQuestion(room.code);
	const record = readChatRecord(room.chatId);
	const guests = listGuests(room.code);
	const answers = question ? answerViews(room.code, question.id) : [];
	const dist = (question?.payload.options ?? []).map((o) => {
		const pickers = answers.filter((a) => a.letters.includes(o.letter));
		return { letter: o.letter, label: o.label, count: pickers.length, names: pickers.map((p) => p.name) };
	});
	const confs = answers.map((a) => a.confidence).filter((c): c is number => typeof c === "number");
	const meanConfidence = confs.length ? Math.round((confs.reduce((s, c) => s + c, 0) / confs.length) * 10) / 10 : null;
	let reaction: string | null = null;
	if (question && answers.length > 0) {
		const signature = reactionSignature(answers);
		const r = roomDb().prepare("SELECT text FROM reactions WHERE question_id = ? AND signature = ?").get(question.id, signature) as { text?: string } | undefined;
		if (r?.text) reaction = r.text;
		else scheduleReaction(question, answers, signature);
		// keep the latest cached reaction visible while a new one computes
		if (!reaction) {
			const prev = roomDb().prepare("SELECT text FROM reactions WHERE question_id = ? ORDER BY created_at DESC LIMIT 1").get(question.id) as { text?: string } | undefined;
			if (prev?.text && answers.length === 1) reaction = null;
		}
	}
	return {
		code: room.code,
		chatId: room.chatId,
		title: record?.title ?? "Session",
		joinUrl: joinUrlFor(room.code),
		guests: guests.map((g) => ({ id: g.id, name: g.name })),
		answeredCount: answers.length,
		meanConfidence,
		reaction,
		question: question ? {
			...safeQuestion(question),
			explanation: question.payload.explanation === undefined ? null : cleanText(question.payload.explanation),
			correctLetters: question.payload.correctLetters ?? null,
			correctValues: question.payload.correctValues ?? null,
			revealed: question.revealed_at !== null,
			resolved: question.resolved_at !== null,
		} : null,
		distribution: dist,
		answers: answers.map((a) => ({ guestId: a.guestId, name: a.name, letters: a.letters, confidence: a.confidence, thinking: a.thinking, text: a.text, createdAt: a.createdAt })),
	};
}

/** Shared snapshot the WS broadcaster diffs and pushes. */
export function sharedSnapshot(code: string): Record<string, unknown> | null {
	const room = getRoomByCode(code);
	if (!room) return null;
	const q = syncRoomQuestion(room.code);
	const guests = listGuests(room.code).length;
	return {
		question: q ? safeQuestion(q) : null,
		revealed: q ? q.revealed_at !== null : false,
		answered: q ? answersFor(q.id).length : 0,
		guests,
	};
}

// ─── 24 h retention sweep ──────────────────────────────────────────────────
// Rooms are ephemeral: 24 h after the room's last activity (host turn or any
// guest action) every room-scoped row goes — rooms, guests, answers,
// questions, reactions — and the room's transcript entries inside the host
// chat record are redacted to an expired stub. The host's own lesson history
// (assistant text, questions, explanations) is NOT room-scoped and stays.
// The sweep runs once at server start and then hourly; each run appends one
// JSON line (timestamp + counts) to sweep.log. rooms.db is not backed up.

export interface SweepResult {
	timestamp: string;
	cutoff: string;
	retentionHours: number;
	deleted: { rooms: number; guests: number; answers: number; questions: number; reactions: number; transcripts: number };
}

function redactTranscriptEntries(chatId: string, code: string, toolCallIds: Set<string>): number {
	const file = chatFile(chatId);
	if (!file) return 0;
	let record: (ChatRecordLite & Record<string, unknown>) | null = null;
	try { record = JSON.parse(fs.readFileSync(file, "utf8")) as ChatRecordLite & Record<string, unknown>; } catch { return 0; }
	const messages = record?.messages;
	if (!Array.isArray(messages)) return 0;
	let redacted = 0;
	for (const raw of messages) {
		const m = raw as unknown as { role?: string; toolCallId?: unknown; details?: unknown };
		if (m.role !== "toolResult") continue;
		const det = m.details as { roomId?: unknown; expired?: boolean } | null | undefined;
		const belongs = (det && typeof det === "object" && det.roomId === code) || toolCallIds.has(String(m.toolCallId ?? ""));
		if (!belongs || (det && typeof det === "object" && det.expired === true)) continue;
		m.details = { roomId: code, expired: true };
		(m as unknown as { content: unknown }).content = [{ type: "text", text: JSON.stringify({ roomId: code, expired: true }) }];
		redacted++;
	}
	if (redacted > 0) {
		const tmp = `${file}.tmp-${process.pid}`;
		try {
			fs.writeFileSync(tmp, JSON.stringify(record, null, "	"));
			fs.renameSync(tmp, file);
		} catch (err) {
			try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
			console.error("[kuis2-sweep] transcript redaction failed:", err instanceof Error ? err.message : err);
		}
	}
	return redacted;
}

export function sweepExpiredRooms(now = Date.now()): SweepResult {
	const db = roomDb();
	const cutoff = now - roomRetentionMs();
	const expired = db.prepare("SELECT code, chat_id FROM rooms WHERE COALESCE(last_activity_at, created_at) < ?").all(cutoff) as { code: string; chat_id: string }[];
	const deleted = { rooms: 0, guests: 0, answers: 0, questions: 0, reactions: 0, transcripts: 0 };
	for (const room of expired) {
		const questions = db.prepare("SELECT id, tool_call_id FROM questions WHERE code = ?").all(room.code) as { id: number; tool_call_id: string }[];
		const calls = new Set(questions.map((q) => String(q.tool_call_id)));
		deleted.transcripts += redactTranscriptEntries(room.chat_id, room.code, calls);
		for (const q of questions) {
			deleted.answers += Number(db.prepare("DELETE FROM answers WHERE question_id = ?").run(q.id).changes);
			deleted.reactions += Number(db.prepare("DELETE FROM reactions WHERE question_id = ?").run(q.id).changes);
		}
		deleted.questions += Number(db.prepare("DELETE FROM questions WHERE code = ?").run(room.code).changes);
		deleted.guests += Number(db.prepare("DELETE FROM guests WHERE code = ?").run(room.code).changes);
		deleted.rooms += Number(db.prepare("DELETE FROM rooms WHERE code = ?").run(room.code).changes);
		// The audience flag dies with the room row: no joinable code left.
		db.prepare("UPDATE chats SET audience = 'solo' WHERE chat_id = ?").run(room.chat_id);
	}
	const result: SweepResult = {
		timestamp: new Date(now).toISOString(),
		cutoff: new Date(cutoff).toISOString(),
		retentionHours: ROOM_RETENTION_HOURS,
		deleted,
	};
	try {
		fs.appendFileSync(sweepLogPath(), JSON.stringify(result) + "\n");
	} catch (err) {
		console.error("[kuis2-sweep] could not write sweep.log:", err instanceof Error ? err.message : err);
	}
	return result;
}

let sweepTimer: ReturnType<typeof setInterval> | null = null;

/** Boot sweep + hourly sweep. Idempotent; timer is unref'd so it never holds a process open. */
export function startRoomSweep(intervalMs = 3600 * 1000): void {
	if (sweepTimer) return;
	try { sweepExpiredRooms(); } catch (err) { console.error("[kuis2-sweep] boot sweep failed:", err instanceof Error ? err.message : err); }
	sweepTimer = setInterval(() => {
		try { sweepExpiredRooms(); } catch (err) { console.error("[kuis2-sweep] sweep failed:", err instanceof Error ? err.message : err); }
	}, intervalMs);
	sweepTimer.unref?.();
}
