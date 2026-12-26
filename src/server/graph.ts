import * as fs from "node:fs";
import { LEDGER_FILES, POSITIONS_FILE } from "../../config.ts";
import type { GraphSnapshot } from "../core/contracts.ts";
import type { GraphCostSummary } from "../core/cost-summary.ts";
import { graphCostSummary } from "../core/cost-summary.ts";
import { graphSnapshot } from "../core/graph.ts";
import { birthSessionPartition } from "../core/session-clusters.ts";
import {
	deleteNodeTraces,
	type NodeDeletionStats,
} from "../core/graph-deletion.ts";
import { extractionStatuses } from "../agent/subagents/extraction.ts";
import { stores } from "./stores.ts";
import { hostOwnsChat } from "./rooms.ts";
import { callCost } from "./pricing.ts";

/**
 * Server-side graph entry for the home view (GET /api/graph). A PURE READ:
 * the extraction pipeline (the sole graph writer) is triggered by quiz
 * answers in sessions (turn-service), never from here — the home view
 * reflects whatever the pipeline has merged so far.
 */
export function graphView(): GraphSnapshot {
	const organization = stores.sourceOrganizationStore.read();
	const names = Object.fromEntries(Object.entries(organization.placements).flatMap(([id, p]) => p.name === undefined ? [] : [[id, p.name]]));
	return graphSnapshot(stores, names);
}

/** Host-scoped graph projection: only nodes/chains/derived links whose
 *  provenance touches a chat the requesting host owns. A host with no owned
 *  sessions (e.g. another tenant probing migrated ids) gets an empty graph. */
export function filterGraphSnapshot(snap: GraphSnapshot, ownsChat: (chatId: string) => boolean): GraphSnapshot {
	const sessions = Object.fromEntries(Object.entries(snap.sessions).filter(([id]) => ownsChat(id)));
	const allowed = new Set<string>();
	const nodeSessions: Record<string, string[]> = {};
	for (const [nodeId, ids] of Object.entries(snap.nodeSessions)) {
		const keep = ids.filter(ownsChat);
		if (keep.length > 0) { nodeSessions[nodeId] = keep; allowed.add(nodeId); }
	}
	const nodes = snap.nodes.filter((n) => allowed.has(n.id));
	const propositions = snap.propositions.filter((n) => allowed.has(n.id));
	const edges = snap.edges.filter((e) => allowed.has(e.from) && allowed.has(e.to));
	const logicalEdges = snap.logicalEdges.filter((e) => allowed.has(e.from) && allowed.has(e.to));
	const impLinks = snap.impLinks.filter((l) => l.premises.every((p) => allowed.has(p)) && allowed.has(l.conclusion));
	const chains = snap.chains.filter((c) => allowed.has(c.conclusion) && c.premises.every((p) => allowed.has(p)));
	const clusters = snap.clusters
		.map((c) => ({ ...c, members: c.members.filter((m) => allowed.has(m)) }))
		.filter((c) => c.members.length > 0);
	const positions = snap.positions
		? Object.fromEntries(Object.entries(snap.positions).filter(([id]) => allowed.has(id)))
		: undefined;
	// fileSources carry only path provenance (no host column yet): expose none
	// when the host has no graph sessions, keep otherwise.
	const fileSources = Object.keys(sessions).length > 0 ? snap.fileSources : {};
	return { ...snap, nodes, propositions, edges, logicalEdges, impLinks, chains, sessions, fileSources, nodeSessions, clusters, ...(positions ? { positions } : {}) };
}

export function graphViewForHost(hostId: string): GraphSnapshot {
	return filterGraphSnapshot(graphView(), (chatId) => hostOwnsChat(chatId, hostId));
}

/** The graph view's cost surface (GET /api/graph/costs — the 2026-09 cost
 *  pill): fold every usage channel into stage totals + recent runs. A pure
 *  read over the chat records (chat-front-door runs), the notes sources
 *  (notes-front-door runs), and the naming ledger (graph-global runs);
 *  dollars are inferred by the pure core fold (core/cost-summary.ts +
 *  prices.ts) — nothing here stores or caches money. */
export function graphCosts(onlyChatIds?: ReadonlySet<string>): GraphCostSummary {
	const chats = stores.chatStore
		.listChats()
		.filter((summary) => !onlyChatIds || onlyChatIds.has(summary.id))
		.flatMap((summary) => {
			const record = stores.chatStore.getChat(summary.id);
			return record?.extractions?.length
				? [{ title: record.title ?? summary.id, extractions: record.extractions }]
				: [];
		});
	const sources = stores.graphStore
		.readSources()
		.filter((s) => s.extractions?.length)
		.map((s) => ({ filePath: s.filePath, extractions: s.extractions! }));
	return graphCostSummary({ chats, sources }, callCost);
}

/** The graph's version stamp (session-deletion wave 6): the max mtime
 * across every graph data file — ledgers, positions. Moves on ANY
 * graph write (merge append, settle, or a deletion's atomic rewrite),
 * never moves on reads, and needs no bookkeeping of its own: the fs
 * IS the counter. Consumers poll it (the activity feed
 *  carries it; the DELETE response returns it) to know clusters/layout
 *  must refetch — the "graph changed underneath me" signal. */
export function graphRevision(): number {
	let revision = 0;
	for (const file of [
		LEDGER_FILES.nodes,
		LEDGER_FILES.chains,
		LEDGER_FILES.sessions,
		LEDGER_FILES.coverage,
		POSITIONS_FILE,
	]) {
		try {
			revision = Math.max(revision, fs.statSync(file).mtimeMs);
		} catch {
			/* absent — nothing has ever written it */
		}
	}
	return revision;
}

// ─── single-node deletion (node interlude, owner-locked full-death) ──────────

/** What deleteGraphNode did — the route maps it straight to HTTP. */
export type NodeDeleteOutcome =
	| { ok: false; status: 404; code: "not_found"; error: string }
	| { ok: false; status: 409; code: "extraction_running"; error: string }
	| { ok: true; stats: NodeDeletionStats; graphRevision: number };

/**
 * Delete one node by id — FULL DEATH (core/graph-deletion.ts for the
 * ledger semantics). The guard family is deliberately NOT the chat
 * one, and the reasoning is worth writing down:
 *
 *   - No turn/jobs gates. Turns and background jobs never write the
 *     graph ledgers; a turn's follow-up extraction registers as a run,
 *     and every code path here is synchronous — nothing can register
 *     or merge between the gate and the ledger rewrite (the event loop
 *     never yields inside this function).
 *   - THE EXTRACTION GATE — 409 while ANY pipeline run is registered,
 *     anywhere. A mid-flight run holds findings extracted from
 *     transcripts that predate the deletion; its merges could re-add
 *     aliases, provenance, or events to the dying node (the
 *     re-reference risk the dispatch flags). Unlike chat deletion we
 *     do NOT abort the run: it belongs to some session, and killing
 *     that session's spend is outside this deletion's blast radius —
 *     the UI retries once the dock drains. A run that starts AFTER
 *     the deletion is legitimate re-learning: it reads post-deletion
 *     ledgers, mints a fresh node for a re-taught topic, and
 *     mergeFindings ignores linkTo ids that no longer exist (the
 *     existingIds guard) — no dangling edges, no resurrection.
 */
export function deleteGraphNode(nodeId: string): NodeDeleteOutcome {
	if (extractionStatuses().length > 0) {
		return {
			ok: false,
			status: 409,
			code: "extraction_running",
			error: "An extraction is running — try again when it finishes",
		};
	}
	// THE SYNC BLOCK — no awaits below (the doc above): the gate and the
	// rewrite are one atomic stretch of the event loop.
	const stats = deleteNodeTraces(stores.graphStore, nodeId);
	if (stats === null) {
		return { ok: false, status: 404, code: "not_found", error: "No such node" };
	}
	return { ok: true, stats, graphRevision: graphRevision() };
}

