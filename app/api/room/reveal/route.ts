import { NextResponse } from "next/server";
import { hostAuthorized } from "@/src/server/room-auth";
import { hostRevealRoom, hostState } from "@/src/server/rooms";

export async function POST(req: Request) {
	if (!hostAuthorized(req)) return NextResponse.json({ error: "Host login required" }, { status: 401 });
	const body = (await req.json().catch(() => ({}))) as { code?: unknown; questionId?: unknown; force?: unknown };
	if (typeof body.code !== "string") return NextResponse.json({ error: "code is required" }, { status: 400 });
	const questionId = typeof body.questionId === "number" ? body.questionId : undefined;
	const res = await hostRevealRoom(body.code, questionId, body.force === true);
	if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
	const state = hostState(body.code);
	return NextResponse.json({ ...state, resolution: { revealed: res.revealed, resolved: res.resolved } }, { headers: { "Cache-Control": "no-store" } });
}
