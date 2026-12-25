import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
	FREE_PLAN_COPY,
	TURN_LIMITS,
	buildTurnUsage,
	hasVisibleAssistantReply,
	turnLimitError,
	turnPillModel,
	turnUsageRow,
	turnWallCopy,
	weekResetsAt,
	weekStartMs,
} from "../src/core/turn-limits.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-turn-limits-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");
const { grantCredits, hostCreditBalance, meterTurn, recordTurn, turnUsageFor } = await import("../src/server/turn-limits.ts");
const { roomDb } = await import("../src/server/rooms.ts");

const DAY = 24 * 60 * 60 * 1000;

test("single config: 60/week, 20/session, Monday 00:00 WIB reset", () => {
	assert.equal(TURN_LIMITS.weekly, 60);
	assert.equal(TURN_LIMITS.perSession, 20);
	assert.equal(TURN_LIMITS.resetLabel, "Senin 00:00 WIB");
	assert.match(FREE_PLAN_COPY, /60 giliran AI\/minggu · 20 per sesi/);
	assert.match(FREE_PLAN_COPY, /Senin 00:00 WIB/);
});

test("week starts Monday 00:00 WIB (Sunday 17:00 UTC)", () => {
	const monday0000Wib = Date.parse("2026-12-20T17:00:00Z"); // Mon 2026-12-21 00:00 WIB
	assert.equal(new Date(monday0000Wib).getUTCDay(), 0);
	assert.equal(weekStartMs(monday0000Wib), monday0000Wib);
	assert.equal(weekResetsAt(monday0000Wib), monday0000Wib + 7 * DAY);
	// One ms earlier is still the previous week.
	assert.equal(weekStartMs(monday0000Wib - 1), monday0000Wib - 7 * DAY);
	// Saturday 2026-12-19 12:00 UTC belongs to the week starting Sun 13 Dec 17:00 UTC.
	const sat = Date.parse("2026-12-19T12:00:00Z");
	assert.equal(weekStartMs(sat), Date.parse("2026-12-13T17:00:00Z"));
	assert.equal(weekResetsAt(sat), Date.parse("2026-12-20T17:00:00Z"));
});

test("usage + wall copy carry the config numbers (60/60, 20/20)", () => {
	const ok = buildTurnUsage(59, 19, 0);
	assert.equal(ok.blocked, null);
	assert.equal(turnWallCopy(ok), null);

	const week = buildTurnUsage(60, 3, 0);
	assert.equal(week.blocked, "week");
	const weekWall = turnWallCopy(week);
	assert.ok(weekWall);
	assert.match(weekWall!.title, /60\/60/);
	assert.match(turnLimitError(week), /60\/60/);

	const session = buildTurnUsage(59, 20, 0);
	assert.equal(session.blocked, "session");
	const sessionWall = turnWallCopy(session);
	assert.ok(sessionWall);
	assert.match(sessionWall!.title, /20\/20/);
	assert.match(turnLimitError(session), /20\/20/);
});

test("one turn = one user-visible assistant reply", () => {
	assert.equal(hasVisibleAssistantReply([{ role: "assistant", content: [{ type: "text", text: "Halo" }] }]), true);
	assert.equal(hasVisibleAssistantReply([{ role: "assistant", content: "Halo" }]), true);
	// A bare tool call / posed question renders as a card — still one reply.
	assert.equal(hasVisibleAssistantReply([{ role: "assistant", content: [{ type: "toolCall", id: "c1", name: "probe" }] }]), true);
	assert.equal(hasVisibleAssistantReply([{ role: "assistant", content: "   " }]), false);
	assert.equal(hasVisibleAssistantReply([{ role: "assistant", content: [] }]), false);
	assert.equal(hasVisibleAssistantReply([{ role: "user", content: [{ type: "text", text: "hi" }] }]), false);
	assert.equal(hasVisibleAssistantReply([]), false);
});

test("meter counts per host/week and per chat; week rolls over at Monday 00:00 WIB", () => {
	const now = Date.parse("2026-12-19T12:00:00Z"); // Sat in week of Mon 14 Dec WIB
	recordTurn("host_a", "chat_1", now - 1000);
	recordTurn("host_a", "chat_1", now - 500);
	recordTurn("host_a", "chat_2", now - 100);
	recordTurn("host_b", "chat_3", now - 50);
	// Previous week (before Sun 13 Dec 17:00 UTC) does not count.
	recordTurn("host_a", "chat_1", Date.parse("2026-12-13T16:59:59Z"));

	const a1 = turnUsageFor("host_a", "chat_1", now);
	assert.deepEqual(a1.weekly, { used: 3, limit: 60 });
	assert.deepEqual(a1.session, { used: 3, limit: 20 }); // session cap spans the session, not the week
	assert.equal(a1.blocked, null);

	const b3 = turnUsageFor("host_b", "chat_3", now);
	assert.equal(b3.weekly.used, 1);
	assert.equal(b3.session.used, 1);

	// Same rows count in the new week once Monday 00:00 WIB passes.
	const nextWeek = Date.parse("2026-12-20T17:00:00Z");
	assert.equal(turnUsageFor("host_a", "chat_1", nextWeek).weekly.used, 0);
	assert.equal(turnUsageFor("host_a", "chat_1", nextWeek).session.used, 3);

	// 20 in one session blocks session; 60 in the week blocks week.
	for (let i = 0; i < 20; i++) recordTurn("host_c", "chat_c1", now + i);
	assert.equal(turnUsageFor("host_c", "chat_c1", now + 100).blocked, "session");
	for (let i = 0; i < 40; i++) recordTurn("host_c", "chat_c2", now + 1000 + i);
	const c2 = turnUsageFor("host_c", "chat_c2", now + 2000);
	assert.equal(c2.weekly.used, 60);
	assert.equal(c2.session.used, 40);
	assert.equal(c2.blocked, "week");
});

test("host pill: free caps, amber >=80%, red at blocked, credit drops caps", () => {
	const ok = turnPillModel(buildTurnUsage(23, 7, 0));
	assert.ok(ok);
	assert.equal(ok!.text, "Sesi 7/20 · Pekan 23/60");
	assert.equal(ok!.tone, "normal");
	assert.equal(ok!.ariaLabel, "7 dari 20 giliran AI di sesi ini · 23 dari 60 giliran AI pekan ini · reset Senin 00:00 WIB");

	// >= 80% of EITHER cap turns amber (session 16/20, weekly 48/60).
	assert.equal(turnPillModel(buildTurnUsage(48, 7, 0))!.tone, "amber");
	assert.equal(turnPillModel(buildTurnUsage(23, 16, 0))!.tone, "amber");
	assert.equal(turnPillModel(buildTurnUsage(47, 15, 0))!.tone, "normal");

	// Blocked (cap reached) is red, and the numbers are still printed.
	const red = turnPillModel(buildTurnUsage(60, 7, 0))!;
	assert.equal(red.tone, "red");
	assert.equal(red.text, "Sesi 7/20 · Pekan 60/60");

	// Paid credit > 0: balance alone, caps drop, no amber/red.
	const credit = turnPillModel(buildTurnUsage(60, 20, 0), 97)!;
	assert.equal(credit.text, "Kredit 97 giliran");
	// Phone compact drops "giliran" so the pill clears the 360px header.
	assert.equal(credit.compact, "Kredit 97");
	assert.equal(credit.ariaLabel, "Kredit 97 giliran");
	assert.equal(credit.tone, "normal");

	// Paid unlimited with no credit → nothing to print.
	const unlimited = buildTurnUsage(3, 1, 0, { weekly: null, perSession: null });
	assert.equal(turnPillModel(unlimited), null);
	assert.equal(turnPillModel(unlimited, 0), null);
});

test("dashboard row: weekly sentence + reset; credit appended when positive", () => {
	const free = turnUsageRow(buildTurnUsage(23, 7, 0));
	assert.equal(free, "23/60 giliran AI minggu ini · reset Senin 00:00 WIB");
	const withCredit = turnUsageRow(buildTurnUsage(23, 7, 0), 97);
	assert.equal(withCredit, "23/60 giliran AI minggu ini · reset Senin 00:00 WIB · Kredit: 97 giliran");
	const unlimited = buildTurnUsage(3, 1, 0, { weekly: null, perSession: null });
	assert.equal(turnUsageRow(unlimited), null);
	assert.equal(turnUsageRow(unlimited, 12), "Kredit: 12 giliran");
});

test("credit ledger: additive balance, emitted in usage.credit, suppresses blocked, shows in pill/admin row", () => {
	const now = Date.parse("2026-12-19T12:00:00Z");
	assert.equal(hostCreditBalance("host_credit_a"), 0);
	assert.equal(grantCredits("host_credit_a", 0), 0);
	assert.equal(grantCredits("host_credit_a", -5), 0);
	assert.equal(grantCredits("host_credit_a", 100, "pack", "OM-TEST-1", now), 100);
	assert.equal(grantCredits("host_credit_a", 300, "pack", "OM-TEST-2", now), 400);
	assert.equal(hostCreditBalance("host_credit_a"), 400);

	// Free caps reached, but a positive credit balance keeps blocked null + pill/row on Kredit.
	for (let i = 0; i < 20; i++) recordTurn("host_credit_a", "chat_credit_a", now + i);
	const usage = turnUsageFor("host_credit_a", "chat_credit_a", now + 100);
	assert.equal(usage.credit, 400);
	assert.equal(usage.blocked, null);
	assert.equal(usage.session.used, 20);
	const pill = turnPillModel(usage);
	assert.equal(pill?.text, "Kredit 400 giliran");
	assert.equal(pill?.tone, "normal");
	assert.match(turnUsageRow(usage) ?? "", /Kredit: 400 giliran/);
});

test("turn gate meters free quota first, then spends credits past the 20/session and 60/week caps", () => {
	const now = Date.parse("2026-12-19T12:00:00Z");
	grantCredits("host_credit_b", 2, "pack", "OM-TEST-3", now);
	for (let i = 0; i < 19; i++) assert.equal(meterTurn("host_credit_b", "chat_credit_b", now + i), "free");
	assert.equal(hostCreditBalance("host_credit_b"), 2);
	// 20th free turn fills the session cap; credit untouched.
	assert.equal(meterTurn("host_credit_b", "chat_credit_b", now + 19), "free");
	assert.equal(hostCreditBalance("host_credit_b"), 2);
	assert.equal(turnUsageFor("host_credit_b", "chat_credit_b", now + 20).session.used, 20);
	// Past the cap: credits pay, free counters do not grow.
	assert.equal(meterTurn("host_credit_b", "chat_credit_b", now + 20), "credit");
	assert.equal(hostCreditBalance("host_credit_b"), 1);
	assert.equal(meterTurn("host_credit_b", "chat_credit_b", now + 21), "credit");
	assert.equal(hostCreditBalance("host_credit_b"), 0);
	assert.equal(turnUsageFor("host_credit_b", "chat_credit_b", now + 22).session.used, 20);
	// No credits left -> blocked again, gate refuses.
	const spent = turnUsageFor("host_credit_b", "chat_credit_b", now + 22);
	assert.equal(spent.credit, 0);
	assert.equal(spent.blocked, "session");
	assert.equal(meterTurn("host_credit_b", "chat_credit_b", now + 22), null);

	// Weekly cap behaves the same: 60 free across sessions then credits.
	grantCredits("host_credit_c", 1, "pack", "OM-TEST-4", now);
	for (let i = 0; i < 60; i++) assert.equal(meterTurn("host_credit_c", `chat_credit_c${i % 4}`, now + i), "free");
	assert.equal(hostCreditBalance("host_credit_c"), 1);
	const atWeek = turnUsageFor("host_credit_c", "chat_credit_c9", now + 61);
	assert.equal(atWeek.weekly.used, 60);
	assert.equal(atWeek.blocked, null);
	assert.equal(meterTurn("host_credit_c", "chat_credit_c9", now + 61), "credit");
	assert.equal(hostCreditBalance("host_credit_c"), 0);
	assert.equal(turnUsageFor("host_credit_c", "chat_credit_c9", now + 62).blocked, "week");
});

test("free caps stand alone: credits are the only paid entitlement", () => {
	const now = Date.parse("2026-12-19T12:00:00Z");
	const id = "host_credit_paid";
	roomDb().prepare("INSERT INTO hosts (id, email, password_hash, display_name, created_at, status, plan, plan_until) VALUES (?, ?, 'x', 'Legacy', ?, 'active', 'mandiri', ?)")
		.run(id, "paid@example.test", now, now + 30 * DAY);
	grantCredits(id, 5, "pack", "OM-TEST-5", now);
	assert.equal(meterTurn(id, "chat_paid", now), "free");
	assert.equal(hostCreditBalance(id), 5);
	const usage = turnUsageFor(id, "chat_paid", now + 1);
	// Legacy hosts.plan no longer grants unlimited turns — the free caps still apply.
	assert.equal(usage.weekly.limit, 60);
	assert.equal(usage.session.limit, 20);
	assert.equal(usage.blocked, null);
	assert.equal(usage.credit, 5);
	assert.equal(turnUsageRow(usage), "1/60 giliran AI minggu ini · reset Senin 00:00 WIB · Kredit: 5 giliran");
});
