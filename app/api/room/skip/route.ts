import { NextResponse } from "next/server";
import { hostRequired, requestHostId as requestHost } from "@/src/server/host-access";
import { getRoomByCode, hostState, skipRoomQuestion } from "@/src/server/rooms";

export async function POST(req: Request) {
	const hostId = requestHost(req);
	if (!hostId) return hostRequired();
	const body = (await req.json().catch(() => ({}))) as { code?: unknown; questionId?: unknown; reveal?: unknown };
	if (typeof body.code !== "string") return NextResponse.json({ error: "code is required" }, { status: 400 });
	const room = getRoomByCode(body.code);
	if (!room || room.hostId !== hostId) return NextResponse.json({ error: "No such room" }, { status: 404 });
	const questionId = typeof body.questionId === "number" ? body.questionId : undefined;
	const res = await skipRoomQuestion(room.code, questionId, body.reveal === true);
	if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
	return NextResponse.json({ ...hostState(room.code), resolution: { resolved: res.resolved } }, { headers: { "Cache-Control": "no-store" } });
}
