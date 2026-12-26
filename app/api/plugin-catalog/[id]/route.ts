import { communityPluginCatalog, isAdminHost, requestHostId } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const adminOnly = (request: Request) => isAdminHost(requestHostId(request))
	? null
	: Response.json({ error: "Admin only" }, { status: 403, headers: { "Cache-Control": "no-store" } });
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
	return adminOnly(request) ?? communityPluginCatalog.readme((await context.params).id, request);
}
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
	return adminOnly(request) ?? communityPluginCatalog.install((await context.params).id, request);
}
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
	return adminOnly(request) ?? communityPluginCatalog.uninstall((await context.params).id, request);
}
