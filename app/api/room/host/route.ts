import { NextResponse } from "next/server";
import { hostRequired, requestHostId } from "@/src/server/host-access";
import { getRoomByChat, getRoomByCode, hostState, joinUrlFor } from "@/src/server/rooms";

export async function GET(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	const url = new URL(req.url);
	const chatId = url.searchParams.get("chatId");
	let code = url.searchParams.get("code");
	if (!code && chatId) {
		const room = getRoomByChat(chatId);
		if (!room || room.hostId !== hostId) return NextResponse.json({ error: "No room for this session" }, { status: 404 });
		code = room.code;
	}
	if (!code) return NextResponse.json({ error: "code or chatId is required" }, { status: 400 });
	const room = getRoomByCode(code);
	if (!room || room.hostId !== hostId) return NextResponse.json({ error: "No such room" }, { status: 404 });
	const state = hostState(room.code);
	if (!state) return NextResponse.json({ error: "No such room" }, { status: 404 });
	return NextResponse.json({ ...state, joinUrl: joinUrlFor(String(state.code)) }, { headers: { "Cache-Control": "no-store" } });
}
