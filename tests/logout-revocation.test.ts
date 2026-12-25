/** Logout revokes the session server-side: old cookie fails after POST /api/auth/logout. */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-logout-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");

const { resolveGoogleHost, hostSessionVersion, resetRoomDbForTests } = await import("../src/server/rooms.ts");
const { makeHostCookieValue } = await import("../src/server/room-auth.ts");
const { hostIdFromCookieHeader } = await import("../src/server/host-access.ts");
const { POST } = await import("../app/api/auth/logout/route.ts");

const cookieHeader = (value: string) => `kuis2_host=${encodeURIComponent(value)}`;

test("logout bumps session_version, expires cookie, and old cookie is rejected", async () => {
	resetRoomDbForTests();
	const created = resolveGoogleHost({ googleSub: "sub-logout-1", email: "logout@example.com", displayName: "Logout" });
	assert.ok(created.ok && created.created);
	const hostId = created.host.id;

	const oldCookie = makeHostCookieValue(hostId, Date.now(), hostSessionVersion(hostId));
	assert.equal(hostIdFromCookieHeader(cookieHeader(oldCookie)), hostId);

	const res = await POST(new Request("https://openmastery.app/api/auth/logout", {
		method: "POST",
		headers: { cookie: cookieHeader(oldCookie), host: "openmastery.app", "x-forwarded-proto": "https" },
	}));
	assert.equal(res.status, 200);
	const setCookie = res.headers.get("set-cookie") ?? "";
	assert.match(setCookie, /^kuis2_host=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0; Secure$/);

	// Replaying the pre-logout cookie is now unauthorized everywhere hostIdFromCookieHeader is used (proxy + routes).
	assert.equal(hostIdFromCookieHeader(cookieHeader(oldCookie)), null);
	// A cookie minted after logout at the new version still works (next Google sign-in).
	const fresh = makeHostCookieValue(hostId, Date.now(), hostSessionVersion(hostId));
	assert.equal(hostIdFromCookieHeader(cookieHeader(fresh)), hostId);
	// Tampering with the version fails the HMAC.
	const tampered = fresh.replace(/\.\d+\.[^.]*$/, ".99.sig");
	assert.equal(hostIdFromCookieHeader(cookieHeader(tampered)), null);
});
