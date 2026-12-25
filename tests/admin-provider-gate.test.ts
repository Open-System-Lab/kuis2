/** Provider/model settings are admin-only: non-admin hosts (and anonymous
 * callers) get 403 from every server surface; ADMIN_EMAILS and role=admin
 * hosts get through. UI hiding alone is not trusted. */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-admin-gate-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");
process.env.ADMIN_EMAILS = "fitra.fep@gmail.com";

const { resolveGoogleHost, hostSessionVersion, resetRoomDbForTests, roomDb } = await import("../src/server/rooms.ts");
const { makeHostCookieValue } = await import("../src/server/room-auth.ts");
const { isAdminHost } = await import("../src/server/admin.ts");
const customProvider = await import("../app/api/custom-provider/route.ts");
const promptSegments = await import("../app/api/settings/prompts/route.ts");
const promptText = await import("../app/api/settings/prompts/[...segment]/route.ts");
const chatSettings = await import("../app/api/chats/[id]/settings/route.ts");
const models = await import("../app/api/models/route.ts");
const claudeCode = await import("../app/api/claude-code/route.ts");
const customSttKey = await import("../app/api/stt/custom-key/route.ts");
const localSttModel = await import("../app/api/stt/local/model/route.ts");
const keys = await import("../app/api/keys/route.ts");

function cookieFor(hostId: string): string {
	return `kuis2_host=${encodeURIComponent(makeHostCookieValue(hostId, Date.now(), hostSessionVersion(hostId)))}`;
}

function req(url: string, cookie?: string, init: RequestInit = {}): Request {
	return new Request(`http://localhost${url}`, {
		...init,
		headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) },
	});
}

resetRoomDbForTests();
process.env.ADMIN_EMAILS = "fitra.fep@gmail.com";
const admin = resolveGoogleHost({ googleSub: "sub-admin", email: "fitra.fep@gmail.com", displayName: "Admin" });
const plain = resolveGoogleHost({ googleSub: "sub-plain", email: "biasa@example.com", displayName: "Biasa" });
assert.ok(admin.ok && plain.ok);
const adminCookie = cookieFor(admin.host.id);
const plainCookie = cookieFor(plain.host.id);

test("isAdminHost: ADMIN_EMAILS grants, plain host and null do not", () => {
	assert.equal(isAdminHost(admin.host.id), true);
	assert.equal(isAdminHost(plain.host.id), false);
	assert.equal(isAdminHost(null), false);
});

test("provider/model routes reject a non-admin host with 403 Admin only", async () => {
	const segmentCtx = { params: Promise.resolve({ segment: ["base.md"] }) };
	const chatCtx = { params: Promise.resolve({ id: "chat-x" }) };
	const checks: [string, Promise<Response> | Response][] = [
		["GET /api/keys", keys.GET(req("/api/keys", plainCookie))],
		["GET /api/custom-provider", customProvider.GET(req("/api/custom-provider", plainCookie))],
		["POST /api/custom-provider", customProvider.POST(req("/api/custom-provider", plainCookie, { method: "POST", body: "{}" }))],
		["GET /api/settings/prompts", promptSegments.GET(req("/api/settings/prompts", plainCookie))],
		["PUT /api/settings/prompts/[...segment]", promptText.PUT(req("/api/settings/prompts/base.md", plainCookie, { method: "PUT", body: '{"text":"x"}' }), segmentCtx)],
		["DELETE /api/settings/prompts/[...segment]", promptText.DELETE(req("/api/settings/prompts/base.md", plainCookie, { method: "DELETE" }), segmentCtx)],
		["PUT /api/chats/[id]/settings", chatSettings.PUT(req("/api/chats/chat-x/settings", plainCookie, { method: "PUT", body: "{}" }), chatCtx)],
		["POST /api/models", models.POST(req("/api/models", plainCookie, { method: "POST" }))],
		["GET /api/claude-code", claudeCode.GET(req("/api/claude-code", plainCookie))],
		["GET /api/stt/custom-key", customSttKey.GET(req("/api/stt/custom-key", plainCookie))],
		["POST /api/stt/local/model", Promise.resolve(localSttModel.POST(req("/api/stt/local/model", plainCookie, { method: "POST" })))],
	];
	for (const [label, pending] of checks) {
		const res = await pending;
		assert.equal(res.status, 403, `${label} must 403 for non-admin`);
		assert.deepEqual(await res.json(), { error: "Admin only" }, `${label} body`);
	}
});

test("anonymous callers (no cookie) are rejected too", async () => {
	const saved = process.env.KUIS2_TEST_HOST;
	delete process.env.KUIS2_TEST_HOST;
	try {
		const res = await customProvider.GET(req("/api/custom-provider"));
		assert.equal(res.status, 403);
	} finally {
		if (saved !== undefined) process.env.KUIS2_TEST_HOST = saved;
	}
});

test("ADMIN_EMAILS host reads provider settings", async () => {
	for (const [label, pending] of [
		["GET /api/keys", keys.GET(req("/api/keys", adminCookie))],
		["GET /api/custom-provider", customProvider.GET(req("/api/custom-provider", adminCookie))],
		["GET /api/settings/prompts", promptSegments.GET(req("/api/settings/prompts", adminCookie))],
	] as [string, Promise<Response>][]) {
		const res = await pending;
		assert.equal(res.status, 200, `${label} must pass for admin`);
	}
	// claude-code keeps its own same-origin/header gate after the admin check: never "Admin only" for admin.
	const cc = await claudeCode.GET(req("/api/claude-code", adminCookie));
	assert.notEqual((await cc.json() as { error?: string }).error, "Admin only");
});

test("role=admin grants admin without ADMIN_EMAILS", async () => {
	roomDb().prepare("UPDATE hosts SET role = 'admin' WHERE id = ?").run(plain.host.id);
	const saved = process.env.ADMIN_EMAILS;
	delete process.env.ADMIN_EMAILS;
	try {
		assert.equal(isAdminHost(plain.host.id), true);
		const res = await customProvider.GET(req("/api/custom-provider", plainCookie));
		assert.equal(res.status, 200);
	} finally {
		process.env.ADMIN_EMAILS = saved;
	}
});
