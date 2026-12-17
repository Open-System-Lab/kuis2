import { graphView, hostOwnsChat, hostRequired, requestHostId } from "@/src/server";

/**
 * The home graph view's data endpoint (W4; vision §1 "Home page") — thin
 * transport: the server entry (src/server/graph.ts) returns nodes, edges,
 * session provenance, and per-session understanding observations.
 */

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	const snap = graphView();
	const sessions = Object.fromEntries(Object.entries(snap.sessions).filter(([id]) => hostOwnsChat(id, hostId)));
	const nodeSessions = Object.fromEntries(
		Object.entries(snap.nodeSessions).map(([nodeId, ids]) => [nodeId, ids.filter((id) => hostOwnsChat(id, hostId))]).filter(([, ids]) => (ids as string[]).length > 0),
	);
	return Response.json({ ...snap, sessions, nodeSessions });
}
