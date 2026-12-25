import { customSttKeyGet, customSttKeyMutation, isAdminHost, requestHostId } from "@/src/server";

export const dynamic = "force-dynamic";

function adminOnly(handler: (request: Request) => Response | Promise<Response>) {
	return (request: Request) => isAdminHost(requestHostId(request))
		? handler(request)
		: Response.json({ error: "Admin only" }, { status: 403 });
}

export const GET = adminOnly(customSttKeyGet);
export const PUT = adminOnly(customSttKeyMutation);
export const DELETE = adminOnly(customSttKeyMutation);
