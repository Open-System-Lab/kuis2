import assert from "node:assert/strict";
import { test } from "node:test";
import { readHostSettings, writeHostSettingsSection, isHostSettingsSection } from "../src/server/host-settings.ts";

test("per-host overlay isolates appearance between hosts and only covers non-admin sections", () => {
	const a = "host-test-a", b = "host-test-b";
	writeHostSettingsSection(a, "appearance", { theme: "catppuccin-mocha" });
	assert.deepEqual(readHostSettings(a).appearance, { theme: "catppuccin-mocha" });
	assert.deepEqual(readHostSettings(b), {});
	writeHostSettingsSection(a, "appearance", { theme: "catppuccin-latte" });
	assert.deepEqual(readHostSettings(a).appearance, { theme: "catppuccin-latte" });
	assert.equal(isHostSettingsSection("appearance"), true);
	// Provider/model sections stay global (admin-managed), never per host.
	for (const section of ["models", "chat", "agent", "dictation", "claudeCode"]) assert.equal(isHostSettingsSection(section), false);
});
