import { handleChatRequest, createRoom, getChat } from "@/src/server";

export async function POST(req: Request) {
	// Mint the session's room as soon as the first prompt is accepted (the host
	// chat record is the source of truth for the room's chat binding).
	try {
		const body = await req.clone().json() as { chatId?: unknown };
		if (typeof body.chatId === "string" && getChat(body.chatId)) createRoom(body.chatId);
	} catch { /* malformed body is handled by handleChatRequest */ }
	return handleChatRequest(req);
}
