import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parseHTML } from "linkedom";

const root = path.join(import.meta.dirname, "..", "plugins", "presenter-switch");

test("presenter-switch manifest is a valid community plugin", () => {
	const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
	assert.equal(manifest.apiVersion, 1);
	assert.equal(manifest.id, "presenter-switch");
	assert.equal(manifest.main, "main.js");
	for (const entry of [manifest.main, manifest.styles]) assert.ok(fs.existsSync(path.join(root, entry)), `missing ${entry}`);
});

test("presenter-switch renders Mandiri | Presenter and writes audience only", async () => {
	const dom = parseHTML("<html><body></body></html>");
	const storage = new Map<string, string>();
	const win = dom.window as unknown as Record<string, unknown>;
	win.sessionStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v); } };
	win.location = { search: "", assign: () => {} };
	Object.assign(globalThis, { window: dom.window, document: dom.document });
	const { activate } = await import("../plugins/presenter-switch/main.js") as { activate: (ctx: unknown) => void };
	let bar: { mount: (el: Element, ctx: unknown, signal: AbortSignal) => unknown } | undefined;
	activate({ registerComposerBar: (b: typeof bar) => { bar = b; } });
	assert.ok(bar);
	const container = dom.document.createElement("div");
	const controller = new AbortController();
	bar!.mount(container, { surface: "home", pathname: "/" }, controller.signal);
	const buttons = [...container.querySelectorAll("button")] as unknown as Element[];
	assert.deepEqual(buttons.map(b => b.textContent?.trim()), ["Mandiri", "Presenter"]);
	assert.equal(buttons[0]!.getAttribute("aria-pressed"), "true");
	buttons[1]!.dispatchEvent(new dom.window.Event("click") as unknown as Event);
	assert.equal(storage.get("kuis2.audience"), "room", "presenter writes audience=room");
	assert.equal(buttons[1]!.getAttribute("aria-pressed"), "true");
	assert.equal(buttons[0]!.getAttribute("aria-pressed"), "false");
	assert.equal(container.innerHTML.includes("Diajarkan"), false, "control never touches kind");
	controller.abort();
	assert.equal(container.querySelector("[data-testid=\"presenter-switch\"]"), null, "abort removes the control");
});
