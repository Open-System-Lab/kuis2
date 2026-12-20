/**
 * Turn meter storage + counting (rooms.db `turn_meter`), gated by the host's
 * plan (rooms.ts hostEntitlement ← src/core/plans.ts). One row per metered
 * assistant reply (one giliran). Counts only; limits and copy live in
 * src/core/turn-limits.ts + src/core/plans.ts.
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
	});
}
