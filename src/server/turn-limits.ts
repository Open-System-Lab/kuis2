/**
 * Turn meter storage + counting (rooms.db `turn_meter`), prepaid credit ledger
 * (rooms.db `credit_ledger`) and the host's plan (rooms.ts hostEntitlement ←
 * src/core/plans.ts). One row per metered assistant reply (one giliran).
 * Counts only; limits and copy live in src/core/turn-limits.ts + plans.ts.
 *
 * Free quota is consumed first; once either free cap is reached, a turn spends
 * one prepaid credit (ledger -1) instead. Credits bypass both free caps.
 */
import { hostEntitlement, roomDb } from "./rooms.ts";
import { buildTurnUsage, weekStartMs, type TurnQuota } from "../core/turn-limits.ts";

export function recordTurn(hostId: string, chatId: string, now = Date.now()): void {
	try {
		roomDb().prepare("INSERT INTO turn_meter (host_id, chat_id, created_at) VALUES (?, ?, ?)").run(hostId, chatId, now);
	} catch (err) {
		console.error("[turn-meter] record failed:", err);
	}
}

export function hostCreditBalance(hostId: string): number {
	const row = roomDb().prepare("SELECT coalesce(sum(delta), 0) AS n FROM credit_ledger WHERE host_id = ?").get(hostId) as { n?: unknown } | undefined;
	const n = Number(row?.n ?? 0);
	return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Add prepaid turns to a host (pack purchase / manual grant). Returns the new balance.
 * A pack grant is keyed by its invoice ref — replaying the same ref is a no-op
 * (UNIQUE credit_ledger_pack_ref, see rooms.ts). */
export function grantCredits(hostId: string, amount: number, reason = "pack", ref = "", now = Date.now()): number {
	const delta = Math.floor(Number(amount));
	if (!Number.isFinite(delta) || delta <= 0) return hostCreditBalance(hostId);
	try {
		roomDb().prepare("INSERT INTO credit_ledger (host_id, delta, reason, ref, created_at) VALUES (?, ?, ?, ?, ?)").run(hostId, delta, reason, ref, now);
	} catch (err) {
		if (reason !== "pack") throw err;
		// Already granted for this invoice.
	}
	return hostCreditBalance(hostId);
}

/** Spend one credit if any remain; returns the new balance. */
export function consumeCredit(hostId: string, chatId: string, now = Date.now()): number {
	const balance = hostCreditBalance(hostId);
	if (balance <= 0) return 0;
	roomDb().prepare("INSERT INTO credit_ledger (host_id, delta, reason, ref, created_at) VALUES (?, -1, 'turn', ?, ?)").run(hostId, chatId, now);
	return balance - 1;
}

export function turnUsageFor(hostId: string, chatId: string, now = Date.now()): TurnQuota {
	const db = roomDb();
	const weekly = db
		.prepare("SELECT count(*) AS n FROM turn_meter WHERE host_id = ? AND created_at >= ?")
		.get(hostId, weekStartMs(now)) as { n?: unknown } | undefined;
	const session = db
		.prepare("SELECT count(*) AS n FROM turn_meter WHERE chat_id = ?")
		.get(chatId) as { n?: unknown } | undefined;
	// Paid plans carry unlimited (null) limits; free keeps 60/wk + 20/session.
	const { limits } = hostEntitlement(hostId, now);
	return buildTurnUsage(Number(weekly?.n ?? 0), Number(session?.n ?? 0), now, {
		weekly: limits.weekly,
		perSession: limits.perSession,
	}, hostCreditBalance(hostId));
}

/**
 * Meter one settled, user-visible assistant reply: free quota first (a
 * turn_meter row), then one prepaid credit once either free cap is reached.
 * Returns what paid for it ("free" | "credit") or null when neither was left.
 */
export function meterTurn(hostId: string, chatId: string, now = Date.now()): "free" | "credit" | null {
	const usage = turnUsageFor(hostId, chatId, now);
	const freeAvailable =
		(usage.weekly.limit === null || usage.weekly.used < usage.weekly.limit) &&
		(usage.session.limit === null || usage.session.used < usage.session.limit);
	if (freeAvailable) {
		recordTurn(hostId, chatId, now);
		return "free";
	}
	if (usage.credit > 0) {
		consumeCredit(hostId, chatId, now);
		return "credit";
	}
	return null;
}
