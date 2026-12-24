/**
 * /admin v1 metrics — first-party, read-only, server-side queries only over
 * the app's own SQLite (rooms.db) + chat JSON files. No guest PII: counts and
 * averages only (no guest names, no answers/thinking text). The per-host
 * usage rows show host account emails to the admin operator only.
 * Money renders null → "—" until DOKU billing is configured.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import { roomDb, hostEntitlement, hostById, isAdminEmail } from "./rooms.ts";
import { dokuConfig, dokuReady } from "./billing.ts";
import { buildTurnUsage, TURN_LIMITS, turnUsageRow, weekStartMs } from "../core/turn-limits.ts";
import { hostCreditBalance } from "./turn-limits.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const TZ_MS = TURN_LIMITS.tzOffsetMinutes * 60 * 1000;
const LIVE_WINDOW_MS = 2 * 60 * 60 * 1000;

export function isAdminHost(hostId: string | null): boolean {
	if (!hostId) return false;
	if (hostId === "breakglass") return true;
	if (hostEntitlement(hostId).role === "admin") return true;
	const host = hostById(hostId);
	return !!host && isAdminEmail(host.email);
}

/** WIB calendar day key (UTC+7, same clock as the weekly turn reset). */
function dayKey(ms: number): string {
	return new Date(ms + TZ_MS).toISOString().slice(0, 10);
}

/** Last `n` WIB days, oldest first, ending today. */
function lastDays(now: number, n: number): string[] {
	const out: string[] = [];
	for (let i = n - 1; i >= 0; i--) out.push(dayKey(now - i * DAY_MS));
	return out;
}

function num(v: unknown): number {
	const n = Number(v ?? 0);
	return Number.isFinite(n) ? n : 0;
}

/** Daily counts from rows `{created_at}` bucketed into the last `days` WIB days. */
function bucketByDay(rows: { created_at: unknown }[], now: number, days: number): { day: string; n: number }[] {
	const keys = lastDays(now, days);
	const map = new Map(keys.map((k) => [k, 0]));
	for (const r of rows) {
		const k = dayKey(num(r.created_at));
		if (map.has(k)) map.set(k, (map.get(k) ?? 0) + 1);
	}
	return keys.map((day) => ({ day, n: map.get(day) ?? 0 }));
}

// env-overridable estimate; defaults approximate a cheap-tier model on 9router.
const rateIn = Number(process.env.KUIS2_AI_USD_PER_MTOK_IN) > 0 ? Number(process.env.KUIS2_AI_USD_PER_MTOK_IN) : 0.15;
const rateOut = Number(process.env.KUIS2_AI_USD_PER_MTOK_OUT) > 0 ? Number(process.env.KUIS2_AI_USD_PER_MTOK_OUT) : 0.6;
const usdIdr = Number(process.env.KUIS2_USD_IDR) > 0 ? Number(process.env.KUIS2_USD_IDR) : 16000;

interface DayTokens { input: number; output: number; turns: number }

/** Token totals per WIB day from chat JSON `turns[].steps[]` (files carry usage, not rooms.db). */
function chatTokensByDay(now: number, keys: string[]): Map<string, DayTokens> {
	const map = new Map(keys.map((k) => [k, { input: 0, output: 0, turns: 0 }]));
	const cutoff = now - (keys.length + 1) * DAY_MS;
	let files: string[] = [];
	try { files = fs.readdirSync(/* turbopackIgnore: true */ PATHS.chats).filter((f) => f.endsWith(".json")); } catch { return map; }
	for (const f of files) {
		let rec: { turns?: { at?: string; steps?: { inputTokens?: number; outputTokens?: number }[] }[] };
		try { rec = JSON.parse(fs.readFileSync(path.join(PATHS.chats, f), "utf8")); } catch { continue; }
		for (const t of rec.turns ?? []) {
			const ms = Date.parse(t.at ?? "");
			if (!Number.isFinite(ms) || ms < cutoff || ms > now) continue;
			const b = map.get(dayKey(ms));
			if (!b) continue;
			b.turns += 1;
			for (const s of t.steps ?? []) {
				b.input += num(s.inputTokens);
				b.output += num(s.outputTokens);
			}
		}
	}
	return map;
}

export interface AdminMetrics {
	now: number;
	growth: {
		signups7: number;
		signups30: number;
		totalHosts: number;
		roomsPerDay: { day: string; n: number }[];
		liveSessions: number;
	};
	engagement: {
		weeklyTurnsUsed: number;
		weeklyCapPerHost: number;
		weeklyCapacity: number | null;
		hostsNearWall: number;
		sessionsAtSessionCap: number;
		avgRoomSize: number | null;
		avgAnswersPerQuestion: number | null;
		rooms24h: number;
		questions24h: number;
	};
	money: {
		live: boolean;
		creditsSold: number | null;
		revenueIdr: number | null;
		redeemedHosts: number | null;
		packs: { plan: string; n: number; idr: number }[] | null;
		webhookOk: number | null;
		webhookFail: number | null;
	};
	/** One row per host: the weekly-count sentence the host sees, built by
	 *  turnUsageRow so pill and dashboard cannot drift. Paid unlimited rows
	 *  carry no free-cap numbers (null until credit packs emit a balance). */
	hostsUsage: { id: string; label: string; row: string | null }[];
	cost: {
		turnsPerDay: { day: string; n: number }[];
		tokensPerDay: { day: string; input: number; output: number; chatTurns: number }[];
		spendTodayUsd: number;
		revenueTodayUsd: number | null;
		marginTodayUsd: number | null;
		revenue30Usd: number | null;
		spend30Usd: number;
		margin30Usd: number | null;
		rateIn: number;
		rateOut: number;
		usdIdr: number;
	};
}

export function adminMetrics(now = Date.now()): AdminMetrics {
	const db = roomDb();
	const day = DAY_MS;

	// ── Growth ────────────────────────────────────────────────────────────
	const signups7 = num((db.prepare("SELECT count(*) AS n FROM hosts WHERE created_at >= ?").get(now - 7 * day) as { n?: unknown })?.n);
	const signups30 = num((db.prepare("SELECT count(*) AS n FROM hosts WHERE created_at >= ?").get(now - 30 * day) as { n?: unknown })?.n);
	const totalHosts = num((db.prepare("SELECT count(*) AS n FROM hosts WHERE status = 'active'").get() as { n?: unknown })?.n);
	const roomRows = db.prepare("SELECT created_at FROM chats WHERE created_at >= ?").all(now - 30 * day) as { created_at: unknown }[];
	const roomsPerDay = bucketByDay(roomRows, now, 7);
	const liveSessions = num((db.prepare("SELECT count(*) AS n FROM rooms WHERE last_activity_at >= ?").get(now - LIVE_WINDOW_MS) as { n?: unknown })?.n);

	// ── Engagement ────────────────────────────────────────────────────────
	const weekStart = weekStartMs(now);
	const weeklyTurnsUsed = num((db.prepare("SELECT count(*) AS n FROM turn_meter WHERE created_at >= ?").get(weekStart) as { n?: unknown })?.n);
	const today24 = now - day;
	const rooms24h = num((db.prepare("SELECT count(*) AS n FROM rooms WHERE created_at >= ?").get(today24) as { n?: unknown })?.n);
	const questions24h = num((db.prepare("SELECT count(*) AS n FROM questions WHERE created_at >= ?").get(today24) as { n?: unknown })?.n);
	// Guest accounts are not plan-metered (only hostId rows hit the wall).
	const meteredHosts = num((db.prepare("SELECT count(DISTINCT host_id) AS n FROM turn_meter WHERE host_id <> 'breakglass'").get() as { n?: unknown })?.n);
	const weeklyCapacity = meteredHosts > 0 ? meteredHosts * TURN_LIMITS.weekly : null;
	const nearWall = TURN_LIMITS.weekly - Math.max(1, Math.round(TURN_LIMITS.weekly * 0.2));
	const hostsNearWall = num((db.prepare("SELECT count(*) AS n FROM (SELECT host_id FROM turn_meter WHERE created_at >= ? GROUP BY host_id HAVING count(*) >= ?)").get(weekStart, nearWall) as { n?: unknown })?.n);
	const sessionsAtSessionCap = num((db.prepare("SELECT count(*) AS n FROM (SELECT chat_id FROM turn_meter GROUP BY chat_id HAVING count(*) >= ?)").get(TURN_LIMITS.perSession) as { n?: unknown })?.n);
	const avgRoomSizeRaw = (db.prepare("SELECT avg(c) AS a FROM (SELECT count(g.id) AS c FROM rooms r LEFT JOIN guests g ON g.code = r.code GROUP BY r.code)").get() as { a?: unknown })?.a;
	const avgAnswersRaw = (db.prepare("SELECT avg(c) AS a FROM (SELECT count(a.guest_id) AS c FROM questions q LEFT JOIN answers a ON a.question_id = q.id GROUP BY q.id)").get() as { a?: unknown })?.a;
	const avgRoomSize = avgRoomSizeRaw === null || avgRoomSizeRaw === undefined ? null : Number(avgRoomSizeRaw);
	const avgAnswersPerQuestion = avgAnswersRaw === null || avgAnswersRaw === undefined ? null : Number(avgAnswersRaw);

	// ── Money (— until billing live) ──────────────────────────────────────
	const live = dokuReady(dokuConfig());
	let money: AdminMetrics["money"] = { live, creditsSold: null, revenueIdr: null, redeemedHosts: null, packs: null, webhookOk: null, webhookFail: null };
	let revenue30Idr = 0;
	let revenueTodayIdr = 0;
	if (live) {
		const paidAll = db.prepare("SELECT count(*) AS n, coalesce(sum(amount), 0) AS idr FROM invoices WHERE status = 'paid'").get() as { n?: unknown; idr?: unknown };
		const packs = (db.prepare("SELECT plan, count(*) AS n, coalesce(sum(amount), 0) AS idr FROM invoices WHERE status = 'paid' GROUP BY plan ORDER BY n DESC").all() as { plan: unknown; n?: unknown; idr?: unknown }[])
			.map((r) => ({ plan: String(r.plan), n: num(r.n), idr: num(r.idr) }));
		const redeemedHosts = num((db.prepare("SELECT count(*) AS n FROM hosts WHERE plan <> 'free' AND (plan_until IS NULL OR plan_until > ?)").get(now) as { n?: unknown })?.n);
		// Webhook outcomes are logged in billing_events (see src/server/billing.ts); older rows count paid invoices as success.
		let webhookOk = num(paidAll.n);
		let webhookFail = 0;
		try {
			const ev = db.prepare("SELECT sum(CASE WHEN granted = 1 THEN 1 ELSE 0 END) AS ok, sum(CASE WHEN granted = 0 THEN 1 ELSE 0 END) AS fail FROM billing_events").get() as { ok?: unknown; fail?: unknown } | undefined;
			if (ev && (num(ev.ok) + num(ev.fail)) > 0) { webhookOk = num(ev.ok); webhookFail = num(ev.fail); }
		} catch { /* table absent before migration */ }
		revenue30Idr = num((db.prepare("SELECT coalesce(sum(amount), 0) AS idr FROM invoices WHERE status = 'paid' AND paid_at >= ?").get(now - 30 * day) as { idr?: unknown })?.idr);
		const todayStart = now - (now + TZ_MS) % day;
		revenueTodayIdr = num((db.prepare("SELECT coalesce(sum(amount), 0) AS idr FROM invoices WHERE status = 'paid' AND paid_at >= ?").get(todayStart) as { idr?: unknown })?.idr);
		money = { live, creditsSold: num(paidAll.n), revenueIdr: num(paidAll.idr), redeemedHosts, packs, webhookOk, webhookFail };
	}

	// ── Cost ──────────────────────────────────────────────────────────────
	const turnMeterRows = db.prepare("SELECT created_at FROM turn_meter WHERE created_at >= ?").all(now - 7 * day) as { created_at: unknown }[];
	const turnsPerDay = bucketByDay(turnMeterRows, now, 7);
	const keys = lastDays(now, 30);
	const tokens = chatTokensByDay(now, keys);
	let spend30Usd = 0;
	for (const k of keys) {
		const b = tokens.get(k)!;
		spend30Usd += (b.input / 1e6) * rateIn + (b.output / 1e6) * rateOut;
	}
	const todayTokens = tokens.get(dayKey(now)) ?? { input: 0, output: 0, turns: 0 };
	const spendTodayUsd = (todayTokens.input / 1e6) * rateIn + (todayTokens.output / 1e6) * rateOut;
	const tokensPerDay = lastDays(now, 7).map((k) => {
		const b = tokens.get(k)!;
		return { day: k, input: b.input, output: b.output, chatTurns: b.turns };
	});
	const revenueTodayUsd = live ? revenueTodayIdr / usdIdr : null;
	const revenue30Usd = live ? revenue30Idr / usdIdr : null;

	// ── Per-host weekly usage row ─────────────────────────────────────────
	const hostRows = db.prepare(
		"SELECT h.id AS id, coalesce(nullif(h.email, ''), h.id) AS label, count(t.id) AS n FROM hosts h LEFT JOIN turn_meter t ON t.host_id = h.id AND t.created_at >= ? WHERE h.status = 'active' GROUP BY h.id ORDER BY n DESC, label LIMIT 200",
	).all(weekStart) as { id?: unknown; label?: unknown; n?: unknown }[];
	const hostsUsage = hostRows.map((r) => {
		const id = String(r.id ?? "");
		const ent = hostEntitlement(id, now);
		const usage = buildTurnUsage(num(r.n), 0, now, ent.limits, hostCreditBalance(id));
		return { id, label: String(r.label ?? id), row: turnUsageRow(usage) };
	});

	return {
		now,
		growth: { signups7, signups30, totalHosts, roomsPerDay, liveSessions },
		engagement: {
			weeklyTurnsUsed, weeklyCapPerHost: TURN_LIMITS.weekly, weeklyCapacity,
			hostsNearWall, sessionsAtSessionCap, avgRoomSize, avgAnswersPerQuestion, rooms24h, questions24h,
		},
		money,
		hostsUsage,
		cost: {
			turnsPerDay, tokensPerDay, spendTodayUsd,
			revenueTodayUsd,
			marginTodayUsd: revenueTodayUsd === null ? null : revenueTodayUsd - spendTodayUsd,
			revenue30Usd,
			spend30Usd,
			margin30Usd: revenue30Usd === null ? null : revenue30Usd - spend30Usd,
			rateIn, rateOut, usdIdr,
		},
	};
}
