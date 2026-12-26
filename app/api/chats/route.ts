import { chainsForSelection, formatChainLine, newGraphContextMessage, type GraphContextPick } from "@/src/core";
import { chatAudience, createRoom, roomQuotaExceeded } from "@/src/server";
import { compactionInFlight, createChat, hostOwnsChat, hostRequired, isTurnRunning, listChats, readSettingsRecord, requestHostId, setChatOwner, stores, titleFromPrompt } from "@/src/server";
import type { ChatListItem } from "@/src/core";

/** The session picker's list: record-derived summaries (phase, pending
 *  question) + live liveness — a running turn marks the session busy
 *  (contracts.ts ChatListItem; the store can't see liveness, the route is
 *  the merge point). Owner, minimal-color round: background jobs NO LONGER
 *  count — the sidebar's Background agents section is their channel now
 *  (a running spinner per row would double-signal them), so busy means
 *  exactly "a teach turn is in flight". */
export async function GET(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	const chats: ChatListItem[] = listChats()
		.filter((c) => hostOwnsChat(c.id, hostId))
		.map((c) => ({
			...c,
			audience: chatAudience(c.id),
			busy: isTurnRunning(c.id),
			compacting: compactionInFlight(c.id),
		}));
	return Response.json({ chats });
}

export async function POST(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	const body = (await req.json().catch(() => ({}))) as { title?: unknown; kind?: unknown; audience?: unknown; graphContext?: unknown };
	const title = typeof body.title === "string" ? body.title : "";
	// Practice sessions (owner, 2026-10-04): kind "practice" marks the
	// record — the practice agent + its tools from turn 1, no extraction.
	const kind = body.kind === "practice" ? ("practice" as const) : undefined;
	// Two axes: audience is its own flag (solo | room), stored on the session
	// at creation from the composer toggle — never derived from kind.
	const audience = body.audience === "room" ? ("room" as const) : ("solo" as const);
	if (audience === "room" && roomQuotaExceeded(hostId)) {
		return Response.json(
			{ code: "room_limit", error: "Batas ruang fair use paket ini tercapai bulan ini. Upgrade paket untuk lanjut." },
			{ status: 402, headers: { "Cache-Control": "no-store" } },
		);
	}
	const chat = createChat(titleFromPrompt(title || "Untitled session"), kind);
	// Ownership is bound at birth: the mapping is the host-scoped session list.
	setChatOwner(chat.id, hostId, kind === "practice" ? "practice" : "teaching", audience);
	// Only a Presenter session mints a room at birth, so the join code is
	// truthful on the first render and a Mandiri session never has one.
	if (audience === "room") createRoom(chat.id, hostId);
	// PER-SESSION MODELS (owner, 2026-09-28): a session owns its model +
	// thinking level from birth — stamped verbatim from the STRONG slot,
	// the new-session default. From here the strong slot never reaches
	// this session again: in-session picks write the session's own record
	// (PUT /api/chats/:id/settings). No strong slot configured (fresh BYOK
	// boot) → no stamp; the turn gate's 503 models_not_configured envelope
	// refuses honestly until the setup flow fills the slot.
	const strong = readSettingsRecord()?.models?.strong;
	if (strong?.model) {
		stores.chatStore.saveSettings(chat.id, {
			model: { provider: strong.model.provider, id: strong.model.id },
			thinkingLevel: strong.thinkingLevel,
		});
	}
	// The session's map context (owner, 2026-10-04): the picked
	// propositions ride the CREATION — message[0] is a graph-context
	// marker (a separate custom message BEFORE the learner's first user
	// message), carrying the picks plus the reasoning chains among them.
	// The picks carry their own name/statement (what the learner saw at
	// pick time); the chains derive from the CURRENT graph snapshot.
	const rawPicks = (body.graphContext as { propositions?: unknown } | undefined)?.propositions;
	const picks: GraphContextPick[] = Array.isArray(rawPicks)
		? rawPicks
				.filter(
						(p): p is GraphContextPick =>
							typeof p === "object" &&
							p !== null &&
							typeof (p as GraphContextPick).id === "string" &&
							typeof (p as GraphContextPick).name === "string" &&
							typeof (p as GraphContextPick).statement === "string",
					)
					.slice(0, 64)
			: [];
	if (picks.length > 0) {
		const byId = new Map(stores.graphStore.readNodes().map((n) => [n.id, n]));
		const pickedNodes = picks.map((p) => byId.get(p.id)).filter((n) => n !== undefined);
		const chainLines = chainsForSelection(pickedNodes, stores.graphStore.readChains()).map((c) =>
			formatChainLine(c, Object.fromEntries(byId)),
		);
		stores.chatStore.saveMessages(chat.id, [newGraphContextMessage(picks, chainLines)]);
	}
	return Response.json({ id: chat.id, title: chat.title, audience });
}
