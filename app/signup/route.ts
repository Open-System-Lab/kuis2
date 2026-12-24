import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Google-only signup: /signup no longer exists — send people to /login. */
export function GET(req: Request) {
	const url = new URL(req.url);
	const next = url.searchParams.get("next") || "";
	const dest = new URL("/login", url.origin);
	if (next.startsWith("/") && !next.startsWith("//")) dest.searchParams.set("next", next);
	const res = NextResponse.redirect(dest, 302);
	res.headers.set("Cache-Control", "no-store");
	return res;
}
