import { requestHostId } from "@/src/server/host-access";
import { isAdminHost, adminMetrics } from "@/src/server/admin";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/admin — operator-only, read-only metrics. `?probe=1` answers just
 * `{admin}` for the sidebar link. Non-admin hosts get 404 (route does not
 * exist for them); guests get 403.
 */
export async function GET(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return Response.json({ error: "Forbidden" }, { status: 403, headers: NO_STORE });
	if (!isAdminHost(hostId)) return Response.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
	const probe = new URL(req.url).searchParams.get("probe");
	if (probe) return Response.json({ admin: true }, { headers: NO_STORE });
	return Response.json(adminMetrics(), { headers: NO_STORE });
}

export async function POST() {
	return Response.json({ error: "Read-only" }, { status: 405, headers: { "Cache-Control": "no-store", Allow: "GET" } });
}
