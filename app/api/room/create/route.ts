import { NextResponse } from "next/server";
import { hostAuthorized } from "@/src/server/room-auth";
import { createRoom, joinUrlFor } from "@/src/server/rooms";

export async function POST(req: Request) {
	if (!hostAuthorized(req)) return NextResponse.json({ error: "Host login required" }, { status: 401 });
	const body = (await req.json().catch(() => ({}))) as { chatId?: unknown };
	if (typeof body.chatId !== "string") return NextResponse.json({ error: "chatId is required" }, { status: 400 });
	const res = createRoom(body.chatId);
	if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
	return NextResponse.json({ code: res.room.code, chatId: res.room.chatId, joinUrl: joinUrlFor(res.room.code) });
}
