import { communityPluginCatalog, isAdminHost, requestHostId } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
	if (!isAdminHost(requestHostId(request))) return Response.json({ error: "Admin only" }, { status: 403, headers: { "Cache-Control": "no-store" } });
	return communityPluginCatalog.readmeImage((await context.params).id, request);
}
