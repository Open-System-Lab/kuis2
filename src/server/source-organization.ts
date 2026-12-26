import { createHash, randomUUID } from "node:crypto";
import { stores } from "./stores.ts";
import { hostOwnsChat } from "./rooms.ts";
import type { ChatStore, GraphStore, SourceOrganizationStore } from "../core/ports.ts";
import { getGraph } from "../core/graph.ts";
import { sourceFileLabel } from "../core/source-label.ts";
import {
	applyOrganizationAction, parseOrganizationAction, placeImportedSource, placementOf,
	type SourceDirectory, type SourceEntry,
} from "../core/source-organization.ts";

export class SourceOrganizationInputError extends Error {}

export function createSourceDirectory(deps: { chatStore: ChatStore; graphStore: GraphStore; sourceOrganizationStore: SourceOrganizationStore }) {
	const freshFolder = (hostId?: string) => ({ id: `folder_${randomUUID()}`, createdAt: new Date().toISOString(), ...(hostId ? { hostId } : {}) });
	/** Legacy folders (no hostId) stay visible until backfilled; owned folders only to their host. */
	const folderVisible = (folder: { hostId?: string }, hostId?: string) => !hostId || !folder.hostId || folder.hostId === hostId;
	function read(hostId?: string): SourceDirectory {
		const raw = deps.sourceOrganizationStore.read();
		let organization = raw;
		if (hostId) {
			const visible = raw.folders.filter((f) => folderVisible(f, hostId));
			const ids = new Set(visible.map((f) => f.id));
			const folders = visible.map((f) => f.parentId !== null && !ids.has(f.parentId) ? { ...f, parentId: null } : f);
			const placements = Object.fromEntries(Object.entries(raw.placements).map(([id, p]) => [id, p.folderId !== null && !ids.has(p.folderId) ? { ...p, folderId: null } : p]));
			organization = { ...raw, folders, placements };
		}
		const entries = new Map<string, SourceEntry>();
		for (const c of deps.chatStore.listChats()) entries.set(c.id, { id: c.id, kind: "chat", chatKind: c.kind, label: c.title, createdAt: c.createdAt });
		for (const s of deps.graphStore.readSources()) entries.set(s.id, {
			id: s.id, kind: "notes", label: placementOf(organization, s.id)?.name ?? sourceFileLabel(s.filePath),
			filePath: s.filePath, createdAt: s.importedAt,
		});
		// Preserve graph groups whose naming record is gone; do not resurrect a chat.
		for (const node of getGraph(deps.graphStore).nodes) for (const p of node.provenance) {
			if (!entries.has(p.chatId)) entries.set(p.chatId, { id: p.chatId, kind: "missing", label: null, createdAt: null });
		}
		return { organization, sources: [...entries.values()] };
	}
	function change(raw: unknown, hostId?: string): SourceDirectory & { createdFolderId?: string } {
		let action;
		let createdFolderId: string | undefined;
		try { action = parseOrganizationAction(raw); }
		catch (error) { throw new SourceOrganizationInputError((error as Error).message); }
		const directory = read(hostId);
		const full = read();
		const ownedFolder = (id: string | null) => id === null ? true : full.organization.folders.some((f) => f.id === id && folderVisible(f, hostId));
		if (hostId && "parentId" in action && !ownedFolder(action.parentId)) throw new SourceOrganizationInputError("Parent folder no longer exists.");
		if (hostId && (action.action === "rename-folder" || action.action === "delete-folder" || (action.action === "move" && action.kind === "folder"))) {
			const target = full.organization.folders.find((f) => f.id === action.id);
			if (!target || !folderVisible(target, hostId)) throw new SourceOrganizationInputError("Folder no longer exists.");
		}
		if (hostId && (action.action === "rename-source" || (action.action === "move" && action.kind === "source"))) {
			const entry = directory.sources.find((s) => s.id === action.id);
			if (!entry || entry.kind === "missing" || (entry.kind === "chat" && !hostOwnsChat(entry.id, hostId))) throw new SourceOrganizationInputError("Source no longer exists.");
		}
		if (action.action === "rename-source") {
			const entry = directory.sources.find((s) => s.id === action.id);
			if (!entry || entry.kind === "missing") throw new SourceOrganizationInputError("Source no longer exists.");
			if (entry.kind === "chat") deps.chatStore.renameChat(entry.id, action.name);
			else {
				const state = structuredClone(full.organization);
				state.placements = { ...state.placements, [entry.id]: { folderId: null, ...placementOf(state, entry.id), name: action.name } };
				deps.sourceOrganizationStore.write(state);
			}
		} else {
			let next;
			const fresh = freshFolder(hostId);
			try { next = applyOrganizationAction(full.organization, action, new Set(directory.sources.map((s) => s.id)), fresh); }
			catch (error) { throw new SourceOrganizationInputError((error as Error).message); }
			deps.sourceOrganizationStore.write(next);
			if (action.action === "create-folder") createdFolderId = fresh.id;
		}
		return { ...read(hostId), ...(createdFolderId ? { createdFolderId } : {}) };
	}
	/** On admission, before source upsert and extraction. The source key is
	 * the pipeline's unchanged path hash; no source text is stored here. */
	function registerImport(filePath: string, hostId?: string): void {
		const id = `src_${createHash("sha256").update(filePath).digest("hex").slice(0, 12)}`;
		const state = deps.sourceOrganizationStore.read();
		// Legacy imports with no organization record already live at root.
		// Explicitly preserve that placement on re-import too.
		if (!placementOf(state, id) && deps.graphStore.readSources().some((s) => s.id === id)) {
			state.placements = { ...state.placements, [id]: { folderId: null } };
			deps.sourceOrganizationStore.write(state);
			return;
		}
		const next = placeImportedSource(state, id, filePath, () => freshFolder(hostId));
		if (next !== state) deps.sourceOrganizationStore.write(next);
	}
	return { read, change, registerImport };
}

export const sourceDirectory = createSourceDirectory(stores);

/** Bound actual JSON bytes as well as declared size; never buffer an unbounded
 * operation body. A cancelled tee must not delay the refusal. */
export async function readOrganizationAction(request: Request): Promise<unknown> {
	const limit = 64 * 1024;
	if (Number(request.headers.get("content-length")) > limit) {
		void request.body?.cancel().catch(() => undefined);
		throw new SourceOrganizationInputError("Source organization request is too large.");
	}
	const reader = request.body?.getReader();
	if (!reader) throw new SourceOrganizationInputError("Missing source organization action.");
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > limit) throw new SourceOrganizationInputError("Source organization request is too large.");
			chunks.push(value);
		}
		const bytes = new Uint8Array(total);
		let offset = 0;
		for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
		return JSON.parse(new TextDecoder().decode(bytes));
	} catch (error) {
		if (error instanceof SourceOrganizationInputError) throw error;
		throw new SourceOrganizationInputError("Could not read source organization action.");
	} finally {
		void reader.cancel().catch(() => undefined);
		reader.releaseLock();
	}
}
