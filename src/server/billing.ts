/**
 * DOKU Checkout billing (QRIS on the DOKU-hosted checkout page) for prepaid
 * credit packs: mint a one-time payment link, verify DOKU's signed HTTP
 * notification, mark the invoice paid at most once and add its turns to the
 * host's credit ledger. Proven wire shape from the pitura project
 * (work/w13-akun server-rs/src/billing.rs).
 *
 * Signature (DOKU non-SNAP "Signature Component from Request Header"):
 *   Digest    = base64(sha256(body))
 *   Signature = "HMACSHA256=" + base64(hmac_sha256(secret,
 *                 "Client-Id:<id>\nRequest-Id:<id>\nRequest-Timestamp:<iso8601Z>\n"
 *                 + "Request-Target:<path>\nDigest:<digest>"))
 *
 * Env: DOKU_CLIENT_ID, DOKU_SECRET_KEY, DOKU_ENV=sandbox|production,
 *      DOKU_NOTIFY_TARGET (default /api/billing/doku),
 *      DOKU_NOTIFY_URL (override_notification_url, default <KUIS2_PUBLIC_URL>/api/billing/doku),
 *      DOKU_PAYMENT_TARGET (default /checkout/v1/payment).
 */
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { roomDb } from "./rooms.ts";
import { packDef } from "../core/plans.ts";
import { grantCredits, hostCreditBalance } from "./turn-limits.ts";

export const DOKU_PAYMENT_TARGET = "/checkout/v1/payment";
/** Path DOKU signs as Request-Target for a notification (override: DOKU_NOTIFY_TARGET). Live path is /api/billing/doku (Pitura's channel path, override URL host-only). */
export const DOKU_NOTIFY_TARGET = "/api/billing/doku";
/** 24 h payment window, DOKU's unit is minutes. */
const DUE_MINUTES = 1440;
const DUE_MS = DUE_MINUTES * 60_000;
const MINT_TIMEOUT_MS = 15_000;

function envTrim(env: Record<string, string | undefined>, name: string): string {
	return String(env[name] ?? "").trim().replace(/^"(.*)"$/, "$1");
}

export function dokuNotifyTarget(env: Record<string, string | undefined> = process.env): string {
	return envTrim(env, "DOKU_NOTIFY_TARGET") || DOKU_NOTIFY_TARGET;
}

export function dokuPaymentTarget(env: Record<string, string | undefined> = process.env): string {
	return envTrim(env, "DOKU_PAYMENT_TARGET") || DOKU_PAYMENT_TARGET;
}

/** Where DOKU's result page sends the payer back to; the return route reads
 * the invoice from the DB and redirects to /billing/selesai?number=. */
export function returnUrlFor(invoiceNumber: string, base = process.env.KUIS2_PUBLIC_URL || "https://kuis2.fitrafep.com"): string {
	return `${base.replace(/\/$/, "")}/api/billing/doku/return?number=${encodeURIComponent(invoiceNumber)}`;
}

/** Per-order DOKU notification override: Pitura's channel notification path is
 * /api/billing/doku, and DOKU only accepts an override URL with the same path,
 * so the host in this URL is what changes. */
export function overrideNotificationUrl(env: Record<string, string | undefined> = process.env): string {
	const explicit = envTrim(env, "DOKU_NOTIFY_URL");
	if (explicit) return explicit;
	const base = envTrim(env, "KUIS2_PUBLIC_URL") || "https://openmastery.app";
	return `${base.replace(/\/$/, "")}/api/billing/doku`;
}

export interface DokuConfig {
	clientId: string;
	secret: string;
	base: string;
}

export function dokuConfig(env: Record<string, string | undefined> = process.env): DokuConfig {
	const sandbox = envTrim(env, "DOKU_ENV").toLowerCase() === "sandbox";
	return {
		clientId: envTrim(env, "DOKU_CLIENT_ID"),
		secret: envTrim(env, "DOKU_SECRET_KEY"),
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

export interface InvoiceRow {
	id: number;
	number: string;
	hostId: string;
	/** Pack id ("paket1" | "paket2" | "paket3"); stored in the `plan` column. */
	pack: string;
	amount: number;
	status: string;
	dokuUrl: string;
	dokuSession: string;
	createdAt: number;
	paidAt: number | null;
}

function toInvoice(r: Record<string, unknown>): InvoiceRow {
	return {
		id: Number(r.id),
		number: String(r.number),
		hostId: String(r.host_id),
		pack: String(r.plan),
		amount: Number(r.amount),
		status: String(r.status),
		dokuUrl: String(r.doku_url ?? ""),
		dokuSession: String(r.doku_session ?? ""),
		createdAt: Number(r.created_at),
		paidAt: r.paid_at === null || r.paid_at === undefined ? null : Number(r.paid_at),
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

function openInvoice(hostId: string, pack?: string): InvoiceRow | null {
	const r = (pack
		? roomDb().prepare("SELECT * FROM invoices WHERE host_id = ? AND plan = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(hostId, pack)
		: roomDb().prepare("SELECT * FROM invoices WHERE host_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(hostId)) as
		| Record<string, unknown>
		| undefined;
	return r ? toInvoice(r) : null;
}

function createInvoice(hostId: string, pack: string, amount: number, now: number): InvoiceRow {
	const number = invoiceNumber(now);
	roomDb()
		.prepare("INSERT INTO invoices (number, host_id, plan, amount, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)")
		.run(number, hostId, pack, amount, now);
	return invoiceByNumber(number)!;
}

function setInvoiceLink(id: number, url: string, session: string): void {
	roomDb().prepare("UPDATE invoices SET doku_url = ?, doku_session = ? WHERE id = ?").run(url, session, id);
}

export interface InvoiceState {
	number: string;
	pack: string;
	turns: number;
	amount: number;
	status: string;
	paidAt: number | null;
}

/** Read one invoice from the DB (used by /api/billing?number= and the return route). */
export function invoiceState(number: string): InvoiceState | null {
	const inv = invoiceByNumber(number);
	if (!inv) return null;
	const pack = packDef(inv.pack);
	return { number: inv.number, pack: inv.pack, turns: pack?.turns ?? 0, amount: inv.amount, status: inv.status, paidAt: inv.paidAt };
}

export interface BillingStatus {
	role: string;
	configured: boolean;
	/** Prepaid turn balance (credit_ledger sum, >= 0). */
	credits: number;
	open: { number: string; pack: string; turns: number; amount: number; url: string; createdAt: number; expiresAt: number; state: string } | null;
}

export function billingStatus(hostId: string, cfg = dokuConfig(), now = Date.now()): BillingStatus {
	const open = openInvoice(hostId);
	const expiresAt = open ? open.createdAt + DUE_MS : 0;
	return {
		role: hostRole(hostId),
		configured: dokuReady(cfg),
		credits: hostCreditBalance(hostId),
		open: open
			? {
					number: open.number,
					pack: open.pack,
					turns: packDef(open.pack)?.turns ?? 0,
					amount: open.amount,
					url: open.dokuUrl,
					createdAt: open.createdAt,
					expiresAt,
					state: expiresAt > now ? "pending" : "expired",
				}
			: null,
	};
}

function hostRole(hostId: string): string {
	const r = roomDb().prepare("SELECT role FROM hosts WHERE id = ?").get(hostId) as Record<string, unknown> | undefined;
	return typeof r?.role === "string" ? r.role : "host";
}

// --- DOKU mint ------------------------------------------------------------

export async function mintDokuLink(
	cfg: DokuConfig,
	number: string,
	amount: number,
	fetchImpl: typeof fetch = fetch,
	now = Date.now(),
	target = dokuPaymentTarget(),
): Promise<{ url: string; session: string }> {
	const body = JSON.stringify({
		order: { amount, invoice_number: number, callback_url_result: returnUrlFor(number) },
		payment: { payment_due_date: DUE_MINUTES },
		additional_info: { override_notification_url: overrideNotificationUrl() },
	});
	const requestId = randomUUID();
	const timestamp = dokuStamp(now);
	const signature = dokuSignature(cfg.secret, signatureComponent(cfg.clientId, requestId, timestamp, target, digestBody(body)));
	const resp = await fetchImpl(`${cfg.base}${target}`, {
		method: "POST",
		headers: {
			"Client-Id": cfg.clientId,
			"Request-Id": requestId,
			"Request-Timestamp": timestamp,
			"Request-Target": target,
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
	| { ok: true; number: string; amount: number; turns: number; url: string }
	| { ok: false; status: number; error: string };

export async function startCheckout(
	hostId: string,
	packInput: unknown,
	cfg: DokuConfig = dokuConfig(),
	now = Date.now(),
	fetchImpl: typeof fetch = fetch,
): Promise<CheckoutResult> {
	const pack = packDef(typeof packInput === "string" ? packInput : null);
	if (!pack) return { ok: false, status: 400, error: "Paket tidak tersedia" };
	if (!dokuReady(cfg)) return { ok: false, status: 503, error: "Pembayaran belum dikonfigurasi" };

	expireStaleInvoices(hostId, now);
	let invoice = openInvoice(hostId, pack.id) ?? createInvoice(hostId, pack.id, pack.priceIdr, now);
	if (invoice.dokuUrl) return { ok: true, number: invoice.number, amount: invoice.amount, turns: pack.turns, url: invoice.dokuUrl };
	let link: { url: string; session: string };
	try {
		link = await mintDokuLink(cfg, invoice.number, invoice.amount, fetchImpl, now);
	} catch (err) {
		console.error(`[billing] mint ${invoice.number}:`, err instanceof Error ? err.message : err);
		return { ok: false, status: 502, error: "doku tidak menjawab" };
	}
	setInvoiceLink(invoice.id, link.url, link.session);
	invoice = invoiceByNumber(invoice.number)!;
	return { ok: true, number: invoice.number, amount: invoice.amount, turns: pack.turns, url: link.url };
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
export function verifyNotification(raw: Uint8Array, headers: Headers, cfg: DokuConfig, target = dokuNotifyTarget()): boolean {
	const clientId = headers.get("client-id") ?? "";
	const requestId = headers.get("request-id") ?? "";
	const timestamp = headers.get("request-timestamp") ?? "";
	const received = headers.get("signature") ?? "";
	if (!cfg.secret || clientId !== cfg.clientId || !requestId || !received) return false;
	const expected = dokuSignature(cfg.secret, signatureComponent(clientId, requestId, timestamp, target, digestBody(raw)));
	return safeEqual(received, expected);
}

/** Mark an invoice paid at most once and grant its pack's turns to the host ledger. */
export function markInvoicePaid(
	number: string,
	amount: number,
	now = Date.now(),
): { granted: boolean; reason?: string; credits?: number } {
	const invoice = invoiceByNumber(number);
	if (!invoice) return { granted: false, reason: "unknown-invoice" };
	if (invoice.status !== "pending") return { granted: false, reason: "already-paid" };
	if (!Number.isFinite(amount) || amount !== invoice.amount) return { granted: false, reason: "amount-mismatch" };
	const pack = packDef(invoice.pack);
	if (!pack) return { granted: false, reason: "unknown-pack" };
	const db = roomDb();
	const res = db.prepare("UPDATE invoices SET status = 'paid', paid_at = ? WHERE number = ? AND status = 'pending'").run(now, number);
	if (Number(res.changes) !== 1) return { granted: false, reason: "already-paid" };
	// credit_ledger has UNIQUE(ref) WHERE reason='pack': even a retry that got
	// past the status guard cannot add the same invoice's turns twice.
	grantCredits(invoice.hostId, pack.turns, "pack", invoice.number, now);
	return { granted: true, credits: pack.turns };
}

/**
 * `POST /api/billing/doku[/notify]` — unauthenticated by design; the Signature
 * header is the authentication and the digest is taken over the raw bytes.
 * `target` is the path DOKU posted to (the path it signs as Request-Target).
 * A verified FAILED notification is ignored (payer may retry another channel).
 */
export function handleDokuNotification(
	raw: Uint8Array,
	headers: Headers,
	cfg: DokuConfig = dokuConfig(),
	now = Date.now(),
	target = dokuNotifyTarget(),
): NotifyResult {
	if (!dokuReady(cfg)) return { ok: false, status: 503, error: "Pembayaran belum dikonfigurasi" };
	const fields = readNotifyFields(raw);
	if (!verifyNotification(raw, headers, cfg, target)) {
		console.warn(`[billing] notify refused reason=signature invoice=${fields.number} amount=${String(fields.amount)} status=${fields.status} target=${target}`);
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
