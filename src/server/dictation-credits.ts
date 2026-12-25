/**
 * Dictation metering against the host's prepaid credit ledger
 * (rooms.db `credit_ledger`, reason 'dictation'). Rules live in
 * src/core/dictation-billing.ts. Free text quota is never used for audio.
 *
 * ponytail: the streaming recorder reports its measured duration; the server
 * bounds one recording to the session cap and the balance allowance it handed
 * out, and a replay of the same ref never charges twice. Upgrade path if
 * audio abuse shows up: proxy/count seconds server-side.
 */
import { roomDb } from "./rooms.ts";
import { hostCreditBalance } from "./turn-limits.ts";
import { dictationAllowanceMs, dictationCreditsForMs } from "../core/dictation-billing.ts";

export interface DictationCharge {
	/** Credits actually debited (0 when nothing was due or already charged). */
	credits: number;
	/** Remaining credit balance after this charge. */
	balance: number;
}

/** Balance and the longest recording it allows (0 = wall, no dictation). */
export function dictationAllowance(hostId: string): { balance: number; allowanceMs: number } {
	const balance = hostCreditBalance(hostId);
	return { balance, allowanceMs: dictationAllowanceMs(balance) };
}

/** Debit one finished recording. Idempotent per `ref` (a retry returns the
 * original charge), never debits below zero. */
export function chargeDictation(hostId: string, ref: string, ms: number, now = Date.now()): DictationCharge {
	const balance = hostCreditBalance(hostId);
	const key = typeof ref === "string" ? ref.trim() : "";
	if (!key || key.length > 128) return { credits: 0, balance };
	const prior = roomDb()
		.prepare("SELECT delta FROM credit_ledger WHERE host_id = ? AND reason = 'dictation' AND ref = ?")
		.get(hostId, key) as { delta?: unknown } | undefined;
	if (prior) return { credits: Math.max(0, -Number(prior.delta ?? 0)), balance };
	const requested = dictationCreditsForMs(ms);
	if (requested <= 0 || balance <= 0) return { credits: 0, balance };
	const credits = Math.min(requested, balance);
	roomDb()
		.prepare("INSERT INTO credit_ledger (host_id, delta, reason, ref, created_at) VALUES (?, ?, 'dictation', ?, ?)")
		.run(hostId, -credits, key, now);
	return { credits, balance: balance - credits };
}
