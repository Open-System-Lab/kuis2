import { NextResponse } from "next/server";
import { guestState } from "@/src/server/rooms";

export async function GET(req: Request) {
	const url = new URL(req.url);
	const code = url.searchParams.get("code");
	if (!code) return NextResponse.json({ error: "code is required" }, { status: 400 });
	const state = guestState(code, url.searchParams.get("guestId") || undefined);
	if (!state) return NextResponse.json({ error: "No such room" }, { status: 404 });
	return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
}
