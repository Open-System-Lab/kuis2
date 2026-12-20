import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-billing-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");

const { createHost, roomDb, hostEntitlement, roomQuotaExceeded } = await import("../src/server/rooms.ts");
const { recordTurn, turnUsageFor } = await import("../src/server/turn-limits.ts");
const {
	DOKU_NOTIFY_TARGET,
	DOKU_PAYMENT_TARGET,
	dokuSignature,
	signatureComponent,
	digestBody,
	startCheckout,
	invoiceByNumber,
	handleDokuNotification,
	markInvoicePaid,
	dokuConfig,
	billingStatus,
	returnUrlFor,
} = await import("../src/server/billing.ts");
const { PLANS, GURU_ROOM_CAP, GURU_FAIR_USE, paidPlan, monthStartMs, publicPlans, publicPriceCopy } = await import("../src/core/plans.ts");
const { turnLimitError } = await import("../src/core/turn-limits.ts");

const DAY = 24 * 60 * 60 * 1000;
const CFG = { clientId: "BRN-TEST", secret: "test-secret", base: "http://doku.test" };
const NOW = Date.parse("2026-12-20T10:00:00Z");

function makeHost(email: string): string {
	const res = createHost({ email, passwordHash: "x" });
	assert.equal(res.ok, true);
	return res.ok ? res.host.id : "";
}

/** Build a DOKU-signed notification for `body` (the way DOKU sends it). */
function signedNotify(body: string, opts: { secret?: string; clientId?: string; target?: string } = {}): { raw: Uint8Array; headers: Headers } {
	const clientId = opts.clientId ?? CFG.clientId;
	const rid = "fdb69f47-96da-499d-acec-7cdc318ab2fe";
	const ts = "2026-12-20T10:05:00Z";
	const target = opts.target ?? DOKU_NOTIFY_TARGET;
	const sig = dokuSignature(opts.secret ?? CFG.secret, signatureComponent(clientId, rid, ts, target, digestBody(body)));
	const headers = new Headers({ "client-id": clientId, "request-id": rid, "request-timestamp": ts, signature: sig, "content-type": "application/json" });
	return { raw: new TextEncoder().encode(body), headers };
}

function fakeFetch(status = 200, payload: unknown = { response: { payment: { url: "https://checkout.doku.com/INV-TEST-1" }, order: { session_id: "sess-1" } } }) {
	const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
	const impl = (async (input: string | URL | Request, init?: RequestInit) => {
		const headers: Record<string, string> = {};
		new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
		calls.push({ url: String(input), headers, body: String(init?.body ?? "") });
		return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
	}) as unknown as typeof fetch;
	return { impl, calls };
}

test("DOKU signature matches the pinned vector (non-SNAP Checkout)", () => {
	const body = '{"order":{"amount":300000,"invoice_number":"INV-202611-1"},"payment":{"payment_due_date":1440}}';
	assert.equal(digestBody(body), "f2fH6RgpSFAKcVXMo8BCkEbRf3M5YbXKfgSyuoyDmaM=");
	const parts = signatureComponent(
		"BRN-0000-0000000000000",
		"fdb69f47-96da-499d-acec-7cdc318ab2fe",
		"2026-11-25T01:02:03Z",
		DOKU_PAYMENT_TARGET,
		digestBody(body),
	);
	assert.equal(
		parts,
		"Client-Id:BRN-0000-0000000000000\nRequest-Id:fdb69f47-96da-499d-acec-7cdc318ab2fe\nRequest-Timestamp:2026-11-25T01:02:03Z\nRequest-Target:/checkout/v1/payment\nDigest:f2fH6RgpSFAKcVXMo8BCkEbRf3M5YbXKfgSyuoyDmaM=",
	);
	assert.equal(dokuSignature("secret-key-for-the-vector", parts), "HMACSHA256=k6Otj4zltGf2yFgZUSveonKH5sYvyE9XvMldXCTbAGo=");
});

test("price table: free 60/20, Mandiri 29k, Guru 49k + fair-use cap, Sekolah quote-only", () => {
	const byId = Object.fromEntries(PLANS.map((p) => [p.id, p]));
	assert.equal(byId.free!.priceIdr, 0);
	assert.equal(byId.free!.limits.weekly, 60);
	assert.equal(byId.free!.limits.perSession, 20);
	assert.equal(byId.mandiri!.priceIdr, 29000);
	assert.equal(byId.mandiri!.limits.weekly, null);
	assert.equal(byId.mandiri!.limits.perSession, null);
	assert.equal(byId.mandiri!.selfServe, true);
	assert.equal(byId.guru!.priceIdr, 49000);
	assert.equal(byId.guru!.limits.monthlyRooms, GURU_ROOM_CAP);
	assert.equal(GURU_FAIR_USE, 100);
	assert.equal(GURU_ROOM_CAP, 120);
	assert.doesNotMatch(byId.guru!.tagline, /\d/);
	assert.equal(byId.sekolah!.priceIdr, null);
	assert.equal(byId.sekolah!.selfServe, false);
	assert.equal(paidPlan("sekolah"), null);
	assert.equal(paidPlan("free"), null);
	assert.equal(paidPlan("guru")?.priceIdr, 49000);
});

test("SHOW_SEKOLAH off hides Sekolah row + quote sentence; public copy has no ruang number", () => {
	const off = publicPlans(false).map((p) => p.id);
	assert.ok(!off.includes("sekolah"));
	assert.ok(publicPlans(true).some((p) => p.id === "sekolah"));
	const copyOff = JSON.stringify(publicPriceCopy(false));
	assert.doesNotMatch(copyOff, /Sekolah|sekolah/);
	assert.match(JSON.stringify(publicPriceCopy(true)), /Sekolah/);
	const allOff = JSON.stringify(publicPlans(false)) + copyOff;
	assert.doesNotMatch(allOff, /\d+\s*ruang/i);
	assert.doesNotMatch(allOff, /ruang per bulan/i);
});

test("checkout mints once, webhook upgrades plan, duplicate/replay never extends twice", async () => {
	const hostId = makeHost("mandiri@example.com");
	const mock = fakeFetch();
	const res = await startCheckout(hostId, "mandiri", CFG, NOW, mock.impl);
	assert.equal(res.ok, true);
	if (!res.ok) return;
	assert.equal(res.amount, 29000);
	assert.equal(res.url, "https://checkout.doku.com/INV-TEST-1");
	assert.equal(mock.calls.length, 1);
	// Mint call carries the signed DOKU headers over the exact body sent.
	const call = mock.calls[0]!;
	assert.equal(call.url, "http://doku.test/checkout/v1/payment");
	const expectedSig = dokuSignature(
		CFG.secret,
		signatureComponent(CFG.clientId, call.headers["request-id"]!, call.headers["request-timestamp"]!, DOKU_PAYMENT_TARGET, digestBody(call.body)),
	);
	assert.equal(call.headers["signature"], expectedSig);
	assert.match(call.body, /"amount":29000/);
	assert.match(call.body, /"payment_due_date":1440/);

	// Idempotent: a second click returns the same link without a new mint.
	const again = await startCheckout(hostId, "mandiri", CFG, NOW, mock.impl);
	assert.equal(again.ok, true);
	if (again.ok) assert.equal(again.url, res.url);
	assert.equal(mock.calls.length, 1);

	// Before payment: free plan still blocks at the 20-turn session cap.
	for (let i = 0; i < 20; i++) recordTurn(hostId, "chat_bill", NOW + i);
	assert.equal(turnUsageFor(hostId, "chat_bill", NOW + 100).blocked, "session");

	// Signed SUCCESS notification marks paid and extends 30 days.
	const invoice = invoiceByNumber(res.number)!;
	const body = JSON.stringify({
		order: { invoice_number: res.number, amount: 29000 },
		transaction: { status: "SUCCESS", date: "2026-12-20" },
		channel: { id: "QRIS" },
	});
	const ok = handleDokuNotification(signedNotify(body).raw, signedNotify(body).headers, CFG, NOW + 1000);
	assert.equal(ok.ok, true);
	const paid = invoiceByNumber(invoice.number)!;
	assert.equal(paid.status, "paid");
	assert.equal(paid.paid_at, NOW + 1000);
	const ent = hostEntitlement(hostId, NOW + 2000);
	assert.equal(ent.plan, "mandiri");
	assert.equal(ent.planUntil, NOW + 1000 + 30 * DAY);
	// Unlimited turns: the same 20-turn session is no longer blocked.
	const usage = turnUsageFor(hostId, "chat_bill", NOW + 2000);
	assert.equal(usage.blocked, null);
	assert.equal(usage.session.limit, null);

	// Replay of the same SUCCESS does nothing (no second 30 days).
	const replay = handleDokuNotification(signedNotify(body).raw, signedNotify(body).headers, CFG, NOW + 5000);
	assert.equal(replay.ok, true);
	if (replay.ok) assert.equal(replay.body.granted, false);
	assert.equal(hostEntitlement(hostId, NOW + 6000).planUntil, NOW + 1000 + 30 * DAY);
});

test("bad signature / wrong amount / unknown invoice never grant", () => {
	const hostId = makeHost("guard@example.com");
	roomDb()
		.prepare("INSERT INTO invoices (number, host_id, plan, amount, status, created_at) VALUES ('OM-GUARD-1', ?, 'guru', 49000, 'pending', ?)")
		.run(hostId, NOW);
	const body = JSON.stringify({ order: { invoice_number: "OM-GUARD-1", amount: 49000 }, transaction: { status: "SUCCESS" }, channel: { id: "QRIS" } });

	// Wrong secret → 401, nothing changes.
	const bad = signedNotify(body, { secret: "wrong-secret" });
	const r401 = handleDokuNotification(bad.raw, bad.headers, CFG, NOW);
	assert.equal(r401.ok, false);
	if (!r401.ok) assert.equal(r401.status, 401);
	// Wrong target path → 401 (DOKU signs the registered URL's path).
	const wrongTarget = signedNotify(body, { target: "/api/billing/doku/" });
	const rTarget = handleDokuNotification(wrongTarget.raw, wrongTarget.headers, CFG, NOW);
	assert.equal(rTarget.ok, false);
	assert.equal(hostEntitlement(hostId, NOW).plan, "free");

	// Valid signature but a cheaper amount than the invoice → no grant.
	const cheap = JSON.stringify({ order: { invoice_number: "OM-GUARD-1", amount: 1000 }, transaction: { status: "SUCCESS" } });
	const rCheap = handleDokuNotification(signedNotify(cheap).raw, signedNotify(cheap).headers, CFG, NOW);
	assert.equal(rCheap.ok, true);
	if (rCheap.ok) assert.equal(rCheap.body.granted, false);
	assert.equal(invoiceByNumber("OM-GUARD-1")!.status, "pending");
	assert.equal(markInvoicePaid("OM-NOPE", 49000, NOW).granted, false);

	// FAILED notification is accepted but ignored (payer may retry another channel).
	const failed = JSON.stringify({ order: { invoice_number: "OM-GUARD-1", amount: 49000 }, transaction: { status: "FAILED" } });
	const rFail = handleDokuNotification(signedNotify(failed).raw, signedNotify(failed).headers, CFG, NOW);
	assert.equal(rFail.ok, true);
	if (rFail.ok) assert.equal(rFail.body.granted, false);
	assert.equal(hostEntitlement(hostId, NOW).plan, "free");
});

test("sekolah is quote-only; missing credentials = 503", async () => {
	const hostId = makeHost("sekolah@example.com");
	const r1 = await startCheckout(hostId, "sekolah", CFG, NOW, fakeFetch().impl);
	assert.equal(r1.ok, false);
	if (!r1.ok) assert.equal(r1.status, 400);
	const unconfigured = dokuConfig({});
	assert.deepEqual(unconfigured, { clientId: "", secret: "", base: "https://api.doku.com" });
	assert.equal(dokuConfig({ DOKU_CLIENT_ID: '"BRN-1"', DOKU_SECRET_KEY: '"s"', DOKU_ENV: "sandbox" }).base, "https://api-sandbox.doku.com");
	const r2 = await startCheckout(hostId, "mandiri", unconfigured, NOW, fakeFetch().impl);
	assert.equal(r2.ok, false);
	if (!r2.ok) assert.equal(r2.status, 503);
});

test("Guru fair-use room cap blocks only when the month's rooms reach the cap; lapsed plan falls back to free", () => {
	const hostId = makeHost("guru@example.com");
	assert.equal(roomQuotaExceeded(hostId, NOW), false);
	roomDb().prepare("UPDATE hosts SET plan = 'guru', plan_until = ? WHERE id = ?").run(NOW + 10 * DAY, hostId);
	assert.equal(hostEntitlement(hostId, NOW).limits.monthlyRooms, GURU_ROOM_CAP);

	const insert = roomDb().prepare("INSERT INTO chats (chat_id, host_id, kind, created_at) VALUES (?, ?, 'teaching', ?)");
	for (let i = 0; i < GURU_ROOM_CAP; i++) insert.run(`chat_g_${i}`, hostId, NOW - 1000);
	// 120 rooms this month == cap → the next room is refused.
	assert.equal(roomQuotaExceeded(hostId, NOW), true);
	// A room created just before this month started does not count.
	assert.equal(monthStartMs(NOW), Date.parse("2026-11-30T17:00:00Z")); // 1 Dec 00:00 WIB
	roomDb().prepare("DELETE FROM chats WHERE chat_id LIKE 'chat_g_%'").run();
	for (let i = 0; i < GURU_ROOM_CAP - 1; i++) insert.run(`chat_g_${i}`, hostId, NOW - 1000);
	insert.run("chat_g_old", hostId, monthStartMs(NOW) - 1);
	assert.equal(roomQuotaExceeded(hostId, NOW), false);
	insert.run("chat_g_last", hostId, NOW - 10);
	assert.equal(roomQuotaExceeded(hostId, NOW), true);

	// Once the paid period lapses, the host is free again (no room cap, 60/20 back).
	assert.equal(hostEntitlement(hostId, NOW + 11 * DAY).plan, "free");
	assert.equal(roomQuotaExceeded(hostId, NOW + 11 * DAY), false);
});

test("entitlement acceptance: free blocked at 60/wk and 20/session with message, mandiri unlimited, plan change effective immediately", () => {
	const hostId = makeHost("accept@example.com");
	// Free: 20 turns in one session hits the session gate with a clear message.
	for (let i = 0; i < 20; i++) recordTurn(hostId, "chat_acc_1", NOW + i);
	const sess = turnUsageFor(hostId, "chat_acc_1", NOW + 100);
	assert.equal(sess.blocked, "session");
	assert.match(turnLimitError(sess), /20\/20/);
	// Spread to 60 in the week across sessions → weekly gate with a clear message.
	for (let i = 0; i < 40; i++) recordTurn(hostId, "chat_acc_2", NOW + 1000 + i);
	const week = turnUsageFor(hostId, "chat_acc_3", NOW + 5000);
	assert.equal(week.weekly.used, 60);
	assert.equal(week.blocked, "week");
	assert.match(turnLimitError(week), /60\/60/);

	// Plan change (mandiri) takes effect on the very next check — no restart/cache.
	roomDb().prepare("UPDATE hosts SET plan = 'mandiri', plan_until = ? WHERE id = ?").run(NOW + 30 * DAY, hostId);
	assert.equal(hostEntitlement(hostId, NOW + 5001).plan, "mandiri");
	assert.equal(turnUsageFor(hostId, "chat_acc_3", NOW + 5001).blocked, null);
	// Downgrade back to free is immediate too.
	roomDb().prepare("UPDATE hosts SET plan = 'free', plan_until = NULL WHERE id = ?").run(hostId);
	assert.equal(turnUsageFor(hostId, "chat_acc_3", NOW + 5002).blocked, "week");

	// Guru: rooms_limit override tightens the monthly room cap; 120 default hard cap.
	roomDb().prepare("UPDATE hosts SET plan = 'guru', plan_until = ?, rooms_limit = 2 WHERE id = ?").run(NOW + 30 * DAY, hostId);
	assert.equal(hostEntitlement(hostId, NOW + 5003).limits.monthlyRooms, 2);
	const ins = roomDb().prepare("INSERT INTO chats (chat_id, host_id, kind, created_at) VALUES (?, ?, 'teaching', ?)");
	ins.run("chat_acc_r1", hostId, NOW);
	ins.run("chat_acc_r2", hostId, NOW);
	assert.equal(roomQuotaExceeded(hostId, NOW + 5004), true);
	roomDb().prepare("UPDATE hosts SET rooms_limit = 3 WHERE id = ?").run(hostId);
	assert.equal(roomQuotaExceeded(hostId, NOW + 5005), false);
	// Sekolah: quote-only, never self-serve.
	assert.equal(paidPlan("sekolah"), null);
	assert.equal(PLANS.find((p) => p.id === "sekolah")!.selfServe, false);
});

test("checkout return URL, billing status fields (roomsUsed/roomCap/open.expiresAt/open.state), expired invoice mints fresh", async () => {
	const hostId = makeHost("status@example.com");
	roomDb().prepare("UPDATE hosts SET plan = 'guru', plan_until = ? WHERE id = ?").run(NOW + 30 * DAY, hostId);
	roomDb().prepare("INSERT INTO chats (chat_id, host_id, kind, created_at) VALUES ('chat_status_1', ?, 'teaching', ?)").run(hostId, NOW);

	const mock = fakeFetch();
	const first = await startCheckout(hostId, "guru", CFG, NOW, mock.impl);
	assert.equal(first.ok, true);
	if (!first.ok) return;
	assert.equal(mock.calls.length, 1);
	// DOKU result page links back to our page with the invoice number.
	assert.equal(returnUrlFor(first.number, "https://kuis2.fitrafep.com/"), `https://kuis2.fitrafep.com/billing/selesai?number=${first.number}`);
	assert.match(mock.calls[0]!.body, /"callback_url_result":"https:\/\/kuis2\.fitrafep\.com\/billing\/selesai\?number=OM-/);
	// The callback URL is inside the signed body/digest.
	assert.equal(
		mock.calls[0]!.headers["signature"],
		dokuSignature(CFG.secret, signatureComponent(CFG.clientId, mock.calls[0]!.headers["request-id"]!, mock.calls[0]!.headers["request-timestamp"]!, DOKU_PAYMENT_TARGET, digestBody(mock.calls[0]!.body))),
	);

	const live = billingStatus(hostId, CFG, NOW + 1000);
	assert.equal(live.plan, "guru");
	assert.equal(live.configured, true);
	assert.equal(live.roomsUsed, 1);
	assert.equal(live.roomCap, 120);
	assert.equal(live.open!.number, first.number);
	assert.equal(live.open!.expiresAt, NOW + 24 * 60 * 60 * 1000);
	assert.equal(live.open!.state, "pending");

	// Past the 24 h DOKU window the invoice is expired and cannot be handed back.
	const later = NOW + 24 * 60 * 60 * 1000 + 1;
	assert.equal(billingStatus(hostId, CFG, later).open!.state, "expired");
	const fresh = await startCheckout(hostId, "guru", CFG, later, mock.impl);
	assert.equal(fresh.ok, true);
	if (!fresh.ok) return;
	assert.notEqual(fresh.number, first.number);
	assert.equal(mock.calls.length, 2);
	assert.equal(invoiceByNumber(first.number)!.status, "expired");
});

test("pre-gate copy: no bare 'tanpa batas', no vendor name, no PPN claim", async () => {
	const { PRICE_TABLE_COPY } = await import("../src/core/plans.ts");
	const all = [PRICE_TABLE_COPY.title, PRICE_TABLE_COPY.note, PRICE_TABLE_COPY.fairUse, ...PLANS.flatMap((p) => [p.name, p.priceLabel, p.tagline])].join("\n");
	assert.doesNotMatch(all, /tanpa batas/i);
	assert.doesNotMatch(all, /doku/i);
	assert.doesNotMatch(all, /ppn/i);
});
