/** Dictation pricing rules + credit ledger metering (owner decision 2026-12-25):
 * 1 started minute = 2 credits, 20-credit session cap, free quota is text-only,
 * idempotent per-recording debit, balance-bounded allowance. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import {
	DICTATION_COPY_EN, DICTATION_COPY_ID, DICTATION_CREDITS_PER_MINUTE, DICTATION_SESSION_CREDIT_CAP,
	DICTATION_SESSION_MAX_MS, dictationAllowanceMs, dictationCreditsForMs, dictationWallText,
} from "../src/core/dictation-billing.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-dictation-billing-"));
process.env.LH_DATA_DIR = path.join(tmp, "data");
process.env.LH_AUTH_FILE = path.join(tmp, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const { dictationAllowance, chargeDictation } = await import("../src/server/dictation-credits.ts");
const { grantCredits, hostCreditBalance } = await import("../src/server/turn-limits.ts");
const { roomDb } = await import("../src/server/rooms.ts");

const HOST = "breakglass";

beforeEach(() => {
	roomDb().prepare("DELETE FROM credit_ledger WHERE host_id = ?").run(HOST);
	grantCredits(HOST, 40, "test-seed");
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("pricing: 1 started minute = 2 credits, rounded up, capped at 20 per recording", () => {
	assert.equal(DICTATION_CREDITS_PER_MINUTE, 2);
	assert.equal(DICTATION_SESSION_CREDIT_CAP, 20);
	assert.equal(DICTATION_SESSION_MAX_MS, 10 * 60_000);
	assert.equal(dictationCreditsForMs(0), 0);
	assert.equal(dictationCreditsForMs(-5), 0);
	assert.equal(dictationCreditsForMs(1), 2, "1 ms of audio is a started minute");
	assert.equal(dictationCreditsForMs(60_000), 2);
	assert.equal(dictationCreditsForMs(60_001), 4);
	assert.equal(dictationCreditsForMs(3 * 60_000 + 1), 8);
	assert.equal(dictationCreditsForMs(10 * 60_000), 20);
	assert.equal(dictationCreditsForMs(60 * 60_000), 20, "cap per session");
});

test("allowance: below 2 credits is the wall; capped at 10 minutes and scaled by balance", () => {
	assert.equal(dictationAllowanceMs(0), 0);
	assert.equal(dictationAllowanceMs(1), 0);
	assert.equal(dictationAllowanceMs(2), 60_000);
	assert.equal(dictationAllowanceMs(5), 120_000, "2 full started minutes; odd credit is not usable");
	assert.equal(dictationAllowanceMs(100), DICTATION_SESSION_MAX_MS);
});

test("copy: ID + EN dictation strings and the shared wall text", () => {
	assert.equal(DICTATION_COPY_ID.control, "Dictation");
	assert.equal(DICTATION_COPY_ID.recording, "Mendengarkan…");
	assert.equal(DICTATION_COPY_ID.stop, "Selesai");
	assert.equal(DICTATION_COPY_ID.cost, "1 menit = 2 kredit");
	assert.equal(DICTATION_COPY_ID.used(4), "Kredit AI terpakai: 4");
	assert.equal(DICTATION_COPY_ID.wallTitle, "Kredit Anda habis");
	assert.equal(DICTATION_COPY_EN.control, "Dictation");
	assert.equal(DICTATION_COPY_EN.recording, "Listening…");
	assert.equal(DICTATION_COPY_EN.stop, "Done");
	assert.equal(DICTATION_COPY_EN.cost, "1 minute = 2 credits");
	assert.equal(DICTATION_COPY_EN.used(4), "AI credits used: 4");
	assert.equal(dictationWallText(), "Kredit Anda habis. Isi kredit untuk memakai Dictation.");
});

test("charging debits the credit ledger, never the free text meter, and is idempotent per ref", () => {
	const before = hostCreditBalance(HOST);
	const first = chargeDictation(HOST, "ref-1", 1_000);
	assert.deepEqual(first, { credits: 2, balance: before - 2 });
	assert.equal(hostCreditBalance(HOST), before - 2);
	const ledger = roomDb().prepare("SELECT delta, reason, ref FROM credit_ledger WHERE host_id = ? AND reason = 'dictation'").all(HOST) as { delta: number; ref: string }[];
	assert.equal(ledger.length, 1);
	assert.equal(ledger[0]!.delta, -2);
	const retry = chargeDictation(HOST, "ref-1", 1_000);
	assert.deepEqual(retry, { credits: 2, balance: before - 2 }, "a retried usage report never debits again");
	assert.equal(hostCreditBalance(HOST), before - 2);
	const long = chargeDictation(HOST, "ref-2", 10 * 60_000);
	assert.deepEqual(long, { credits: 20, balance: before - 22 });
});

test("charging clamps to the remaining balance and refuses with 0 credits left", () => {
	roomDb().prepare("DELETE FROM credit_ledger WHERE host_id = ?").run(HOST);
	grantCredits(HOST, 4, "test-seed");
	assert.deepEqual(chargeDictation(HOST, "ref-1", 5 * 60_000), { credits: 4, balance: 0 }, "only what is owed is taken");
	assert.deepEqual(chargeDictation(HOST, "ref-2", 60_000), { credits: 0, balance: 0 });
	assert.equal(hostCreditBalance(HOST), 0);
	assert.deepEqual(dictationAllowance(HOST), { balance: 0, allowanceMs: 0 });
});
