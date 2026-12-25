/** POST /api/stt/usage — debit the host's credits for one finished recording.
 * Body `{ ref, ms }`; `ref` is the recorder's per-run id so a retry never
 * charges twice. Credits: 1 started minute = 2, capped at 20 per recording. */
import { requestHostId } from "@/src/server";
import { chargeDictation } from "@/src/server";
import { DICTATION_SESSION_MAX_MS } from "@/src/core";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return Response.json({ error: "Host login required" }, { status: 401 });
	let body: { ref?: unknown; ms?: unknown };
	try {
		body = (await req.json()) as { ref?: unknown; ms?: unknown };
	} catch {
		return Response.json({ error: "Invalid JSON" }, { status: 400 });
	}
	const ref = typeof body?.ref === "string" ? body.ref.trim() : "";
	const ms = typeof body?.ms === "number" && Number.isFinite(body.ms) ? Math.min(Math.max(0, body.ms), DICTATION_SESSION_MAX_MS) : NaN;
	if (!ref || ref.length > 120 || !Number.isFinite(ms)) {
		return Response.json({ error: "Invalid dictation usage" }, { status: 400 });
	}
	return Response.json(chargeDictation(hostId, ref, ms), { headers: { "Cache-Control": "no-store" } });
}
