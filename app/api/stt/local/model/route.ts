/** POST starts the explicit model download; DELETE cancels or removes it. */
import { isAdminHost, localSttDownloadResponse, localSttRemoveResponse, requestHostId } from "@/src/server";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
	if (!isAdminHost(requestHostId(request))) return Response.json({ error: "Admin only" }, { status: 403 });
	return localSttDownloadResponse();
}

export function DELETE(request: Request) {
	if (!isAdminHost(requestHostId(request))) return Response.json({ error: "Admin only" }, { status: 403 });
	return localSttRemoveResponse();
}
