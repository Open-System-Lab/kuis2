import { createRoom, joinUrlFor, ownChat } from "@/src/server";

export async function POST(req: Request) {
	const body = (await req.json().catch(() => ({}))) as { chatId?: unknown };
	if (typeof body.chatId !== "string") return Response.json({ error: "chatId is required" }, { status: 400 });
	const gate = ownChat(req, body.chatId);
	if (gate instanceof Response) return gate;
	const res = createRoom(body.chatId, gate.hostId);
	if (!res.ok) return Response.json({ error: res.error }, { status: res.status });
	return Response.json({ code: res.room.code, chatId: res.room.chatId, joinUrl: joinUrlFor(res.room.code) });
}
