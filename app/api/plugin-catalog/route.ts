import { communityPluginCatalog, isAdminHost, requestHostId } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
	if (!isAdminHost(requestHostId(request))) return Response.json({ error: "Admin only" }, { status: 403, headers: { "Cache-Control": "no-store" } });
	return communityPluginCatalog.list(request);
}
