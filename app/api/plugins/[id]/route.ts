import { isAdminHost, pluginTransport, requestHostId } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
	if (!isAdminHost(requestHostId(request))) return Response.json({ error: "Admin only" }, { status: 403, headers: { "Cache-Control": "no-store" } });
	return pluginTransport.setEnabled((await context.params).id, request);
}
