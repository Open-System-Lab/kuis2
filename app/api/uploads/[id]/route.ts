import { notFound, requestHostId, hostRequired } from "@/src/server/host-access.ts";
import { getUploadForHost, readUploadBytes } from "@/src/server/uploads.ts";

/** Download an upload — only the owning host; another host's id is 404. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	const { id } = await params;
	const record = getUploadForHost(hostId, id);
	if (!record) return notFound();
	let bytes: Uint8Array;
	try {
		bytes = await readUploadBytes(record);
	} catch {
		return Response.json({ error: "Upload unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
	}
	const asciiName = record.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
	return new Response(Buffer.from(bytes), {
		headers: {
			"Content-Type": record.mime,
			"Content-Length": String(record.size),
			"Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(record.name)}`,
			"X-Content-Type-Options": "nosniff",
			"Cache-Control": "private, no-store",
		},
	});
}
