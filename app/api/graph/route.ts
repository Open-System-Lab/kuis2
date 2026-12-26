import { graphViewForHost, hostRequired, requestHostId } from "@/src/server";

/**
 * The home graph view's data endpoint (W4; vision §1 "Home page") — thin
 * transport: the server entry (src/server/graph.ts) returns nodes, edges,
 * session provenance, and per-session understanding observations.
 */

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	const snap = graphViewForHost(hostId);
	return Response.json(snap);
}
