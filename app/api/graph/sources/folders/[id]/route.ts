import { deleteFolderWithSessions, hostRequired, readOrganizationAction, requestHostId, sourceDirectory, SourceDeletionError, SourceOrganizationInputError } from "@/src/server";
import { emit, type ChatDeleteMode } from "@/src/core";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/graph/sources/folders/[id]?mode=preserve-graph|delete-nodes —
 * the sidebar's folder Delete: the folder, its subfolders and every session
 * inside; imported notes inside move to the folder's parent. The mode is
 * required, as is the scope the user reviewed (JSON body). A stale scope
 * returns 409 and requires a fresh confirmation; no records are deleted.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const hostId = requestHostId(request);
	if (!hostId) return hostRequired();
	const { id } = await params;
	const mode = new URL(request.url).searchParams.get("mode") as ChatDeleteMode;
	// Host-scoped: another host's folder (or a missing id) is 404, never deleted.
	if (!sourceDirectory.read(hostId).organization.folders.some((f) => f.id === id)) {
		return Response.json({ error: "This folder no longer exists." }, { status: 404 });
	}
	try {
		const result = await deleteFolderWithSessions(id, mode, await readOrganizationAction(request));
		return Response.json({ ok: true, ...result, ...sourceDirectory.read(hostId), graphRevision: result.graphRevision, deletedChatIds: result.deletedChatIds });
	}
	catch (error) {
		if (error instanceof SourceDeletionError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
		if (error instanceof SourceOrganizationInputError) return Response.json({ error: error.message, code: "bad_folder_scope" }, { status: 400 });
		return Response.json({ error: "Could not finish deleting the folder. Some sessions may already have been removed; refresh or retry.", code: "error" }, { status: 500 });
	} finally {
		emit("sources-changed", {}); emit("chats-changed", {}); emit("activity-changed", {});
	}
}
