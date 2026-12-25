/**
 * ONE source of truth for the free-plan turn meter: weekly cap, per-session
 * cap and the weekly reset (Monday 00:00 WIB). The server gate, the landing
 * copy (/login, /signup, /api/limits) and the in-room upgrade wall all read
 * these numbers — never hardcode 60 or 20 anywhere else.
 */
export const TURN_LIMITS = {
	weekly: 60,
	perSession: 20,
	// Weekly reset is Monday 00:00 WIB (UTC+7, no DST).
	tzOffsetMinutes: 7 * 60,
	resetLabel: "Senin 00:00 WIB",
} as const;

export type TurnLimitScope = "week" | "session";

/** Per-plan limits: `null` = unlimited (paid plans; see src/core/plans.ts). */
export interface TurnLimitConfig {
	weekly: number | null;
	perSession: number | null;
}

export interface TurnQuota {
	weekly: { used: number; limit: number | null };
	session: { used: number; limit: number | null };
	/** Remaining prepaid turns for the host (credit ledger balance, >= 0). */
	credit: number;
	blocked: TurnLimitScope | null;
	resetsAt: number;
}

export interface TurnWallCopy {
	title: string;
	body: string;
}

const MINUTE_MS = 60_000;
const WEEK_MS = 7 * 24 * 60 * MINUTE_MS;

/** UTC epoch ms of the Monday 00:00 WIB that opened the week containing `now`. */
export function weekStartMs(now: number): number {
	const offset = TURN_LIMITS.tzOffsetMinutes * MINUTE_MS;
	const shifted = new Date(now + offset);
	const daysSinceMonday = (shifted.getUTCDay() + 6) % 7;
	return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() - daysSinceMonday) - offset;
}

/** UTC epoch ms of the next weekly reset (Monday 00:00 WIB). */
export function weekResetsAt(now: number): number {
	return weekStartMs(now) + WEEK_MS;
}

export function buildTurnUsage(
	weeklyUsed: number,
	sessionUsed: number,
	now: number,
	limits: TurnLimitConfig = TURN_LIMITS,
	credit = 0,
): TurnQuota {
	const weekly = { used: weeklyUsed, limit: limits.weekly };
	const session = { used: sessionUsed, limit: limits.perSession };
	const balance = typeof credit === "number" && Number.isFinite(credit) && credit > 0 ? Math.floor(credit) : 0;
	const blockedFree: TurnLimitScope | null =
		limits.weekly !== null && weeklyUsed >= limits.weekly
			? "week"
			: limits.perSession !== null && sessionUsed >= limits.perSession
				? "session"
				: null;
	// Prepaid credits bypass both free caps: a positive balance never blocks.
	const blocked = balance > 0 ? null : blockedFree;
	return { weekly, session, credit: balance, blocked, resetsAt: weekResetsAt(now) };
}

/** Landing copy (login/signup) derived from the same config. */
export const FREE_PLAN_COPY =
	`Gratis: ${TURN_LIMITS.weekly} giliran AI/minggu · ${TURN_LIMITS.perSession} per sesi. Reset ${TURN_LIMITS.resetLabel}.`;

/** Marketing §2 writes the reset as "Senin, 00.00 WIB"; derived from resetLabel. */
const RESET_COPY = TURN_LIMITS.resetLabel.replace(/^(\S+) (\d{2}):(\d{2})/, "$1, $2.$3");

/** In-room turn wall copy with the live counters (60/60, 20/20) — marketing
 * §2 (t_f27847c4/paket-copy-v2-nosekolah.md). */
export function turnWallCopy(usage: TurnQuota): TurnWallCopy | null {
	if (!usage.blocked) return null;
	if (usage.blocked === "week") {
		return {
			title: `Kuota minggu ini habis (${usage.weekly.used}/${usage.weekly.limit} giliran AI)`,
			body: `Kembali ${RESET_COPY} — atau isi kredit untuk lanjut sekarang.`,
		};
	}
	return {
		title: `Sesi ini sudah ${usage.session.used}/${usage.session.limit} giliran`,
		body: "Mulai sesi baru, atau isi kredit.",
	};
}

/** Prepaid credit balance carried on the /api/limits?chatId= payload (usage.credit). */
export type TurnCredit = number | null | undefined;

export interface TurnPillModel {
	/** Full label, ≥640 px: 'Sesi 7/20 · Pekan 23/60' (or 'Kredit 97 giliran'). */
	text: string;
	/** Phone label (<640 px) so the pill never wraps next to the room code. */
	compact: string;
	ariaLabel: string;
	tone: "normal" | "amber" | "red";
}

function positiveCredit(credit: unknown): number {
	return typeof credit === "number" && Number.isFinite(credit) && credit > 0 ? Math.floor(credit) : 0;
}

/**
 * Host header pill: free caps (amber ≥80 % of either, red at blocked) or,
 * when credits > 0, the balance alone — credits bypass the free caps, so the
 * caps drop. Null when the payload carries neither (paid unlimited, no credit).
 */
export function turnPillModel(usage: TurnQuota, credit: TurnCredit = usage.credit): TurnPillModel | null {
	const c = positiveCredit(credit);
	if (c > 0) {
		const text = `Kredit ${c} giliran`;
		return { text, compact: `Kredit ${c}`, ariaLabel: text, tone: "normal" };
	}
	const { session, weekly } = usage;
	if (weekly.limit === null || session.limit === null) return null;
	const near = weekly.used / weekly.limit >= 0.8 || session.used / session.limit >= 0.8;
	return {
		text: `Sesi ${session.used}/${session.limit} · Pekan ${weekly.used}/${weekly.limit}`,
		compact: `${session.used}/${session.limit}·${weekly.used}/${weekly.limit}`,
		ariaLabel: `${session.used} dari ${session.limit} giliran AI di sesi ini · ${weekly.used} dari ${weekly.limit} giliran AI pekan ini · reset ${TURN_LIMITS.resetLabel}`,
		tone: usage.blocked ? "red" : near ? "amber" : "normal",
	};
}

/** Dashboard row per host: '23/60 giliran AI minggu ini · reset Senin 00:00 WIB'
 * plus ' · Kredit: N giliran' when a positive balance is present. */
export function turnUsageRow(usage: TurnQuota, credit: TurnCredit = usage.credit): string | null {
	const c = positiveCredit(credit);
	const parts: string[] = [];
	if (usage.weekly.limit !== null) {
		parts.push(`${usage.weekly.used}/${usage.weekly.limit} giliran AI minggu ini · reset ${TURN_LIMITS.resetLabel}`);
	}
	if (c > 0) parts.push(`Kredit: ${c} giliran`);
	return parts.length ? parts.join(" · ") : null;
}

/** Machine-readable refusal message for the 402 turn_limit envelope. */
export function turnLimitError(usage: TurnQuota): string {
	return usage.blocked === "week"
		? `Kuota minggu ini habis (${usage.weekly.used}/${usage.weekly.limit} giliran AI). Kembali ${RESET_COPY} — atau isi kredit untuk lanjut sekarang.`
		: `Sesi ini sudah ${usage.session.used}/${usage.session.limit} giliran. Mulai sesi baru, atau isi kredit.`;
}

/** ONE turn = ONE user-visible assistant reply: any persisted assistant
 * message for the turn (text, tool-call card or question pose all render in
 * the transcript). A turn that fails before any assistant output is not metered. */
export function hasVisibleAssistantReply(messages: readonly { role?: unknown; content?: unknown }[]): boolean {
	return messages.some((message) => {
		if (message.role !== "assistant") return false;
		const content = message.content;
		if (typeof content === "string") return content.trim().length > 0;
		return Array.isArray(content) && content.length > 0;
	});
}
