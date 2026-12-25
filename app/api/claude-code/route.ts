import { claudeCodeInstallationResponse, isAdminHost, requestHostId } from "@/src/server";

/** Installation/version only; never reads auth status or makes a model request. */
export async function GET(request: Request) {
	if (!isAdminHost(requestHostId(request))) return Response.json({ error: "Admin only" }, { status: 403 });
	return claudeCodeInstallationResponse(request);
}
