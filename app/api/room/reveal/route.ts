import { NextResponse } from "next/server";
import { hostRequired, requestHostId as requestHost } from "@/src/server/host-access";
import { getRoomByCode, hostRevealRoom, hostState } from "@/src/server/rooms";

export async function POST(req: Request) {
	const hostId = requestHost(req);
	if (!hostId) return hostRequired();
	const body = (await req.json().catch(() => ({}))) as { code?: unknown; questionId?: unknown; force?: unknown };
	if (typeof body.code !== "string") return NextResponse.json({ error: "code is required" }, { status: 400 });
	const room = getRoomByCode(body.code);
	if (!room || room.hostId !== hostId) return NextResponse.json({ error: "No such room" }, { status: 404 });
	const questionId = typeof body.questionId === "number" ? body.questionId : undefined;
	const res = await hostRevealRoom(room.code, questionId, body.force === true);
	if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
	const state = hostState(room.code);
	return NextResponse.json({ ...state, resolution: { revealed: res.revealed, resolved: res.resolved } }, { headers: { "Cache-Control": "no-store" } });
}
