import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-billing-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");

const { resolveGoogleHost, roomDb, hostEntitlement, roomQuotaExceeded } = await import("../src/server/rooms.ts");
const { recordTurn, turnUsageFor, hostCreditBalance, grantCredits, meterTurn } = await import("../src/server/turn-limits.ts");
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
	invoiceState,
	returnUrlFor,
	overrideNotificationUrl,
} = await import("../src/server/billing.ts");
const { PLANS, PRICE_TABLE_COPY, packDef, publicPlans, publicPriceCopy } = await import("../src/core/plans.ts");
const { turnLimitError, turnWallCopy, buildTurnUsage } = await import("../src/core/turn-limits.ts");

const CFG = { clientId: "BRN-TEST", secret: "test-secret", base: "http://doku.test" };
const NOW = Date.parse("2026-12-20T10:00:00Z");
const DUE_MS = 24 * 60 * 60 * 1000;

function makeHost(email: string): string {
	const res = resolveGoogleHost({ googleSub: `sub-${email}`, email });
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

function notifyBody(number: string, amount: number, status = "SUCCESS"): string {
	return JSON.stringify({ order: { invoice_number: number, amount }, transaction: { status, date: "2026-12-20" }, channel: { id: "QRIS" } });
}

function fakeFetch(status = 200, payload: unknown = { response: { payment: { url: "https://checkout.doku.com/OM-TEST-1" }, order: { session_id: "sess-1" } } }) {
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

test("price table: prepaid packs match marketing copy (Gratis, Paket 1/2/3)", () => {
	const byId = Object.fromEntries(PLANS.map((p) => [p.id, p]));
	assert.deepEqual(publicPlans().map((p) => p.id), ["free", "paket1", "paket2", "paket3"]);
	assert.equal(byId.free!.priceIdr, 0);
	assert.equal(byId.free!.turns, null);
	assert.equal(byId.free!.selfServe, false);
	assert.equal(byId.free!.tagline, "60 kredit/minggu · maks 20 per sesi");
	assert.equal(byId.paket1!.priceIdr, 19000);
	assert.equal(byId.paket1!.turns, 100);
	assert.equal(byId.paket2!.priceIdr, 49000);
	assert.equal(byId.paket2!.turns, 300);
	assert.equal(byId.paket3!.priceIdr, 99000);
	assert.equal(byId.paket3!.turns, 700);
	for (const id of ["paket1", "paket2", "paket3"]) {
		assert.equal(byId[id]!.selfServe, true);
		assert.equal(byId[id]!.priceLabel, `Rp ${byId[id]!.priceIdr!.toLocaleString("id-ID").replace(/,/g, ".")}`);
	}
	assert.equal(packDef("free"), null);
	assert.equal(packDef("mandiri"), null);
	assert.equal(packDef("paket2")?.turns, 300);
	assert.equal(PRICE_TABLE_COPY.title, "Paket");
	assert.equal(PRICE_TABLE_COPY.note, "Sekali bayar. Kredit tidak hangus.");
	assert.equal(PRICE_TABLE_COPY.cta, "Isi kredit");
	assert.match(PRICE_TABLE_COPY.perTurn, /Rp 190 → Rp 164 → Rp 141/);
	const all = JSON.stringify(publicPlans()) + JSON.stringify(publicPriceCopy());
	// Copy purge list (t_f27847c4): no Sekolah, no subscriptions, no vendor/PPN/bare "tanpa batas".
	assert.doesNotMatch(all, /sekolah|hubungi kami/i);
	assert.doesNotMatch(all, /\/bln|per bulan|bulan kalender|30 hari/i);
	assert.doesNotMatch(all, /tanpa batas/i);
	assert.doesNotMatch(all, /doku|ppn/i);
});

test("notification path and payer return are public; default notify target is the Pitura channel path", async () => {
	const { isPublicPath } = await import("../src/server/room-auth.ts");
	assert.equal(DOKU_NOTIFY_TARGET, "/api/billing/doku");
	assert.equal(isPublicPath("/api/billing/doku"), true);
	assert.equal(isPublicPath("/api/billing/doku/return"), true);
	assert.equal(isPublicPath("/api/billing/doku/notify"), false);
	// Override URL: env DOKU_NOTIFY_URL wins; else <KUIS2_PUBLIC_URL>/api/billing/doku, default openmastery.app.
	assert.equal(overrideNotificationUrl({}), "https://openmastery.app/api/billing/doku");
	assert.equal(overrideNotificationUrl({ KUIS2_PUBLIC_URL: "https://example.test/" }), "https://example.test/api/billing/doku");
	assert.equal(overrideNotificationUrl({ DOKU_NOTIFY_URL: "https://x.test/api/billing/doku", KUIS2_PUBLIC_URL: "https://example.test" }), "https://x.test/api/billing/doku");
});

test("checkout mints once, webhook grants pack turns once, duplicate/replay is a no-op", async () => {
	const hostId = makeHost("paket@example.com");
	const mock = fakeFetch();
	const res = await startCheckout(hostId, "paket1", CFG, NOW, mock.impl);
	assert.equal(res.ok, true);
	if (!res.ok) return;
	assert.equal(res.amount, 19000);
	assert.equal(res.turns, 100);
	assert.equal(res.url, "https://checkout.doku.com/OM-TEST-1");
	assert.match(res.number, /^OM-\d{8}-[0-9A-F]{8}$/);
	assert.equal(mock.calls.length, 1);
	// Mint call carries the signed DOKU headers over the exact body sent.
	const call = mock.calls[0]!;
	assert.equal(call.url, "http://doku.test/checkout/v1/payment");
	const expectedSig = dokuSignature(
		CFG.secret,
		signatureComponent(CFG.clientId, call.headers["request-id"]!, call.headers["request-timestamp"]!, DOKU_PAYMENT_TARGET, digestBody(call.body)),
	);
	assert.equal(call.headers["signature"], expectedSig);
	assert.match(call.body, /"amount":19000/);
	assert.match(call.body, /"invoice_number":"OM-/);
	assert.match(call.body, /"callback_url_result":"https:\/\/kuis2\.fitrafep\.com\/api\/billing\/doku\/return\?number=OM-/);
	// DOKU only accepts a notification override with the configured path (/api/billing/doku); the host changes.
	assert.match(call.body, /"additional_info":\{"override_notification_url":"https:\/\/openmastery\.app\/api\/billing\/doku"\}/);

	// Idempotent: a second click returns the same link without a new mint.
	const again = await startCheckout(hostId, "paket1", CFG, NOW, mock.impl);
	assert.equal(again.ok, true);
	if (again.ok) assert.equal(again.url, res.url);
	assert.equal(mock.calls.length, 1);

	// Before payment: free plan still blocks at the 20-turn session cap, 0 credits.
	for (let i = 0; i < 20; i++) recordTurn(hostId, "chat_pack", NOW + i);
	assert.equal(turnUsageFor(hostId, "chat_pack", NOW + 100).blocked, "session");
	assert.equal(hostCreditBalance(hostId), 0);

	// Signed SUCCESS notification marks paid and grants the pack's turns.
	const body = notifyBody(res.number, 19000);
	const first = handleDokuNotification(signedNotify(body).raw, signedNotify(body).headers, CFG, NOW + 1000);
	assert.equal(first.ok, true);
	if (first.ok) assert.equal(first.body.granted, true);
	const paid = invoiceByNumber(res.number)!;
	assert.equal(paid.status, "paid");
	assert.equal(paid.paidAt, NOW + 1000);
	assert.equal(hostCreditBalance(hostId), 100);
	// Credits bypass the free caps: the same 20-turn session is no longer blocked.
	const usage = turnUsageFor(hostId, "chat_pack", NOW + 2000);
	assert.equal(usage.blocked, null);
	assert.equal(usage.credit, 100);
	// A metered turn past the free cap spends one credit.
	assert.equal(meterTurn(hostId, "chat_pack", NOW + 2000), "credit");
	assert.equal(hostCreditBalance(hostId), 99);

	// Replay of the same SUCCESS does nothing (no second grant).
	const replay = handleDokuNotification(signedNotify(body).raw, signedNotify(body).headers, CFG, NOW + 5000);
	assert.equal(replay.ok, true);
	if (replay.ok) assert.equal(replay.body.granted, false);
	assert.equal(hostCreditBalance(hostId), 99);
	assert.equal(markInvoicePaid(res.number, 19000, NOW + 6000).granted, false);
	// invoiceState answers from the DB (the return page's source).
	assert.deepEqual(invoiceState(res.number), {
		number: res.number,
		pack: "paket1",
		turns: 100,
		amount: 19000,
		status: "paid",
		paidAt: NOW + 1000,
	});
	// The credit ledger cannot take the same invoice ref twice.
	grantCredits(hostId, 100, "pack", res.number, NOW + 7000);
	assert.equal(hostCreditBalance(hostId), 99);
});

test("bad signature / wrong target / wrong amount / unknown invoice / FAILED never grant", () => {
	const hostId = makeHost("guard@example.com");
	roomDb()
		.prepare("INSERT INTO invoices (number, host_id, plan, amount, status, created_at) VALUES ('OM-GUARD-1', ?, 'paket2', 49000, 'pending', ?)")
		.run(hostId, NOW);
	const body = notifyBody("OM-GUARD-1", 49000);

	// Wrong secret → 401, nothing changes.
	const bad = signedNotify(body, { secret: "wrong-secret" });
	const r401 = handleDokuNotification(bad.raw, bad.headers, CFG, NOW);
	assert.equal(r401.ok, false);
	if (!r401.ok) assert.equal(r401.status, 401);
	// Wrong target path → 401 (DOKU signs the notification URL's path).
	const wrongTarget = signedNotify(body, { target: "/api/billing/doku/" });
	const rTarget = handleDokuNotification(wrongTarget.raw, wrongTarget.headers, CFG, NOW);
	assert.equal(rTarget.ok, false);
	// The same signature verifies on the live notification path (/api/billing/doku).
	const rightTarget = signedNotify(body);
	const rOk = handleDokuNotification(rightTarget.raw, rightTarget.headers, CFG, NOW, "/api/billing/doku");
	assert.equal(rOk.ok, true);
	if (rOk.ok) assert.equal(rOk.body.granted, true);
	assert.equal(hostCreditBalance(hostId), 300);
	assert.equal(hostEntitlement(hostId, NOW).plan, "free");

	// A second invoice: valid signature but a cheaper amount → no grant.
	roomDb()
		.prepare("INSERT INTO invoices (number, host_id, plan, amount, status, created_at) VALUES ('OM-GUARD-2', ?, 'paket1', 19000, 'pending', ?)")
		.run(hostId, NOW);
	const cheap = notifyBody("OM-GUARD-2", 1000);
	const rCheap = handleDokuNotification(signedNotify(cheap).raw, signedNotify(cheap).headers, CFG, NOW);
	assert.equal(rCheap.ok, true);
	if (rCheap.ok) assert.equal(rCheap.body.granted, false);
	assert.equal(invoiceByNumber("OM-GUARD-2")!.status, "pending");
	assert.equal(markInvoicePaid("OM-NOPE", 49000, NOW).granted, false);
	assert.equal(hostCreditBalance(hostId), 300);

	// FAILED notification is accepted but ignored (payer may retry another channel).
	const failed = notifyBody("OM-GUARD-2", 19000, "FAILED");
	const rFail = handleDokuNotification(signedNotify(failed).raw, signedNotify(failed).headers, CFG, NOW);
	assert.equal(rFail.ok, true);
	if (rFail.ok) assert.equal(rFail.body.granted, false);
	assert.equal(hostCreditBalance(hostId), 300);
});

test("unknown pack is 400; missing credentials = 503", async () => {
	const hostId = makeHost("quote@example.com");
	for (const pack of ["enterprise", "free", "mandiri", "guru", "", null]) {
		const r = await startCheckout(hostId, pack, CFG, NOW, fakeFetch().impl);
		assert.equal(r.ok, false);
		if (!r.ok) assert.equal(r.status, 400);
	}
	const unconfigured = dokuConfig({});
	assert.deepEqual(unconfigured, { clientId: "", secret: "", base: "https://api.doku.com" });
	assert.equal(dokuConfig({ DOKU_CLIENT_ID: '"BRN-1"', DOKU_SECRET_KEY: '"s"', DOKU_ENV: "sandbox" }).base, "https://api-sandbox.doku.com");
	const r2 = await startCheckout(hostId, "paket1", unconfigured, NOW, fakeFetch().impl);
	assert.equal(r2.ok, false);
	if (!r2.ok) assert.equal(r2.status, 503);
});

test("free caps block at 60/wk and 20/session with clear error; credits unblock next request", () => {
	const hostId = makeHost("accept@example.com");
	// Free: 20 turns in one session hits the session gate with a clear message.
	for (let i = 0; i < 20; i++) recordTurn(hostId, "chat_acc_1", NOW + i);
	const sess = turnUsageFor(hostId, "chat_acc_1", NOW + 100);
	assert.equal(sess.blocked, "session");
	assert.match(turnLimitError(sess), /Sesi ini sudah 20 kredit/);
	assert.match(turnLimitError(sess), /isi kredit/i);
	// Spread to 60 in the week across sessions → weekly gate with a clear message.
	for (let i = 0; i < 40; i++) recordTurn(hostId, "chat_acc_2", NOW + 1000 + i);
	const week = turnUsageFor(hostId, "chat_acc_3", NOW + 5000);
	assert.equal(week.weekly.used, 60);
	assert.equal(week.blocked, "week");
	assert.match(turnLimitError(week), /60\/60/);
	// Wall copy matches marketing §2.
	const wall = turnWallCopy(week)!;
	assert.match(wall.title, /Kredit minggu ini habis \(60\/60\)/);
	assert.match(wall.body, /Kembali Senin, 00\.00 WIB — atau isi kredit untuk lanjut sekarang\./);
	const sessWall = turnWallCopy(buildTurnUsage(0, 20, NOW))!;
	assert.match(sessWall.title, /Sesi ini sudah 20 kredit/);
	assert.match(sessWall.body, /Mulai sesi baru, atau isi kredit\./);

	// Buying credits (webhook grant) takes effect on the very next request — no cache.
	grantCredits(hostId, 3, "pack", "OM-ACCEPT-1", NOW + 5001);
	assert.equal(turnUsageFor(hostId, "chat_acc_3", NOW + 5001).blocked, null);
	assert.equal(meterTurn(hostId, "chat_acc_3", NOW + 5001), "credit");
	assert.equal(meterTurn(hostId, "chat_acc_3", NOW + 5002), "credit");
	assert.equal(meterTurn(hostId, "chat_acc_3", NOW + 5003), "credit");
	// Spent out → the weekly cap blocks again on the next request.
	assert.equal(turnUsageFor(hostId, "chat_acc_3", NOW + 5004).blocked, "week");

	// Per-account rooms_limit override is the only room cap left (no plan caps).
	roomDb().prepare("UPDATE hosts SET rooms_limit = 2 WHERE id = ?").run(hostId);
	assert.equal(hostEntitlement(hostId, NOW + 5005).limits.monthlyRooms, 2);
	const ins = roomDb().prepare("INSERT INTO chats (chat_id, host_id, kind, created_at) VALUES (?, ?, 'teaching', ?)");
	ins.run("chat_acc_r1", hostId, NOW);
	ins.run("chat_acc_r2", hostId, NOW);
	assert.equal(roomQuotaExceeded(hostId, NOW + 5006), true);
	roomDb().prepare("UPDATE hosts SET rooms_limit = 3 WHERE id = ?").run(hostId);
	assert.equal(roomQuotaExceeded(hostId, NOW + 5007), false);
	roomDb().prepare("UPDATE hosts SET rooms_limit = NULL WHERE id = ?").run(hostId);
	assert.equal(hostEntitlement(hostId, NOW + 5008).limits.monthlyRooms, null);
});

test("return URL is the DB-backed return route; status fields; expired invoice remints", async () => {
	const hostId = makeHost("status@example.com");
	const mock = fakeFetch();
	const first = await startCheckout(hostId, "paket2", CFG, NOW, mock.impl);
	assert.equal(first.ok, true);
	if (!first.ok) return;
	assert.equal(mock.calls.length, 1);
	// DOKU result page sends the payer to our return route (which reads the DB).
	assert.equal(returnUrlFor(first.number, "https://kuis2.fitrafep.com/"), `https://kuis2.fitrafep.com/api/billing/doku/return?number=${first.number}`);

	const live = billingStatus(hostId, CFG, NOW + 1000);
	assert.equal(live.configured, true);
	assert.equal(live.credits, 0);
	assert.equal(live.open!.number, first.number);
	assert.equal(live.open!.pack, "paket2");
	assert.equal(live.open!.turns, 300);
	assert.equal(live.open!.amount, 49000);
	assert.equal(live.open!.expiresAt, NOW + DUE_MS);
	assert.equal(live.open!.state, "pending");

	// Past the 24 h DOKU window the invoice is expired and cannot be handed back.
	const later = NOW + DUE_MS + 1;
	assert.equal(billingStatus(hostId, CFG, later).open!.state, "expired");
	const fresh = await startCheckout(hostId, "paket2", CFG, later, mock.impl);
	assert.equal(fresh.ok, true);
	if (!fresh.ok) return;
	assert.notEqual(fresh.number, first.number);
	assert.equal(mock.calls.length, 2);
	assert.equal(invoiceByNumber(first.number)!.status, "expired");
	assert.equal(invoiceState(first.number)!.status, "expired");
});

test("payer return redirects to the public origin, not the loopback request origin", async () => {
	const prev = process.env.KUIS2_PUBLIC_URL;
	process.env.KUIS2_PUBLIC_URL = "https://openmastery.app";
	try {
		const { GET } = await import("../app/api/billing/doku/return/route.ts");
		const res = await GET(new Request("http://localhost:3005/api/billing/doku/return?number=OM-X"));
		assert.equal(res.status, 302);
		assert.equal(res.headers.get("location"), "https://openmastery.app/billing/selesai");
	} finally {
		if (prev === undefined) delete process.env.KUIS2_PUBLIC_URL; else process.env.KUIS2_PUBLIC_URL = prev;
	}
});
