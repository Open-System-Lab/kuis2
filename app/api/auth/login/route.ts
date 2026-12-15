import { NextResponse } from "next/server";
import { checkPassword, hostPassword, loginCookie } from "@/src/server/room-auth";

const attempts = new Map<string, { n: number; reset: number }>();

export async function POST(req: Request) {
	const pw = hostPassword();
	if (!pw) return NextResponse.json({ error: "kuis2 host password is not configured" }, { status: 503 });
	const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "local";
	const now = Date.now();
	const bucket = attempts.get(ip);
	if (bucket && bucket.reset > now && bucket.n >= 10) {
		return NextResponse.json({ error: "Too many attempts" }, { status: 429, headers: { "Retry-After": "300" } });
	}
	const body = (await req.json().catch(() => ({}))) as { password?: unknown };
	if (!checkPassword(body.password)) {
		const b = bucket && bucket.reset > now ? bucket : { n: 0, reset: now + 5 * 60 * 1000 };
		b.n += 1;
		attempts.set(ip, b);
		return NextResponse.json({ error: "Wrong password" }, { status: 401 });
	}
	attempts.delete(ip);
	return NextResponse.json({ ok: true }, { headers: { "Set-Cookie": loginCookie(req, pw), "Cache-Control": "no-store" } });
}
