import { getRoomByChat, hostEntitlement, hostOwnsChat } from "@/src/server/rooms";
import { requestHostId } from "@/src/server/host-access";
import { turnUsageFor } from "@/src/server/turn-limits";
import { FREE_PLAN_COPY, TURN_LIMITS } from "@/src/core/turn-limits";
import { publicPlans, publicPriceCopy } from "@/src/core/plans";
import { dokuConfig, dokuReady } from "@/src/server/billing";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Public counter config for the landing copy + price table; with `?chatId=` it
 * also carries the signed-in host's live usage for that room (the in-room
 * upgrade wall). Numbers always come from src/core/turn-limits.ts +
 * src/core/plans.ts.
 */
export async function GET(req: Request) {
	const limits = {
		weekly: TURN_LIMITS.weekly,
		perSession: TURN_LIMITS.perSession,
		resetLabel: TURN_LIMITS.resetLabel,
		tzOffsetMinutes: TURN_LIMITS.tzOffsetMinutes,
		copy: FREE_PLAN_COPY,
	};
	const chatId = new URL(req.url).searchParams.get("chatId");
	// Price UI renders only when DOKU checkout can actually mint a payment.
	const checkoutReady = dokuReady(dokuConfig());
	const plans = publicPlans();
	const priceCopy = publicPriceCopy();
	if (!chatId) return Response.json({ limits, plans, priceCopy, checkoutReady }, { headers: NO_STORE });
	const hostId = requestHostId(req);
	if (!hostId) return Response.json({ error: "Host login required" }, { status: 401, headers: NO_STORE });
	// Legacy chats without a room mapping still need to load their wall.
	const room = getRoomByChat(chatId);
	if (!hostOwnsChat(chatId, hostId) && (!room || room.hostId !== hostId)) {
		return Response.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
	}
	const ent = hostEntitlement(hostId);
	return Response.json(
		{ limits, plans, priceCopy, checkoutReady, plan: ent.plan, planUntil: ent.planUntil, usage: turnUsageFor(hostId, chatId) },
		{ headers: NO_STORE },
	);
}
