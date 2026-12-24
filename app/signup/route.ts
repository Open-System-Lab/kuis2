import { NextResponse } from "next/server";
import { publicOrigin, sanitizeNext } from "@/src/server/google-oauth";

export const dynamic = "force-dynamic";

/** Google-only signup: /signup no longer exists — send people to /login. */
export function GET(req: Request) {
	const next = sanitizeNext(new URL(req.url).searchParams.get("next"));
	const dest = new URL("/login", publicOrigin(req));
	if (next !== "/") dest.searchParams.set("next", next);
	const res = NextResponse.redirect(dest, 302);
	res.headers.set("Cache-Control", "no-store");
	return res;
}
