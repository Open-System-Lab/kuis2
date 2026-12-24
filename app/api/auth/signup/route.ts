import { NextResponse } from "next/server";
import { hashPassword, loginCookie } from "@/src/server/room-auth";
import { createHost, hostByEmail, hostById, normalizeEmail } from "@/src/server";

const attempts = new Map<string, { n: number; reset: number }>();

export async function POST(req: Request) {
	const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "local";
	const now = Date.now();
	const bucket = attempts.get(ip);
	if (bucket && bucket.reset > now && bucket.n >= 5) {
		return NextResponse.json({ error: "Too many signup attempts" }, { status: 429, headers: { "Retry-After": "300" } });
	}
	const body = (await req.json().catch(() => ({}))) as { email?: unknown; password?: unknown; confirmPassword?: unknown; displayName?: unknown };
	const email = normalizeEmail(body.email);
	const password = typeof body.password === "string" ? body.password : "";
	if (!email) return NextResponse.json({ error: "Enter a valid email address" }, { status: 400 });
	if (password.length < 8 || password.length > 200) {
		return NextResponse.json({ error: "Password must be at least 8 characters" }, { status: 400 });
	}
	if (typeof body.confirmPassword === "string" && body.confirmPassword !== password) {
		return NextResponse.json({ error: "Passwords do not match" }, { status: 400 });
	}
	const result = createHost({
		email,
		passwordHash: hashPassword(password),
		displayName: typeof body.displayName === "string" ? body.displayName : undefined,
	});
	if (!result.ok) {
		if (result.status === 409) {
			const existing = hostByEmail(email);
			if (existing && !existing.password_hash) {
				return NextResponse.json(
					{ error: 'Email ini sudah terdaftar lewat Google. Masuk dengan Google, atau pakai email lain.' },
					{ status: 409 },
				);
			}
			const b = bucket && bucket.reset > now ? bucket : { n: 0, reset: now + 5 * 60 * 1000 };
			b.n += 1;
			attempts.set(ip, b);
		}
		return NextResponse.json({ error: result.error }, { status: result.status });
	}
	const host = hostById(result.host.id) ?? result.host;
	return NextResponse.json(
		{ ok: true, host: { id: host.id, email: host.email, displayName: host.displayName } },
		{ status: 201, headers: { "Set-Cookie": loginCookie(req, host.id), "Cache-Control": "no-store" } },
	);
}
