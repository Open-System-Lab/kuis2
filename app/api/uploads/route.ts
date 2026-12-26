import { requestHostId, hostRequired } from "@/src/server/host-access.ts";
import { createUpload, MAX_UPLOAD_BYTES, UploadError, sanitizeUploadName, uploadPath } from "@/src/server/uploads.ts";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Upload one file for the signed-in host. Server-side size cap + extension
 *  whitelist (client checks are cosmetic); object lands in R2 under
 *  <prefix>/users/<host_id>/<uuid>.<ext>. No presigned URLs are handed out. */
export async function POST(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	const declared = Number(req.headers.get("content-length") ?? "");
	// Multipart overhead allowance over the file cap.
	if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES + 64 * 1024) {
		return Response.json({ error: `File is too large (max ${Math.floor(MAX_UPLOAD_BYTES / (1024 * 1024))} MB)` }, { status: 413, headers: NO_STORE });
	}
	let form: FormData;
	try {
		form = await req.formData();
	} catch {
		return Response.json({ error: "Invalid upload body" }, { status: 400, headers: NO_STORE });
	}
	const file = form.get("file");
	if (!(file instanceof File)) return Response.json({ error: "Missing file field" }, { status: 400, headers: NO_STORE });
	try {
		if (file.size > MAX_UPLOAD_BYTES) return Response.json({ error: `File is too large (max ${Math.floor(MAX_UPLOAD_BYTES / (1024 * 1024))} MB)` }, { status: 413, headers: NO_STORE });
		const name = sanitizeUploadName(file.name || "upload");
		const bytes = new Uint8Array(await file.arrayBuffer());
		const record = await createUpload(hostId, { name, bytes });
		return Response.json({
			upload: { id: record.id, name: record.name, mime: record.mime, size: record.size, path: uploadPath(record) },
		}, { headers: NO_STORE });
	} catch (error) {
		if (error instanceof UploadError) return Response.json({ error: error.message }, { status: error.status, headers: NO_STORE });
		console.error("[uploads] upload failed:", error instanceof Error ? error.message : "unknown error");
		return Response.json({ error: "Upload failed" }, { status: 502, headers: NO_STORE });
	}
}
