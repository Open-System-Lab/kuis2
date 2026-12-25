import { requestHostId } from "@/src/server/host-access";
import { invoiceState, startCheckout } from "@/src/server/billing";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** POST { pack: "paket1" | "paket2" | "paket3" } → one DOKU Checkout link (QRIS). */
export async function POST(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return Response.json({ error: "Host login required" }, { status: 401, headers: NO_STORE });
	const body = (await req.json().catch(() => ({}))) as { pack?: unknown };
	const result = await startCheckout(hostId, body.pack);
	if (!result.ok) return Response.json({ error: result.error }, { status: result.status, headers: NO_STORE });
	const invoice = invoiceState(result.number);
	return Response.json({ number: result.number, amount: result.amount, turns: result.turns, url: result.url, invoice }, { headers: NO_STORE });
}
