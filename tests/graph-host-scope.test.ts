import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-graphscope-"));
process.env.LH_DATA_DIR = tmp;

const { filterGraphSnapshot } = await import("../src/server/graph.ts");

const snap = {
	nodes: [
		{ id: "n_a", name: "Node A", statement: "a", aliases: [], createdAt: "2026-01-01", provenance: [] },
		{ id: "n_b", name: "Node B", statement: "b", aliases: [], createdAt: "2026-01-01", provenance: [] },
	],
	propositions: [
		{ id: "n_a", name: "Node A", statement: "a", aliases: [], createdAt: "2026-01-01", provenance: [] },
		{ id: "n_b", name: "Node B", statement: "b", aliases: [], createdAt: "2026-01-01", provenance: [] },
	],
	edges: [{ from: "n_a", to: "n_b" }, { from: "n_a", to: "n_a" }],
	logicalEdges: [{ from: "n_a", to: "n_b" }],
	impLinks: [],
	chains: [
		{ id: "arg_1", premises: ["n_a"], conclusion: "n_a", provenance: [], createdAt: "2026-01-01" },
		{ id: "arg_2", premises: ["n_b"], conclusion: "n_b", provenance: [], createdAt: "2026-01-01" },
		{ id: "arg_3", premises: ["n_a"], conclusion: "n_b", provenance: [], createdAt: "2026-01-01" },
	],
	sessions: { chat_a: "A session", chat_b: "B session" },
	fileSources: { src_1: "/data/users/host_a/uploads/u/doc.md" },
	nodeSessions: { n_a: ["chat_a"], n_b: ["chat_b"] },
	clusters: [{ id: "cluster_a", label: null, members: ["n_a", "n_b"] }, { id: "cluster_b", label: null, members: ["n_b"] }],
	positions: { n_a: { x: 1, y: 1 }, n_b: { x: 2, y: 2 } },
} as unknown as import("../src/core/contracts.ts").GraphSnapshot;

test("graph projection is host-scoped: another host sees no nodes/chains/sessions/fileSources", () => {
	const a = filterGraphSnapshot(snap, (id) => id === "chat_a");
	assert.deepEqual(a.nodes.map((n) => n.id), ["n_a"]);
	assert.deepEqual(a.sessions, { chat_a: "A session" });
	assert.deepEqual(a.nodeSessions, { n_a: ["chat_a"] });
	assert.deepEqual(a.chains.map((c) => c.id), ["arg_1"]);
	assert.deepEqual(a.edges.map((e) => `${e.from}>${e.to}`), ["n_a>n_a"]);
	assert.deepEqual(a.clusters, [{ id: "cluster_a", label: null, members: ["n_a"] }]);
	assert.deepEqual(a.positions, { n_a: { x: 1, y: 1 } });

	const b = filterGraphSnapshot(snap, (id) => id === "chat_b");
	assert.deepEqual(b.nodes.map((n) => n.id), ["n_b"]);
	assert.deepEqual(b.chains.map((c) => c.id), ["arg_2"]);
	assert.deepEqual(b.edges, []);
	// no owned session at all (e.g. a fresh tenant probing migrated ids) -> empty graph
	const outsider = filterGraphSnapshot(snap, () => false);
	assert.deepEqual(outsider.nodes, []);
	assert.deepEqual(outsider.chains, []);
	assert.deepEqual(outsider.sessions, {});
	assert.deepEqual(outsider.nodeSessions, {});
	assert.deepEqual(outsider.fileSources, {});
	assert.deepEqual(outsider.clusters, []);
});
