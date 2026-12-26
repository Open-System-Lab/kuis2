import React from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PresenterPausedNotice, RoomPausedBanner, presenterPluginPaused } from "../components/presenter-paused.tsx";
import type { FrontendPlugin, PluginSnapshot } from "../components/plugin-manager.tsx";

function plugin(id: string, enabled: boolean, phase: FrontendPlugin["phase"] = enabled ? "active" : "disabled"): FrontendPlugin {
	return {
		info: { id, origin: "community", enabled, status: enabled ? "active" : "disabled", revision: "rev" },
		phase, views: [], actions: [], placements: [], actionBusy: [], busy: false,
	};
}

function snapshot(plugins: FrontendPlugin[], extra: Partial<PluginSnapshot> = {}): PluginSnapshot {
	return { plugins, codeBlocks: [], toolRenderers: [], directory: "/data/plugins", conflicts: [], loading: false, refreshing: false, ...extra };
}

test("presenter pause derives only from room audience and a disabled presenter-switch plugin", () => {
	assert.equal(presenterPluginPaused("solo", snapshot([plugin("presenter-switch", false)])), false);
	assert.equal(presenterPluginPaused("room", snapshot([], { loading: true })), false);
	assert.equal(presenterPluginPaused("room", snapshot([], { error: "offline" })), false);
	assert.equal(presenterPluginPaused("room", snapshot([plugin("presenter-switch", true)])), false);
	assert.equal(presenterPluginPaused("room", snapshot([plugin("presenter-switch", false)])), true);
	assert.equal(presenterPluginPaused("room", snapshot([plugin("presenter-switch", true, "error")])), true);
	assert.equal(presenterPluginPaused("room", snapshot([])), true);
});

test("presenter paused notice is quiet text only, with no action button or input", () => {
	const text = "Presenter mode is off — enable the Presenter switch plugin to continue this room.";
	const html = renderToStaticMarkup(<PresenterPausedNotice />);
	assert.ok(html.includes(text));
	assert.ok(!html.includes("Open plugin settings"));
	assert.ok(!html.includes("Ask your admin"));
	assert.equal(/<button\b|<a\b|<(input|textarea|select)\b|contenteditable/i.test(html), false);
});

test("room header paused banner replaces the join code wording", () => {
	const html = renderToStaticMarkup(<RoomPausedBanner />);
	assert.ok(html.includes("Room paused — plugin disabled"));
	assert.ok(html.includes('data-testid="room-paused-banner"'));
});
