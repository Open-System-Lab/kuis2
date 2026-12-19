import { readFile } from "node:fs/promises";
import path from "node:path";

/** AGPL-3.0 source offer: serves the tarball built from the deployed commit.
 * Built by scripts/build-source-tarball.sh (git archive HEAD + LICENSE +
 * NOTICE, no .env / data / auth.json). */
export const dynamic = "force-dynamic";

function tarballPath(): string {
	return process.env.KUIS2_SOURCE_TARBALL || path.join(process.cwd(), "source.tar.gz");
}

export async function GET() {
	let data: Buffer;
	try {
		data = await readFile(tarballPath());
	} catch {
		return new Response("Source archive not built for this deployment.\n", {
			status: 503,
			headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
		});
	}
	return new Response(new Uint8Array(data), {
		headers: {
			"Content-Type": "application/gzip",
			"Content-Disposition": 'attachment; filename="openmastery-source.tar.gz"',
			"Cache-Control": "no-store",
		},
	});
}
