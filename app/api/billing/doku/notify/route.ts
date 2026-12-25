import { handleDokuNotification } from "@/src/server/billing";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** DOKU HTTP notification (public; the Signature header is the auth). Raw bytes for the digest. */
export async function POST(req: Request) {
	const raw = new Uint8Array(await req.arrayBuffer());
	const result = handleDokuNotification(raw, req.headers, undefined, undefined, new URL(req.url).pathname);
	if (!result.ok) return Response.json({ error: result.error }, { status: result.status, headers: NO_STORE });
	return Response.json(result.body, { status: result.status, headers: NO_STORE });
}
