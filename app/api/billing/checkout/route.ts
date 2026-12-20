import { requestHostId } from "@/src/server/host-access";
import { startCheckout } from "@/src/server/billing";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** POST { plan: "mandiri" | "guru" } → one DOKU Checkout link (QRIS). */
export async function POST(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return Response.json({ error: "Host login required" }, { status: 401, headers: NO_STORE });
	const body = (await req.json().catch(() => ({}))) as { plan?: unknown };
	const result = await startCheckout(hostId, body.plan);
	if (!result.ok) return Response.json({ error: result.error }, { status: result.status, headers: NO_STORE });
	return Response.json({ number: result.number, amount: result.amount, url: result.url }, { headers: NO_STORE });
}
