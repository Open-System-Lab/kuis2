import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-folder-scope-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");
process.env.LH_AUTH_FILE = path.join(tmp, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}\n");

const { resolveGoogleHost } = await import("../src/server/rooms.ts");
const { makeHostCookieValue } = await import("../src/server/room-auth.ts");
const sourcesRoute = await import("../app/api/graph/sources/route.ts");
const folderRoute = await import("../app/api/graph/sources/folders/[id]/route.ts");
const { sourceDirectory } = await import("../src/server/source-organization.ts");

function host(email: string) {
	const res = resolveGoogleHost({ googleSub: `sub-${email}`, email });
	assert.equal(res.ok, true);
	const id = res.ok ? res.host.id : "";
	return { id, cookie: `kuis2_host=${encodeURIComponent(makeHostCookieValue(id))}` };
}
const A = host("folder-a@example.test");
const B = host("folder-b@example.test");

const get = (cookie: string) => sourcesRoute.GET(new Request("http://localhost/api/graph/sources", { headers: { cookie } }));
const post = (cookie: string, body: unknown) => sourcesRoute.POST(new Request("http://localhost/api/graph/sources", {
	method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(body),
}));
const folderNames = async (cookie: string) => ((await (await get(cookie)).json()) as { organization: { folders: { name: string }[] } }).organization.folders.map((f) => f.name);

test("a folder created by host A is not listed or editable by host B", async () => {
	const createdA = await post(A.cookie, { action: "create-folder", name: "A private", parentId: null });
	assert.equal(createdA.status, 200);
	const bodyA = await createdA.json() as { createdFolderId: string; organization: { folders: { id: string; hostId?: string }[] } };
	const folderA = bodyA.createdFolderId;
	assert.equal(bodyA.organization.folders.find((f) => f.id === folderA)?.hostId, A.id, "folder stamped with creator host");

	const createdB = await post(B.cookie, { action: "create-folder", name: "B private", parentId: null });
	assert.equal(createdB.status, 200);
	const folderB = ((await createdB.json()) as { createdFolderId: string }).createdFolderId;

	assert.deepEqual(await folderNames(A.cookie), ["A private"]);
	assert.deepEqual(await folderNames(B.cookie), ["B private"], "B's list excludes A's folder");

	// B cannot mutate A's folder (rename/move/delete-folder) — its ids look nonexistent.
	for (const action of [
		{ action: "rename-folder", id: folderA, name: "hijacked" },
		{ action: "move", kind: "folder", id: folderA, parentId: folderB },
		{ action: "delete-folder", id: folderA },
		{ action: "create-folder", name: "under A", parentId: folderA },
	]) {
		assert.equal((await post(B.cookie, action)).status, 400, `B refused: ${action.action}`);
	}
	assert.equal(sourceDirectory.read().organization.folders.find((f) => f.id === folderA)?.name, "A private");
	// B cannot delete A's folder through either delete route.
	const delFolder = await folderRoute.DELETE(new Request(`http://localhost/api/graph/sources/folders/${folderA}?mode=preserve-graph`, {
		method: "DELETE", headers: { "Content-Type": "application/json", cookie: B.cookie },
		body: JSON.stringify({ parentId: null, folderIds: [folderA], chatIds: [], noteIds: [] }),
	}), { params: Promise.resolve({ id: folderA }) });
	assert.equal(delFolder.status, 404);
	const delSources = await sourcesRoute.DELETE(new Request("http://localhost/api/graph/sources", {
		method: "DELETE", headers: { "Content-Type": "application/json", cookie: B.cookie },
		body: JSON.stringify({ sourceIds: [], folderIds: [folderA], deleteSessions: false }),
	}));
	assert.equal(delSources.status, 404);
	assert.ok(sourceDirectory.read().organization.folders.some((f) => f.id === folderA), "A's folder survives B's attempts");

	// Anonymous mutation refused.
	const anon = process.env.KUIS2_TEST_HOST;
	process.env.KUIS2_TEST_HOST = "0";
	try {
		assert.equal((await sourcesRoute.POST(new Request("http://localhost/api/graph/sources", { method: "POST", body: JSON.stringify({ action: "create-folder", name: "x", parentId: null }) }))).status, 401);
	} finally { process.env.KUIS2_TEST_HOST = anon; }
});
