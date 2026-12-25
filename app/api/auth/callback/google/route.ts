import { NextResponse } from "next/server";
import { loginCookie } from "@/src/server/room-auth";
import {
	googleConfig, googleRedirectUri, openOAuthState, parseGoogleIdToken, publicOrigin, OAUTH_STATE_COOKIE,
} from "@/src/server/google-oauth";
import { resolveGoogleHost, hostSessionVersion } from "@/src/server";

export const dynamic = "force-dynamic";

function cookieValue(req: Request, name: string): string | undefined {
	const header = req.headers.get("cookie") ?? "";
	for (const part of header.split(";")) {
		const i = part.indexOf("=");
		if (i < 0) continue;
		if (part.slice(0, i).trim() !== name) continue;
		const raw = part.slice(i + 1).trim();
		try { return decodeURIComponent(raw); } catch { return raw; }
	}
	return undefined;
}

function redirect(req: Request, to: string, clearState: boolean): NextResponse {
	const res = NextResponse.redirect(new URL(to, publicOrigin(req)), 302);
	res.headers.set("Cache-Control", "no-store");
	if (clearState) {
		const host = (req.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
		const loopback = host === "localhost" || host === "127.0.0.1";
		const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
		const secure = !loopback && proto === "https";
		res.headers.append("Set-Cookie", `${OAUTH_STATE_COOKIE}=; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`);
	}
	return res;
}

/** Google redirects here with ?code&state. Exchange the code, validate the id_token, set the host cookie. */
export async function GET(req: Request) {
	const url = new URL(req.url);
	const config = googleConfig();
	if (!config) return redirect(req, "/login?google_error=unconfigured", true);
	if (url.searchParams.get("error")) return redirect(req, "/login?google_error=cancelled", true);

	const code = url.searchParams.get("code");
	const state = url.searchParams.get("state");
	const sealed = cookieValue(req, OAUTH_STATE_COOKIE);
	const saved = openOAuthState(sealed);
	if (!code || !state || !saved || saved.s !== state) return redirect(req, "/login?google_error=failed", true);

	let idToken = "";
	try {
		const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
			body: new URLSearchParams({
				code,
				client_id: config.clientId,
				client_secret: config.clientSecret,
				redirect_uri: googleRedirectUri(req),
				grant_type: "authorization_code",
			}).toString(),
			cache: "no-store",
		});
		const tokenBody = (await tokenRes.json().catch(() => ({}))) as { id_token?: unknown };
		if (!tokenRes.ok || typeof tokenBody.id_token !== "string") return redirect(req, "/login?google_error=failed", true);
		idToken = tokenBody.id_token;
	} catch {
		return redirect(req, "/login?google_error=failed", true);
	}

	const claims = parseGoogleIdToken(idToken, config.clientId);
	if (!claims) return redirect(req, "/login?google_error=failed", true);

	const resolved = resolveGoogleHost({ googleSub: claims.sub, email: claims.email, displayName: claims.name });
	if (!resolved.ok) {
		const code = resolved.status === 403 ? "inactive" : resolved.status === 409 ? "conflict" : "failed";
		return redirect(req, `/login?google_error=${code}`, true);
	}

	const res = redirect(req, saved.n, true);
	res.headers.append("Set-Cookie", loginCookie(req, resolved.host.id, hostSessionVersion(resolved.host.id)));
	return res;
}
