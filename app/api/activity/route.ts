/**
 * GET /api/activity — the dock's one poll: every running background
 * process, every view (chat, home, everywhere). Composition only — the
 * feed lives in server/observability.ts; costs are projected server-side
 * through Pi's catalog and public calculator. See that module's header for why /api/jobs stays
 * chat-scoped and untouched.
 */
import { activityFeed, hostOwnsChat, hostRequired, requestHostId } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	const feed = activityFeed();
	const owned = (chatId?: string) => hostId === "breakglass" || (!!chatId && hostOwnsChat(chatId, hostId));
	return Response.json({
		...feed,
		jobs: feed.jobs.filter((job) => owned((job as { chatId?: string }).chatId)),
		extractions: feed.extractions.filter((run) => owned(run.chatId)),
	});
}
