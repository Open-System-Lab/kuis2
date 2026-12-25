/**
 * openmastery host gate. Guest join/answer routes stay public; every host page
 * and API route needs a signed session cookie bound to a host account
 * (Google sign-in only; no passwords). The cookie holds hostId + expiry,
 * HMAC-signed with a per-data-dir secret shared across Next's bundles.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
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
	if (hostSession(req)) return true;
	// Test seam: npm test sets KUIS2_TEST_HOST=1 so proxy tests run as the breakglass host.
	return process.env.NODE_ENV === "test" && process.env.KUIS2_TEST_HOST === "1";
}

/** Public paths: login, the legacy auth tombstones (410), guest join/room/answer. */
export function isPublicPath(pathname: string): boolean {
	if (pathname === "/login" || pathname === "/signup" || pathname === "/join" || pathname.startsWith("/join/")) return true;
	if (pathname === "/privasi" || pathname === "/ketentuan" || pathname === "/source") return true;
	if (pathname === "/robots.txt") return true;
	// Login-page proof clips + posters (static, no data).
	if (pathname.startsWith("/proof/")) return true;
	if (pathname === "/api/auth/login" || pathname === "/api/auth/signup") return true; // 410 tombstones
	// Google OAuth handshake (state is a signed SameSite cookie, not a host session).
	if (pathname === "/api/auth/google" || pathname === "/api/auth/callback/google" || pathname === "/api/auth/logout") return true;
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
