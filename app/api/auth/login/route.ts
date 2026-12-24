import { NextResponse } from "next/server";
import { checkPassword, hostPassword, loginCookie, verifyPassword } from "@/src/server/room-auth";
import { hostByEmail, hostById } from "@/src/server";

const attempts = new Map<string, { n: number; reset: number }>();

export async function POST(req: Request) {
	const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "local";
	const now = Date.now();
	const bucket = attempts.get(ip);
	if (bucket && bucket.reset > now && bucket.n >= 10) {
		return NextResponse.json({ error: "Too many attempts" }, { status: 429, headers: { "Retry-After": "300" } });
	}
	const body = (await req.json().catch(() => ({}))) as { email?: unknown; password?: unknown };
	const emailRaw = typeof body.email === "string" ? body.email.trim() : "";
	const password = typeof body.password === "string" ? body.password : "";
	let hostId: string | null = null;
	if (emailRaw) {
		const host = hostByEmail(emailRaw);
		if (host && host.status === "active") {
			if (!host.password_hash) {
				return NextResponse.json(
					{ error: 'Akun ini terdaftar lewat Google. Gunakan "Masuk dengan Google".' },
					{ status: 401, headers: { "Cache-Control": "no-store" } },
				);
			}
			if (verifyPassword(password, host.password_hash)) hostId = host.id;
		}
	} else if (hostPassword() && checkPassword(password)) {
		hostId = "breakglass";
	}
	if (!hostId) {
		const b = bucket && bucket.reset > now ? bucket : { n: 0, reset: now + 5 * 60 * 1000 };
		b.n += 1;
		attempts.set(ip, b);
		return NextResponse.json({ error: emailRaw ? "Wrong email or password" : "Wrong admin password" }, { status: 401 });
	}
	attempts.delete(ip);
	const host = hostById(hostId);
	return NextResponse.json(
		{ ok: true, host: host ? { id: host.id, email: host.email, displayName: host.displayName } : { id: hostId } },
		{ headers: { "Set-Cookie": loginCookie(req, hostId), "Cache-Control": "no-store" } },
	);
}
