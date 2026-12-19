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
	turnWallCopy,
	weekResetsAt,
	weekStartMs,
} from "../src/core/turn-limits.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-turn-limits-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");
const { recordTurn, turnUsageFor } = await import("../src/server/turn-limits.ts");

const DAY = 24 * 60 * 60 * 1000;

test("single config: 60/week, 20/session, Monday 00:00 WIB reset", () => {
	assert.equal(TURN_LIMITS.weekly, 60);
	assert.equal(TURN_LIMITS.perSession, 20);
	assert.equal(TURN_LIMITS.resetLabel, "Monday 00:00 WIB");
	assert.match(FREE_PLAN_COPY, /60 turns per week/);
	assert.match(FREE_PLAN_COPY, /20 per session/);
	assert.match(FREE_PLAN_COPY, /Monday 00:00 WIB/);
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
