import { requestHostId } from "@/src/server/host-access";
import { billingStatus, dokuConfig, dokuReady, invoiceState } from "@/src/server/billing";
import { publicPlans, publicPriceCopy } from "@/src/core/plans";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** The signed-in host's credits + open invoice; `?number=OM-...` also carries
 * that invoice's DB state (the /billing/selesai poll). */
export async function GET(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return Response.json({ error: "Host login required" }, { status: 401, headers: NO_STORE });
	const number = new URL(req.url).searchParams.get("number");
	const invoice = number ? invoiceState(number) : null;
	return Response.json(
		{ ...billingStatus(hostId), invoice, plans: publicPlans(), priceCopy: publicPriceCopy(), checkoutReady: dokuReady(dokuConfig()) },
		{ headers: NO_STORE },
	);
}
