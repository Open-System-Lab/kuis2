/** Browser file attachments → POST /api/uploads → private R2 object.
 *  Returns the `/uploads/<id>/<name>` reference the agent read tool accepts. */
export interface UploadResult {
	paths: string[];
	skipped: number;
	error?: string;
}

export async function uploadAttachments(files: Iterable<File>, fetchImpl: typeof fetch = fetch): Promise<UploadResult> {
	const paths: string[] = [];
	let skipped = 0;
	let error: string | undefined;
	for (const file of files) {
		if (file.size === 0) { skipped++; continue; }
		const form = new FormData();
		form.append("file", file, file.name);
		try {
			const res = await fetchImpl("/api/uploads", { method: "POST", body: form });
			if (!res.ok) {
				const body = await res.json().catch(() => ({})) as { error?: unknown };
				error = typeof body.error === "string" ? body.error : "Upload failed";
				skipped++;
				continue;
			}
			const body = await res.json() as { upload?: { path?: unknown } };
			if (typeof body.upload?.path === "string") paths.push(body.upload.path);
			else skipped++;
		} catch {
			error = "Upload failed";
			skipped++;
		}
	}
	return { paths, skipped, ...(error ? { error } : {}) };
}
