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
	resetLabel: "Monday 00:00 WIB",
} as const;

export type TurnLimitScope = "week" | "session";

export interface TurnQuota {
	weekly: { used: number; limit: number };
	session: { used: number; limit: number };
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

export function buildTurnUsage(weeklyUsed: number, sessionUsed: number, now: number): TurnQuota {
	const weekly = { used: weeklyUsed, limit: TURN_LIMITS.weekly };
	const session = { used: sessionUsed, limit: TURN_LIMITS.perSession };
	const blocked: TurnLimitScope | null =
		weeklyUsed >= TURN_LIMITS.weekly ? "week" : sessionUsed >= TURN_LIMITS.perSession ? "session" : null;
	return { weekly, session, blocked, resetsAt: weekResetsAt(now) };
}

/** Landing copy (login/signup) derived from the same config. */
export const FREE_PLAN_COPY =
	`Free plan: ${TURN_LIMITS.weekly} turns per week · ${TURN_LIMITS.perSession} per session. Weekly reset ${TURN_LIMITS.resetLabel}.`;

/** In-room upgrade wall copy with the live counters (60/60, 20/20). */
export function turnWallCopy(usage: TurnQuota): TurnWallCopy | null {
	if (!usage.blocked) return null;
	if (usage.blocked === "week") {
		return {
			title: `Weekly limit reached — ${usage.weekly.used}/${usage.weekly.limit}`,
			body: `Free plan: ${usage.weekly.used}/${usage.weekly.limit} turns this week. Resets ${TURN_LIMITS.resetLabel}.`,
		};
	}
	return {
		title: `Session limit reached — ${usage.session.used}/${usage.session.limit}`,
		body: `Free plan: ${usage.session.used}/${usage.session.limit} turns in this session. Start a new session to keep going.`,
	};
}

/** Machine-readable refusal message for the 402 turn_limit envelope. */
export function turnLimitError(usage: TurnQuota): string {
	return usage.blocked === "week"
		? `Weekly free limit reached (${usage.weekly.used}/${usage.weekly.limit} turns). Resets ${TURN_LIMITS.resetLabel}.`
		: `Session free limit reached (${usage.session.used}/${usage.session.limit} turns). Start a new session to continue.`;
}

/** ONE turn = ONE user-visible assistant reply: a persisted assistant message with text. */
export function hasVisibleAssistantReply(messages: readonly { role?: unknown; content?: unknown }[]): boolean {
	return messages.some((message) => {
		if (message.role !== "assistant") return false;
		const content = message.content;
		if (typeof content === "string") return content.trim().length > 0;
		if (!Array.isArray(content)) return false;
		return content.some(
			(part) =>
				!!part &&
				typeof part === "object" &&
				(part as { type?: unknown }).type === "text" &&
				typeof (part as { text?: unknown }).text === "string" &&
				(part as { text: string }).text.trim().length > 0,
		);
	});
}
