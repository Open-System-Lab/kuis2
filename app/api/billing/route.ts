import { requestHostId } from "@/src/server/host-access";
import { billingStatus, dokuConfig, dokuReady } from "@/src/server/billing";
import { publicPlans, publicPriceCopy } from "@/src/core/plans";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** The signed-in host's plan + the public price table. */
export async function GET(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return Response.json({ error: "Host login required" }, { status: 401, headers: NO_STORE });
	return Response.json({ ...billingStatus(hostId), plans: publicPlans(), priceCopy: publicPriceCopy(), checkoutReady: dokuReady(dokuConfig()) }, { headers: NO_STORE });
}
