import { NextResponse } from "next/server";
import { hostSession } from "@/src/server/room-auth";
import {
	googleConfig, googleRedirectUri, newOAuthState, publicOrigin, sealOAuthState, sanitizeNext, OAUTH_STATE_COOKIE, OAUTH_STATE_MAX_AGE_S,
} from "@/src/server/google-oauth";

export const dynamic = "force-dynamic";

/** Start Google sign-in: mint signed state cookie, redirect to Google consent. */
export async function GET(req: Request) {
	const url = new URL(req.url);
	const next = sanitizeNext(url.searchParams.get("next"));
	const config = googleConfig();
	if (!config) return redirectTo(req, `/login?google_error=unconfigured`);
	if (hostSession(req)) return redirectTo(req, "/");

	const state = newOAuthState(next);
	const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
	authUrl.searchParams.set("client_id", config.clientId);
	authUrl.searchParams.set("redirect_uri", googleRedirectUri(req));
	authUrl.searchParams.set("response_type", "code");
	authUrl.searchParams.set("scope", "openid email profile");
	authUrl.searchParams.set("state", state.s);
	authUrl.searchParams.set("prompt", "select_account");

	const res = NextResponse.redirect(authUrl.toString(), 302);
	res.headers.set("Cache-Control", "no-store");
	res.headers.set("Set-Cookie", stateCookie(req, sealOAuthState(state), OAUTH_STATE_MAX_AGE_S));
	return res;
}

function stateCookie(req: Request, value: string, maxAge: number): string {
	const host = (req.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
	const loopback = host === "localhost" || host === "127.0.0.1";
	const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
	const secure = !loopback && proto === "https";
	return `${OAUTH_STATE_COOKIE}=${encodeURIComponent(value)}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

function redirectTo(req: Request, to: string): NextResponse {
	const res = NextResponse.redirect(new URL(to, publicOrigin(req)), 302);
	res.headers.set("Cache-Control", "no-store");
	return res;
}
