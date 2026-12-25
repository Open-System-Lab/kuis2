import { NextResponse } from "next/server";
import { requestHostId, revokeHostSessions } from "@/src/server";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/logout — sign the host out server-side too: bump
 * hosts.session_version so every cookie minted before this request fails
 * hostIdFromCookieHeader (proxy + every route), then expire the cookie.
 */
export async function POST(req: Request) {
	const hostId = requestHostId(req);
	if (hostId && hostId !== "breakglass") revokeHostSessions(hostId);
	const host = (req.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
	const loopback = host === "localhost" || host === "127.0.0.1";
	const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
	const secure = !loopback && proto === "https";
	const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
	res.headers.append(
		"Set-Cookie",
		`kuis2_host=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`,
	);
	return res;
}
