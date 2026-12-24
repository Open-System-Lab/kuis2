/**
 * openmastery host gate. Guest join/answer routes stay public; every host page
 * and API route needs a signed session cookie bound to a host account (or
 * the env-password break-glass admin). The cookie holds hostId + expiry,
 * HMAC-signed with a per-data-dir secret shared across Next's bundles.
 */
import { argon2Sync, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const COOKIE = "kuis2_host";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const SALT_FILE = ".kuis2-cookie-salt";

let cachedSalt: string | null = null;
export function ensureCookieSaltFile(): string {
	const dir = process.env.LH_DATA_DIR || path.join(process.cwd(), "data");
	const file = path.join(dir, SALT_FILE);
	try {
		fs.mkdirSync(dir, { recursive: true });
		const existing = fs.readFileSync(file, "utf8").trim();
		if (existing.length >= 32) return existing;
	} catch { /* create below */ }
	try {
		const salt = randomBytes(32).toString("hex");
		fs.writeFileSync(file, salt, { mode: 0o600, flag: "wx" });
		return salt;
	} catch {
		return fs.readFileSync(file, "utf8").trim();
	}
}
function bootSalt(): string {
	if (cachedSalt) return cachedSalt;
	cachedSalt = ensureCookieSaltFile();
	return cachedSalt;
}

export function hostPassword(env: Record<string, string | undefined> = process.env): string | null {
	const pw = env.KUIS2_HOST_PASSWORD;
	return typeof pw === "string" && pw.length >= 8 ? pw : null;
}

function sign(payload: string): Buffer {
	return createHmac("sha256", `openmastery-host-session:${bootSalt()}`).update(payload).digest();
}

export function makeHostCookieValue(hostId: string, now = Date.now()): string {
	const exp = String(now + MAX_AGE_MS);
	const payload = `v2.${Buffer.from(hostId, "utf8").toString("base64url")}.${exp}`;
	const sig = sign(payload).toString("base64url");
	return `${payload}.${sig}`;
}

export function hostIdFromCookieValue(value: string, now = Date.now()): string | null {
	const parts = value.split(".");
	if (parts.length !== 4 || parts[0] !== "v2") return null;
	const payload = parts.slice(0, 3).join(".");
	const supplied = Buffer.from(parts[3] ?? "", "base64url");
	const expected = sign(payload);
	if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
	const exp = Number(parts[2]);
	if (!Number.isFinite(exp) || exp <= now) return null;
	try {
		const hostId = Buffer.from(parts[1] ?? "", "base64url").toString("utf8");
		return /^[A-Za-z0-9_-]{1,80}$/.test(hostId) ? hostId : null;
	} catch {
		return null;
	}
}

function parseCookies(header: string | null): Record<string, string> {
	const out: Record<string, string> = {};
	if (!header) return out;
	for (const part of header.split(";")) {
		const i = part.indexOf("=");
		if (i < 0) continue;
		const k = part.slice(0, i).trim();
		const v = part.slice(i + 1).trim();
		if (k) {
			try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
		}
	}
	return out;
}

export function hostSessionFromCookieHeader(cookieHeader: string | null): { hostId: string } | null {
	const value = parseCookies(cookieHeader)[COOKIE];
	if (!value) return null;
	const hostId = hostIdFromCookieValue(value);
	return hostId ? { hostId } : null;
}

export function hostSession(req: Request): { hostId: string } | null {
	return hostSessionFromCookieHeader(req.headers.get("cookie"));
}

export function hostAuthorized(req: Request): boolean {
	return hostSession(req) !== null;
}

/** Public paths: login/signup, the login/signup endpoints, guest join/room/answer. */
export function isPublicPath(pathname: string): boolean {
	if (pathname === "/login" || pathname === "/signup" || pathname === "/join" || pathname.startsWith("/join/")) return true;
	if (pathname === "/privasi" || pathname === "/ketentuan" || pathname === "/source") return true;
	if (pathname === "/robots.txt") return true;
	// Login-page proof clips + posters (static, no data).
	if (pathname.startsWith("/proof/")) return true;
	if (pathname === "/api/auth/login" || pathname === "/api/auth/signup") return true;
	// Google OAuth handshake (state is a signed SameSite cookie, not a host session).
	if (pathname === "/api/auth/google" || pathname === "/api/auth/callback/google") return true;
	if (pathname === "/api/limits") return true;
	if (pathname === "/api/billing/doku") return true;
	if (pathname === "/api/room/join" || pathname === "/api/room/guest" || pathname === "/api/room/answer") return true;
	return false;
}

export function loginCookie(req: Request, hostId: string): string {
	const host = (req.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
	const loopback = host === "localhost" || host === "127.0.0.1";
	const secure = !loopback && (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "")) === "https";
	return `${COOKIE}=${encodeURIComponent(makeHostCookieValue(hostId))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(MAX_AGE_MS / 1000)}${secure ? "; Secure" : ""}`;
}

export function checkPassword(supplied: unknown, env: Record<string, string | undefined> = process.env): boolean {
	const pw = hostPassword(env);
	if (!pw || typeof supplied !== "string") return false;
	const a = Buffer.from(supplied);
	const b = Buffer.from(pw);
	return a.length === b.length && timingSafeEqual(a, b);
}

/** Argon2id password hashing (Node 26 built-in). Format: argon2id$v=1$m=...,t=...,p=...$salt$tag */
export function hashPassword(password: string): string {
	const nonce = randomBytes(16);
	const memory = 65536, passes = 3, parallelism = 1, tagLength = 32;
	const tag = argon2Sync("argon2id", {
		message: Buffer.from(password, "utf8"), nonce, parallelism, tagLength, memory, passes,
	});
	return `argon2id$v=1$m=${memory},t=${passes},p=${parallelism}$${nonce.toString("base64url")}$${tag.toString("base64url")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
	try {
		const parts = stored.split("$");
		if (parts.length !== 5 || parts[0] !== "argon2id" || parts[1] !== "v=1") return false;
		const params = Object.fromEntries(parts[2]!.split(",").map((kv) => kv.split("="))) as Record<string, string>;
		const memory = Number(params.m), passes = Number(params.t), parallelism = Number(params.p);
		if (![memory, passes, parallelism].every((n) => Number.isInteger(n) && n > 0)) return false;
		const nonce = Buffer.from(parts[3]!, "base64url");
		const expected = Buffer.from(parts[4]!, "base64url");
		if (nonce.length < 8 || expected.length < 16) return false;
		const got = argon2Sync("argon2id", {
			message: Buffer.from(password, "utf8"), nonce, parallelism, tagLength: expected.length, memory, passes,
		});
		return got.length === expected.length && timingSafeEqual(got, expected);
	} catch {
		return false;
	}
}
