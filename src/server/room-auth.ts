/**
 * kuis2 host gate. The guest path (/join/<code>, /api/room/guest|join|answer)
 * is public; every other page and API route needs the shared host password
 * cookie. One password from env, HMAC-signed expiry with a per-boot salt
 * (restart invalidates sessions), constant-time compare.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const COOKIE = "kuis2_host";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Cookie HMAC salt shared across Next's separate route/proxy bundles: created
 * once per container boot (instrumentation) and read from the data dir. */
let cachedSalt: string | null = null;
export function ensureCookieSaltFile(): string {
	const dir = process.env.LH_DATA_DIR || path.join(process.cwd(), "data");
	const file = path.join(dir, ".kuis2-cookie-salt");
	try {
		fs.mkdirSync(dir, { recursive: true });
		const existing = fs.readFileSync(file, "utf8").trim();
		if (existing.length >= 32) return existing;
	} catch { /* create below */ }
	try {
		const salt = randomBytes(24).toString("hex");
		fs.writeFileSync(file, salt, { mode: 0o600, flag: "wx" });
		return salt;
	} catch {
		// race: another worker created it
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

function sign(payload: string, pw: string): string {
	return createHmac("sha256", `${pw}:${bootSalt()}`).update(payload).digest("base64url");
}

export function makeHostCookieValue(pw: string, now = Date.now()): string {
	const exp = String(now + MAX_AGE_MS);
	return `${exp}.${sign(exp, pw)}`;
}

function parseCookies(header: string | null): Record<string, string> {
	const out: Record<string, string> = {};
	if (!header) return out;
	for (const part of header.split(";")) {
		const i = part.indexOf("=");
		if (i < 0) continue;
		const k = part.slice(0, i).trim();
		const v = part.slice(i + 1).trim();
		if (k) out[k] = decodeURIComponent(v);
	}
	return out;
}

export function hostAuthorized(req: Request, env: Record<string, string | undefined> = process.env): boolean {
	const pw = hostPassword(env);
	if (!pw) return false;
	const value = parseCookies(req.headers.get("cookie"))[COOKIE];
	if (!value) return false;
	const dot = value.indexOf(".");
	if (dot <= 0) return false;
	const exp = value.slice(0, dot);
	const sig = value.slice(dot + 1);
	const expected = sign(exp, pw);
	const a = Buffer.from(sig);
	const b = Buffer.from(expected);
	if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
	const expMs = Number(exp);
	return Number.isFinite(expMs) && expMs > Date.now();
}

/** Public paths: login, guest join/room/answer, and the login endpoint. */
export function isPublicPath(pathname: string): boolean {
	if (pathname === "/login" || pathname === "/join" || pathname.startsWith("/join/")) return true;
	if (pathname === "/api/auth/login") return true;
	if (pathname === "/api/room/join" || pathname === "/api/room/guest" || pathname === "/api/room/answer") return true;
	return false;
}

export function loginCookie(req: Request, pw: string): string {
	const host = (req.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
	const loopback = host === "localhost" || host === "127.0.0.1";
	const secure = !loopback && (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "")) === "https";
	return `${COOKIE}=${encodeURIComponent(makeHostCookieValue(pw))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(MAX_AGE_MS / 1000)}${secure ? "; Secure" : ""}`;
}

export function checkPassword(supplied: unknown, env: Record<string, string | undefined> = process.env): boolean {
	const pw = hostPassword(env);
	if (!pw || typeof supplied !== "string") return false;
	const a = Buffer.from(supplied);
	const b = Buffer.from(pw);
	return a.length === b.length && timingSafeEqual(a, b);
}
