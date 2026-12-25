import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-host-settings-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");
process.env.ADMIN_EMAILS = "admin@example.com";

const { resolveGoogleHost, hostSessionVersion, resetRoomDbForTests } = await import("../src/server/rooms.ts");
const { makeHostCookieValue } = await import("../src/server/room-auth.ts");
const { readHostSettings, writeHostSettingsSection, isHostSettingsSection } = await import("../src/server/host-settings.ts");
const { writeSettings, readSettings } = await import("../src/store/settings.ts");
const { GET } = await import("../app/api/settings/route.ts");
const { PUT } = await import("../app/api/settings/[section]/route.ts");
const { readThemeBoot } = await import("../src/server/theme-boot.ts");

resetRoomDbForTests();
const a = resolveGoogleHost({ googleSub: "sub-a", email: "a@example.com", displayName: "A" });
const b = resolveGoogleHost({ googleSub: "sub-b", email: "b@example.com", displayName: "B" });
assert.ok(a.ok && b.ok);
const cookie = (id: string) => `kuis2_host=${encodeURIComponent(makeHostCookieValue(id, Date.now(), hostSessionVersion(id)))}`;
const getFor = (c: string) => GET(new Request("http://localhost/api/settings", { headers: { cookie: c } }));
const putFor = (c: string, section: string, value: unknown) =>
	PUT(new Request(`http://localhost/api/settings/${section}`, { method: "PUT", headers: { cookie: c, "Content-Type": "application/json" }, body: JSON.stringify(value) }), { params: Promise.resolve({ section }) });

test("per-host overlay isolates appearance between hosts and only covers non-admin sections", () => {
	const x = "host-test-x", y = "host-test-y";
	writeHostSettingsSection(x, "appearance", { theme: "catppuccin-mocha" });
	assert.deepEqual(readHostSettings(x).appearance, { theme: "catppuccin-mocha" });
	assert.deepEqual(readHostSettings(y), {});
	writeHostSettingsSection(x, "appearance", { theme: "catppuccin-latte" });
	assert.deepEqual(readHostSettings(x).appearance, { theme: "catppuccin-latte" });
	assert.equal(isHostSettingsSection("appearance"), true);
	// Provider/model sections stay global (admin-managed), never per host.
	for (const section of ["models", "chat", "agent", "dictation", "claudeCode"]) assert.equal(isHostSettingsSection(section), false);
});

test("settings API: host writes land in its overlay, global stays default for others", async () => {
	writeSettings({ version: 1, appearance: { theme: "catppuccin-mocha" } });
	assert.equal((await putFor(cookie(a.host.id), "appearance", { theme: "catppuccin-latte" })).status, 200);
	const asA = await (await getFor(cookie(a.host.id))).json();
	const asB = await (await getFor(cookie(b.host.id))).json();
	assert.equal(asA.settings.appearance.theme, "catppuccin-latte");
	assert.equal(asB.settings.appearance.theme, "catppuccin-mocha");
	// A's write did not mutate the shared record that B inherits.
	assert.equal(readSettings()?.appearance?.theme, "catppuccin-mocha");
	// SSR first paint follows the same overlay (and falls back to the global record).
	assert.equal(readThemeBoot(a.host.id).theme.id, "catppuccin-latte");
	assert.equal(readThemeBoot(b.host.id).theme.id, "catppuccin-mocha");
});
