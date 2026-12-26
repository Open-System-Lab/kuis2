import { chatAudience, handleChatRequest, createRoom, getChat, hostOwnsChat, hostRequired, requestHostId } from "@/src/server";

export async function POST(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	// Mint the session's room as soon as the first prompt is accepted (the host
	// chat record is the source of truth for the room's chat binding). The
	// ownership check is server-side: another host's chat is simply not found.
	try {
		const body = await req.clone().json() as { chatId?: unknown };
		if (typeof body.chatId === "string" && getChat(body.chatId)) {
			if (!hostOwnsChat(body.chatId, hostId)) return Response.json({ error: "Unknown chat" }, { status: 404 });
			// Only presenter sessions own a room; a Mandiri session stays
			// code-less (solo -> room is the explicit /api/room/create action).
			if (chatAudience(body.chatId) === "room") createRoom(body.chatId, hostId);
		}
	} catch { /* malformed body is handled by handleChatRequest */ }
	return handleChatRequest(req);
}
