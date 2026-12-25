import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** POST /api/auth/logout — sign the host out: expire the host cookie and land on /login. */
export async function POST(req: Request) {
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
