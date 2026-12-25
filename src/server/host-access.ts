import { hostSessionFromCookieHeader } from "./room-auth.ts";
import { hostById, hostOwnsChat, getRoomByChat, getRoomByCode, hostSessionVersion } from "./rooms.ts";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Resolve the signed cookie value to a usable host id (active account). */
export function hostIdFromCookieHeader(cookieHeader: string | null): string | null {
	const session = hostSessionFromCookieHeader(cookieHeader);
	if (!session) return null;
	// Legacy signed breakglass cookie (no new ones can be minted; the 7-day cookie expires on its own).
	if (session.hostId === "breakglass") return "breakglass";
	const host = hostById(session.hostId);
	if (!host || host.status !== "active") return null;
	// Logout bumps hosts.session_version: any cookie minted before that is dead.
	if (hostSessionVersion(host.id) !== session.version) return null;
	return host.id;
}

export function requestHostId(req: Request): string | null {
	const id = hostIdFromCookieHeader(req.headers.get("cookie"));
	if (id) return id;
	// Test seam: npm test sets KUIS2_TEST_HOST=1; route tests call handlers
	// directly without cookies and run as the legacy breakglass host.
	if (process.env.NODE_ENV === "test" && process.env.KUIS2_TEST_HOST === "1") return "breakglass";
	return null;
}

export function hostRequired(): Response {
	return Response.json({ error: "Host login required" }, { status: 401, headers: NO_STORE });
}

export function notFound(): Response {
	return Response.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
}

/** Ownership gate: unknown chats and other hosts' chats both look 404. */
export function ownChat(req: Request, chatId: string): { hostId: string } | Response {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	if (!hostOwnsChat(chatId, hostId)) return notFound();
	return { hostId };
}

export function ownChatByCode(req: Request, code: string): { hostId: string; code: string } | Response {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	const room = getRoomByCode(code);
	if (!room || room.hostId !== hostId) return notFound();
	return { hostId, code: room.code };
}

export function ownChatByChatId(req: Request, chatId: string): { hostId: string; code: string } | Response {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	const room = getRoomByChat(chatId);
	if (!room || room.hostId !== hostId) return notFound();
	return { hostId, code: room.code };
}

export function isResponse(value: unknown): value is Response {
	return value instanceof Response;
}
