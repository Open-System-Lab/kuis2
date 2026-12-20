/**
 * DOKU Checkout billing (QRIS on the DOKU-hosted checkout page): mint a
 * payment link for a paid plan and turn DOKU's signed HTTP notification into
 * a paid invoice + host plan. Proven wire shape from the pitura project
 * (work/w13-akun server-rs/src/billing.rs).
 *
 * Signature (DOKU non-SNAP "Signature Component from Request Header"):
 *   Digest    = base64(sha256(body))
 *   Signature = "HMACSHA256=" + base64(hmac_sha256(secret,
 *                 "Client-Id:<id>\nRequest-Id:<id>\nRequest-Timestamp:<iso8601Z>\n"
 *                 + "Request-Target:<path>\nDigest:<digest>"))
 *
 * Env: DOKU_CLIENT_ID, DOKU_SECRET_KEY, DOKU_ENV=sandbox|production.
 */
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { roomDb, hostEntitlement, roomsUsedThisMonth } from "./rooms.ts";
import { nextPlanUntil, paidPlan, type PaidPlanId, type PlanId } from "../core/plans.ts";

export const DOKU_NOTIFY_TARGET = "/api/billing/doku";
export const DOKU_PAYMENT_TARGET = "/checkout/v1/payment";
/** 24 h payment window, DOKU's unit is minutes. */
const DUE_MINUTES = 1440;
const DUE_MS = DUE_MINUTES * 60_000;
const MINT_TIMEOUT_MS = 15_000;

/** Where DOKU's result page links back to ("Back to merchant" button). */
export function returnUrlFor(invoiceNumber: string, base = process.env.KUIS2_PUBLIC_URL || "https://kuis2.fitrafep.com"): string {
	return `${base.replace(/\/$/, "")}/billing/selesai?number=${encodeURIComponent(invoiceNumber)}`;
}

export interface DokuConfig {
	clientId: string;
	secret: string;
	base: string;
}

export function dokuConfig(env: Record<string, string | undefined> = process.env): DokuConfig {
	const trim = (name: string) => String(env[name] ?? "").trim().replace(/^"(.*)"$/, "$1");
	const sandbox = trim("DOKU_ENV").toLowerCase() === "sandbox";
	return {
		clientId: trim("DOKU_CLIENT_ID"),
		secret: trim("DOKU_SECRET_KEY"),
		base: sandbox ? "https://api-sandbox.doku.com" : "https://api.doku.com",
	};
}

export function dokuReady(cfg: DokuConfig): boolean {
	return cfg.clientId.length > 0 && cfg.secret.length > 0;
}

// --- Signature ------------------------------------------------------------

export function digestBody(body: Uint8Array | string): string {
	return createHash("sha256").update(body).digest("base64");
}

export function signatureComponent(clientId: string, requestId: string, timestamp: string, target: string, digest: string): string {
	return `Client-Id:${clientId}\nRequest-Id:${requestId}\nRequest-Timestamp:${timestamp}\nRequest-Target:${target}\nDigest:${digest}`;
}

export function dokuSignature(secret: string, component: string): string {
	return `HMACSHA256=${createHmac("sha256", secret).update(component).digest("base64")}`;
}

/** ISO 8601 UTC with a Z, DOKU's Request-Timestamp shape. */
export function dokuStamp(now = Date.now()): string {
	return new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function safeEqual(a: string, b: string): boolean {
	const x = Buffer.from(a, "utf8");
	const y = Buffer.from(b, "utf8");
	return x.length === y.length && timingSafeEqual(x, y);
}

// --- Invoices -------------------------------------------------------------

interface InvoiceRow {
	id: number;
	number: string;
	host_id: string;
	plan: string;
	amount: number;
	status: string;
	doku_url: string;
	doku_session: string;
	created_at: number;
	paid_at: number | null;
}

function toInvoice(r: Record<string, unknown>): InvoiceRow {
	return {
		id: Number(r.id),
		number: String(r.number),
		host_id: String(r.host_id),
		plan: String(r.plan),
		amount: Number(r.amount),
		status: String(r.status),
		doku_url: String(r.doku_url ?? ""),
		doku_session: String(r.doku_session ?? ""),
		created_at: Number(r.created_at),
		paid_at: r.paid_at === null || r.paid_at === undefined ? null : Number(r.paid_at),
	};
}

function invoiceNumber(now: number): string {
	const d = new Date(now);
	const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
	return `OM-${ymd}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

export function invoiceByNumber(number: string): InvoiceRow | null {
	const r = roomDb().prepare("SELECT * FROM invoices WHERE number = ?").get(number) as Record<string, unknown> | undefined;
	return r ? toInvoice(r) : null;
}

/** Pending invoices past the 24 h DOKU window can no longer be paid. */
function expireStaleInvoices(hostId: string, now: number): void {
	roomDb().prepare("UPDATE invoices SET status = 'expired' WHERE host_id = ? AND status = 'pending' AND created_at <= ?").run(hostId, now - DUE_MS);
}

function openInvoice(hostId: string, plan?: string): InvoiceRow | null {
	const r = (plan
		? roomDb().prepare("SELECT * FROM invoices WHERE host_id = ? AND plan = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(hostId, plan)
		: roomDb().prepare("SELECT * FROM invoices WHERE host_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(hostId)) as
		| Record<string, unknown>
		| undefined;
	return r ? toInvoice(r) : null;
}

function createInvoice(hostId: string, plan: PaidPlanId, amount: number, now: number): InvoiceRow {
	const number = invoiceNumber(now);
	roomDb()
		.prepare("INSERT INTO invoices (number, host_id, plan, amount, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)")
		.run(number, hostId, plan, amount, now);
	return invoiceByNumber(number)!;
}

function setInvoiceLink(id: number, url: string, session: string): void {
	roomDb().prepare("UPDATE invoices SET doku_url = ?, doku_session = ? WHERE id = ?").run(url, session, id);
}

export interface BillingStatus {
	plan: PlanId;
	planUntil: number | null;
	role: string;
	configured: boolean;
	roomsUsed: number;
	roomCap: number | null;
	open: { number: string; plan: string; amount: number; url: string; createdAt: number; expiresAt: number; state: string } | null;
}

export function billingStatus(hostId: string, cfg = dokuConfig(), now = Date.now()): BillingStatus {
	const ent = hostEntitlement(hostId, now);
	const open = openInvoice(hostId);
	const expiresAt = open ? open.created_at + DUE_MS : 0;
	return {
		plan: ent.plan,
		planUntil: ent.planUntil,
		role: ent.role,
		configured: dokuReady(cfg),
		roomsUsed: roomsUsedThisMonth(hostId, now),
		roomCap: ent.limits.monthlyRooms,
		open: open
			? {
					number: open.number,
					plan: open.plan,
					amount: open.amount,
					url: open.doku_url,
					createdAt: open.created_at,
					expiresAt,
					state: expiresAt > now ? "pending" : "expired",
				}
			: null,
	};
}

// --- DOKU mint ------------------------------------------------------------

export async function mintDokuLink(
	cfg: DokuConfig,
	number: string,
	amount: number,
	fetchImpl: typeof fetch = fetch,
	now = Date.now(),
): Promise<{ url: string; session: string }> {
	const body = JSON.stringify({
		order: { amount, invoice_number: number, callback_url_result: returnUrlFor(number) },
		payment: { payment_due_date: DUE_MINUTES },
	});
	const requestId = randomUUID();
	const timestamp = dokuStamp(now);
	const signature = dokuSignature(
		cfg.secret,
		signatureComponent(cfg.clientId, requestId, timestamp, DOKU_PAYMENT_TARGET, digestBody(body)),
	);
	const resp = await fetchImpl(`${cfg.base}${DOKU_PAYMENT_TARGET}`, {
		method: "POST",
		headers: {
			"Client-Id": cfg.clientId,
			"Request-Id": requestId,
			"Request-Timestamp": timestamp,
			"Request-Target": DOKU_PAYMENT_TARGET,
			Signature: signature,
			"Content-Type": "application/json",
		},
		body,
		signal: AbortSignal.timeout(MINT_TIMEOUT_MS),
	});
	if (!resp.ok) throw new Error(`doku answered ${resp.status}`);
	const payload = (await resp.json()) as {
		response?: { payment?: { url?: unknown }; order?: { session_id?: unknown } };
	};
	const url = payload?.response?.payment?.url;
	if (typeof url !== "string" || !url) throw new Error("reply carries no payment.url");
	const session = typeof payload?.response?.order?.session_id === "string" ? payload.response.order.session_id : "";
	return { url, session };
}

// --- Checkout -------------------------------------------------------------

export type CheckoutResult =
	| { ok: true; number: string; amount: number; url: string }
	| { ok: false; status: number; error: string };

export async function startCheckout(
	hostId: string,
	planInput: unknown,
	cfg: DokuConfig = dokuConfig(),
	now = Date.now(),
	fetchImpl: typeof fetch = fetch,
): Promise<CheckoutResult> {
	const plan = paidPlan(typeof planInput === "string" ? planInput : null);
	if (!plan) return { ok: false, status: 400, error: "Paket tidak tersedia untuk checkout mandiri" };
	if (!dokuReady(cfg)) return { ok: false, status: 503, error: "Pembayaran belum dikonfigurasi" };

	expireStaleInvoices(hostId, now);
	let invoice = openInvoice(hostId, plan.id) ?? createInvoice(hostId, plan.id, plan.priceIdr, now);
	if (invoice.doku_url) return { ok: true, number: invoice.number, amount: invoice.amount, url: invoice.doku_url };
	let link: { url: string; session: string };
	try {
		link = await mintDokuLink(cfg, invoice.number, invoice.amount, fetchImpl, now);
	} catch (err) {
		console.error(`[billing] mint ${invoice.number}:`, err instanceof Error ? err.message : err);
		return { ok: false, status: 502, error: "doku tidak menjawab" };
	}
	setInvoiceLink(invoice.id, link.url, link.session);
	invoice = invoiceByNumber(invoice.number)!;
	return { ok: true, number: invoice.number, amount: invoice.amount, url: link.url };
}

// --- Notification ---------------------------------------------------------

export interface NotifyFields {
	number: string;
	status: string;
	amount: number;
	channel: string;
}

export function readNotifyFields(raw: Uint8Array | string): NotifyFields {
	let payload: Record<string, unknown> = {};
	try {
		payload = JSON.parse(typeof raw === "string" ? raw : Buffer.from(raw).toString("utf8")) as Record<string, unknown>;
	} catch {
		/* verified-but-mangled body: no fields, no grant */
	}
	const order = (payload.order ?? {}) as Record<string, unknown>;
	const tx = (payload.transaction ?? {}) as Record<string, unknown>;
	const channel = (payload.channel ?? {}) as Record<string, unknown>;
	return {
		number: typeof order.invoice_number === "string" ? order.invoice_number : "",
		status: typeof tx.status === "string" ? tx.status : "",
		amount: Number(order.amount ?? NaN),
		channel: typeof channel.id === "string" ? channel.id : "",
	};
}

export type NotifyResult =
	| { ok: true; status: number; body: Record<string, unknown> }
	| { ok: false; status: number; error: string };

/** Verify DOKU's Signature header over the raw body; constant-time compare. */
export function verifyNotification(raw: Uint8Array, headers: Headers, cfg: DokuConfig, target = DOKU_NOTIFY_TARGET): boolean {
	const clientId = headers.get("client-id") ?? "";
	const requestId = headers.get("request-id") ?? "";
	const timestamp = headers.get("request-timestamp") ?? "";
	const received = headers.get("signature") ?? "";
	if (!cfg.secret || clientId !== cfg.clientId || !requestId || !received) return false;
	const expected = dokuSignature(cfg.secret, signatureComponent(clientId, requestId, timestamp, target, digestBody(raw)));
	return safeEqual(received, expected);
}

/** Mark an invoice paid at most once and extend the host's plan 30 days. */
export function markInvoicePaid(
	number: string,
	amount: number,
	now = Date.now(),
): { granted: boolean; reason?: string } {
	const invoice = invoiceByNumber(number);
	if (!invoice) return { granted: false, reason: "unknown-invoice" };
	if (invoice.status !== "pending") return { granted: false, reason: "already-paid" };
	if (!Number.isFinite(amount) || amount !== invoice.amount) return { granted: false, reason: "amount-mismatch" };
	const plan = paidPlan(invoice.plan);
	if (!plan) return { granted: false, reason: "unknown-plan" };
	const db = roomDb();
	const res = db.prepare("UPDATE invoices SET status = 'paid', paid_at = ? WHERE number = ? AND status = 'pending'").run(now, number);
	if (Number(res.changes) !== 1) return { granted: false, reason: "already-paid" };
	const host = db.prepare("SELECT plan, plan_until FROM hosts WHERE id = ?").get(invoice.host_id) as Record<string, unknown> | undefined;
	if (!host) return { granted: false, reason: "unknown-host" };
	const until = nextPlanUntil(String(host.plan ?? "free"), host.plan_until === null || host.plan_until === undefined ? null : Number(host.plan_until), plan.id, now);
	db.prepare("UPDATE hosts SET plan = ?, plan_until = ? WHERE id = ?").run(plan.id, until, invoice.host_id);
	return { granted: true };
}

/**
 * `POST /api/billing/doku` — unauthenticated by design; the Signature header
 * is the authentication and the digest is taken over the raw bytes.
 * A verified FAILED notification is ignored (payer may retry another channel).
 */
export function handleDokuNotification(raw: Uint8Array, headers: Headers, cfg: DokuConfig = dokuConfig(), now = Date.now()): NotifyResult {
	if (!dokuReady(cfg)) return { ok: false, status: 503, error: "Pembayaran belum dikonfigurasi" };
	const fields = readNotifyFields(raw);
	if (!verifyNotification(raw, headers, cfg)) {
		console.warn(`[billing] notify refused reason=signature invoice=${fields.number} amount=${String(fields.amount)} status=${fields.status} target=${DOKU_NOTIFY_TARGET}`);
		return { ok: false, status: 401, error: "signature tidak sah" };
	}
	let granted = false;
	let reason = "";
	if (fields.status === "SUCCESS" && fields.number) {
		const result = markInvoicePaid(fields.number, fields.amount, now);
		granted = result.granted;
		reason = result.reason ?? "";
		console.info(`[billing] notify accepted invoice=${fields.number} status=${fields.status} channel=${fields.channel} granted=${granted}${reason ? ` reason=${reason}` : ""}`);
	} else {
		console.info(`[billing] notify accepted invoice=${fields.number} status=${fields.status} channel=${fields.channel} granted=false`);
	}
	// Read-only metrics source for /admin (QRIS webhook ok/fail); never blocks the reply.
	try {
		roomDb().prepare("INSERT INTO billing_events (number, status, granted, reason, created_at) VALUES (?, ?, ?, ?, ?)")
			.run(fields.number, fields.status || "UNKNOWN", granted ? 1 : 0, reason, now);
	} catch { /* metrics only */ }
	return { ok: true, status: 200, body: { ok: true, granted } };
}
