/** GET /api/stt/quota — host credit balance + longest allowed recording, so
 * every dictation engine shows the wall before opening the mic. */
import { requestHostId } from "@/src/server";
import { dictationAllowance } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return Response.json({ error: "Host login required" }, { status: 401 });
	const { balance, allowanceMs } = dictationAllowance(hostId);
	return Response.json({ balance, allowance_ms: allowanceMs }, { headers: { "Cache-Control": "no-store" } });
}
