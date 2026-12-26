import { deleteSources, parseSourceDeletion, readOrganizationAction, sourceDirectory, SourceDeletionError, SourceOrganizationInputError, hostOwnsChat, hostRequired, requestHostId } from "@/src/server";
import { emit } from "@/src/core";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
	const hostId = requestHostId(req);
	if (!hostId) return hostRequired();
	try {
		const dir = sourceDirectory.read(hostId);
		const sources = dir.sources.filter((s) => s.kind !== "chat" || hostOwnsChat(s.id, hostId));
		const allowed = new Set(sources.map((s) => s.id));
		const placements = Object.fromEntries(Object.entries(dir.organization.placements).filter(([id]) => allowed.has(id)));
		return Response.json({ ...dir, sources, organization: { ...dir.organization, placements } });
	}
	catch { return Response.json({ error: "Could not read source organization." }, { status: 500 }); }
}

export async function DELETE(request: Request) {
	const hostId = requestHostId(request);
	if (!hostId) return hostRequired();
	try {
		const raw = await readOrganizationAction(request);
		const requestBody = parseSourceDeletion(raw);
		const visible = sourceDirectory.read(hostId);
		const visibleFolders = new Set(visible.organization.folders.map((f) => f.id));
		const all = sourceDirectory.read();
		// Another host's existing folder is 404; already-gone ids stay idempotent.
		if (requestBody.folderIds.some((id) => all.organization.folders.some((f) => f.id === id) && !visibleFolders.has(id))) {
			return Response.json({ error: "Folder no longer exists." }, { status: 404 });
		}
		for (const id of requestBody.sourceIds) {
			const entry = all.sources.find((s) => s.id === id);
			if (entry?.kind === "chat" && !hostOwnsChat(id, hostId)) {
				return Response.json({ error: "Source no longer exists." }, { status: 404 });
			}
		}
		const result = deleteSources(raw);
		return Response.json({ ...sourceDirectory.read(hostId), graphRevision: result.graphRevision });
	}
	catch (error) {
		if (error instanceof SourceDeletionError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
		if (error instanceof SourceOrganizationInputError) return Response.json({ error: error.message }, { status: 400 });
		return Response.json({ error: "Could not finish source deletion. Some entries may already have been removed; refresh or retry." }, { status: 500 });
	} finally {
		emit("sources-changed", {}); emit("chats-changed", {}); emit("activity-changed", {});
	}
}

export async function POST(request: Request) {
	const hostId = requestHostId(request);
	if (!hostId) return hostRequired();
	try { return Response.json(sourceDirectory.change(await readOrganizationAction(request), hostId)); }
	catch (error) {
		const input = error instanceof SourceOrganizationInputError;
		return Response.json({ error: input ? error.message : "Could not save source organization." }, { status: input ? 400 : 500 });
	}
}
