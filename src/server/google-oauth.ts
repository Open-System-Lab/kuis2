/**
 * Direct Google OAuth 2.0 / OpenID Connect (authorization-code flow) for host
 * accounts. No provider SDK and no Supabase: three fetch/redirect hops and the
 * existing signed host cookie. Credentials come from env only.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { ensureCookieSaltFile } from "./room-auth.ts";

export const OAUTH_STATE_COOKIE = "kuis2_oauth_state";
export const OAUTH_STATE_MAX_AGE_S = 600;

export interface GoogleConfig { clientId: string; clientSecret: string }

export function googleConfig(env: Record<string, string | undefined> = process.env): GoogleConfig | null {
	const clientId = env.GOOGLE_CLIENT_ID?.trim();
	const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
	return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Public origin for redirect_uri: KUIS2_PUBLIC_URL when set, else the request's host. */
export function publicOrigin(req: Request, env: Record<string, string | undefined> = process.env): string {
	const configured = env.KUIS2_PUBLIC_URL?.trim();
	if (configured) return configured.replace(/\/+$/, "");
	const host = (req.headers.get("host") ?? "localhost").split(":")[0]!.toLowerCase();
	const loopback = host === "localhost" || host === "127.0.0.1";
	const proto = req.headers.get("x-forwarded-proto") ?? (loopback ? "http" : "https");
	return `${proto}://${req.headers.get("host") ?? host}`;
}

export function googleRedirectUri(req: Request, env: Record<string, string | undefined> = process.env): string {
	return `${publicOrigin(req, env)}/api/auth/callback/google`;
}

export function sanitizeNext(next: string | null): string {
	return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

function stateKey(): Buffer {
	return createHmac("sha256", `openmastery-oauth-state:${ensureCookieSaltFile()}`).digest();
}

export interface OAuthState { s: string; n: string; t: number }

export function newOAuthState(next: string): OAuthState {
	return { s: randomBytes(24).toString("base64url"), n: sanitizeNext(next), t: Date.now() };
}

export function sealOAuthState(state: OAuthState): string {
	const payload = Buffer.from(JSON.stringify(state), "utf8").toString("base64url");
	const sig = createHmac("sha256", stateKey()).update(payload).digest("base64url");
	return `${payload}.${sig}`;
}

export function openOAuthState(value: string | undefined, now = Date.now()): OAuthState | null {
	if (!value) return null;
	const dot = value.lastIndexOf(".");
	if (dot <= 0) return null;
	const payload = value.slice(0, dot);
	const supplied = Buffer.from(value.slice(dot + 1), "base64url");
	const expected = createHmac("sha256", stateKey()).update(payload).digest();
	if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
	try {
		const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<OAuthState>;
		if (typeof parsed.s !== "string" || !parsed.s || typeof parsed.t !== "number") return null;
		if (now - parsed.t > OAUTH_STATE_MAX_AGE_S * 1000 || parsed.t - now > 60_000) return null;
		return { s: parsed.s, n: sanitizeNext(typeof parsed.n === "string" ? parsed.n : "/"), t: parsed.t };
	} catch {
		return null;
	}
}

export interface GoogleClaims { sub: string; email: string; emailVerified: boolean; name?: string }

/**
 * Decode and validate the claims of the id_token Google's token endpoint
 * returned over TLS (OIDC Core §3.1.3.7 allows TLS server validation instead of
 * re-verifying the signature). Rejects wrong audience, issuer, expiry, or an
 * unverified email.
 */
export function parseGoogleIdToken(idToken: string, clientId: string, now = Date.now()): GoogleClaims | null {
	const parts = idToken.split(".");
	if (parts.length !== 3) return null;
	let claims: Record<string, unknown>;
	try {
		claims = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as Record<string, unknown>;
	} catch {
		return null;
	}
	const iss = String(claims.iss ?? "");
	if (iss !== "https://accounts.google.com" && iss !== "accounts.google.com") return null;
	const aud = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud ?? "")];
	if (!aud.includes(clientId)) return null;
	const exp = Number(claims.exp);
	if (!Number.isFinite(exp) || exp * 1000 <= now) return null;
	const iat = Number(claims.iat);
	if (Number.isFinite(iat) && iat * 1000 > now + 5 * 60 * 1000) return null;
	const sub = typeof claims.sub === "string" ? claims.sub : "";
	const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
	if (!sub || !email) return null;
	const emailVerified = claims.email_verified === true || claims.email_verified === "true";
	if (!emailVerified) return null;
	return { sub, email, emailVerified, name: typeof claims.name === "string" ? claims.name : undefined };
}
