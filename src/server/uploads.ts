/** Host-scoped file uploads stored in Cloudflare R2 (private bucket).
 *  Key layout: <S3_PREFIX>/users/<host_id>/<uuid>.<ext> — unguessable, one
 *  prefix per host. Metadata lives in rooms.db `uploads`; reads verify the
 *  requesting host owns the row, so another host's id answers 404. The agent
 *  read tool accepts `/uploads/<id>/<name>` references through the
 *  host-scoped reader below (never a local copy on disk). */
import { randomUUID } from "node:crypto";
import { currentHostScope } from "../agent/tools/file-access.ts";
import { setUploadReader } from "../agent/tools/fs-shared.ts";
import { roomDb } from "./rooms.ts";
import { r2Config, r2Delete, r2Get, r2Put } from "./r2.ts";

export const MAX_UPLOAD_BYTES = Number(process.env.UPLOAD_MAX_BYTES) > 0 ? Number(process.env.UPLOAD_MAX_BYTES) : 25 * 1024 * 1024;

/** Extension → canonical MIME (server decides; the client's type is ignored). */
export const UPLOAD_TYPES: Record<string, string> = {
	pdf: "application/pdf",
	txt: "text/plain",
	md: "text/markdown",
	markdown: "text/markdown",
	csv: "text/csv",
	tsv: "text/tab-separated-values",
	json: "application/json",
	yaml: "application/yaml",
	yml: "application/yaml",
	xml: "application/xml",
	html: "text/html",
	htm: "text/html",
	css: "text/css",
	js: "text/javascript",
	py: "text/x-python",
	rs: "text/plain",
	go: "text/plain",
	java: "text/plain",
	c: "text/plain",
	cpp: "text/plain",
	h: "text/plain",
	sh: "text/x-shellscript",
	sql: "text/plain",
	tex: "text/plain",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	bmp: "image/bmp",
	doc: "application/msword",
	docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	ppt: "application/vnd.ms-powerpoint",
	pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	xls: "application/vnd.ms-excel",
	xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	odt: "application/vnd.oasis.opendocument.text",
	rtf: "application/rtf",
	epub: "application/epub+zip",
	zip: "application/zip",
};
const MAX_NAME = 160;

export interface UploadRecord {
	id: string;
	hostId: string;
	name: string;
	mime: string;
	ext: string;
	size: number;
	r2Key: string;
	createdAt: number;
}

let tableReady = false;
function uploadsDb() {
	const db = roomDb();
	if (!tableReady) {
		db.exec(`CREATE TABLE IF NOT EXISTS uploads (
			id TEXT PRIMARY KEY,
			host_id TEXT NOT NULL,
			name TEXT NOT NULL,
			mime TEXT NOT NULL,
			ext TEXT NOT NULL,
			size INTEGER NOT NULL,
			r2_key TEXT NOT NULL UNIQUE,
			created_at INTEGER NOT NULL
		);
		CREATE INDEX IF NOT EXISTS uploads_host ON uploads (host_id, created_at);`);
		tableReady = true;
	}
	return db;
}

export function sanitizeUploadName(raw: string): string {
	const base = raw.replace(/\\/g, "/").split("/").pop() ?? "";
	const cleaned = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").trim();
	if (!cleaned) throw new UploadError(400, "Missing file name");
	return cleaned.slice(0, MAX_NAME);
}

export function extensionOf(name: string): string {
	const dot = name.lastIndexOf(".");
	if (dot <= 0 || dot === name.length - 1) return "";
	return name.slice(dot + 1).toLowerCase();
}

export class UploadError extends Error {
	constructor(public readonly status: number, message: string) { super(message); this.name = "UploadError"; }
}

export function uploadPath(record: Pick<UploadRecord, "id" | "name">): string {
	return `/uploads/${record.id}/${record.name}`;
}

function rowToRecord(row: Record<string, unknown>): UploadRecord {
	return {
		id: String(row.id),
		hostId: String(row.host_id),
		name: String(row.name),
		mime: String(row.mime),
		ext: String(row.ext),
		size: Number(row.size),
		r2Key: String(row.r2_key),
		createdAt: Number(row.created_at),
	};
}

export async function createUpload(hostId: string, input: { name: string; bytes: Uint8Array }): Promise<UploadRecord> {
	if (!/^[A-Za-z0-9_-]{1,80}$/.test(hostId)) throw new UploadError(400, "Invalid host");
	const cfg = r2Config();
	if (!cfg) throw new UploadError(503, "Uploads are not configured");
	const name = sanitizeUploadName(input.name);
	const ext = extensionOf(name);
	const mime = UPLOAD_TYPES[ext];
	if (!mime) throw new UploadError(415, "This file type is not allowed");
	// Server-side size cap is authoritative (client-side checks are cosmetic).
	if (input.bytes.byteLength === 0) throw new UploadError(400, "The file is empty");
	if (input.bytes.byteLength > MAX_UPLOAD_BYTES) throw new UploadError(413, `File is too large (max ${Math.floor(MAX_UPLOAD_BYTES / (1024 * 1024))} MB)`);
	const id = randomUUID();
	const safeKeyName = name.replace(/[^A-Za-z0-9._-]+/g, "_");
	// Key layout (host-ops): [prefix/]users/<host_id>/uploads/<uuid>/<safe-name>
	const r2Key = `${cfg.prefix ? `${cfg.prefix}/` : ""}users/${hostId}/uploads/${id}/${safeKeyName}`;
	await r2Put(r2Key, input.bytes, mime);
	const createdAt = Date.now();
	try {
		uploadsDb().prepare("INSERT INTO uploads (id, host_id, name, mime, ext, size, r2_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
			.run(id, hostId, name, mime, ext, input.bytes.byteLength, r2Key, createdAt);
	} catch (error) {
		await r2Delete(r2Key);
		throw error;
	}
	return { id, hostId, name, mime, ext, size: input.bytes.byteLength, r2Key, createdAt };
}

/** Retention: uploads are removed from R2 and rooms.db 24 h after upload. */
export const UPLOAD_RETENTION_MS = 24 * 3600 * 1000;
export async function sweepExpiredUploads(now = Date.now()): Promise<number> {
	const cutoff = now - UPLOAD_RETENTION_MS;
	const rows = uploadsDb().prepare("SELECT r2_key FROM uploads WHERE created_at < ?").all(cutoff) as { r2_key?: unknown }[];
	let removed = 0;
	for (const row of rows) {
		const key = String(row.r2_key ?? "");
		if (!key) continue;
		await r2Delete(key);
		uploadsDb().prepare("DELETE FROM uploads WHERE r2_key = ?").run(key);
		removed++;
	}
	return removed;
}

export function getUploadForHost(hostId: string, id: string): UploadRecord | null {
	const row = uploadsDb().prepare("SELECT * FROM uploads WHERE id = ? AND host_id = ?").get(id, hostId) as Record<string, unknown> | undefined;
	return row ? rowToRecord(row) : null;
}

export async function readUploadBytes(record: UploadRecord): Promise<Uint8Array> {
	const res = await r2Get(record.r2Key);
	if (!res.ok) throw new Error(`Object storage GET failed (${res.status})`);
	return new Uint8Array(await res.arrayBuffer());
}

/** Agent read-tool seam: only the turn's host scope may open its uploads. */
setUploadReader(async (id: string) => {
	const scope = currentHostScope();
	if (!scope) throw new Error("Access denied: uploads can only be read inside a host file scope");
	const record = getUploadForHost(scope.hostId, id);
	if (!record) throw new Error("Upload not found");
	const bytes = await readUploadBytes(record);
	return { bytes, mime: record.mime, name: record.name };
});
