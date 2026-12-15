import { NextResponse } from "next/server";
import { guestState, joinGuest } from "@/src/server/rooms";

export async function POST(req: Request) {
	const body = (await req.json().catch(() => ({}))) as { code?: unknown; name?: unknown };
	if (typeof body.code !== "string") return NextResponse.json({ error: "code is required" }, { status: 400 });
	const res = joinGuest(body.code, body.name);
	if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
	return NextResponse.json({ guestId: res.guestId, name: res.name, code: body.code.toUpperCase() });
}

export async function GET(req: Request) {
	const url = new URL(req.url);
	const code = url.searchParams.get("code");
	if (!code) return NextResponse.json({ error: "code is required" }, { status: 400 });
	const state = guestState(code, url.searchParams.get("guestId") || undefined);
	if (!state) return NextResponse.json({ error: "No such room" }, { status: 404 });
	return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
}
