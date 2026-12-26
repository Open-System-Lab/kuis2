import { isAdminHost, pluginTransport, requestHostId } from "@/src/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const adminOnly = (request: Request) => isAdminHost(requestHostId(request))
	? null
	: Response.json({ error: "Admin only" }, { status: 403, headers: { "Cache-Control": "no-store" } });
export function GET() { return pluginTransport.list(); }
export function POST(request: Request) { return adminOnly(request) ?? pluginTransport.refresh(request); }
export function PUT(request: Request) { return adminOnly(request) ?? pluginTransport.setCommunityEnabled(request); }
