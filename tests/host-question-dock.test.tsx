import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { HostQuestionDock } from "../components/host-question-dock.tsx";

const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, {
	window: dom.window, document: dom.document, HTMLElement: dom.window.HTMLElement,
	IS_REACT_ACT_ENVIRONMENT: true,
});

// The dock used to render "Loading question…" forever whenever /api/room/host
// answered non-200 (e.g. 404 for a solo session with no room) or threw.
async function settle(host: Element, re: RegExp) {
	for (let i = 0; i < 40 && !re.test(host.textContent ?? ""); i++) {
		await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
	}
	return host.textContent ?? "";
}

for (const [label, respond, expected] of [
	["404", async () => new Response(JSON.stringify({ error: "No room for this session" }), { status: 404 }), /Couldn't load question \(404\)/],
	["network failure", async () => { throw new Error("offline"); }, /Couldn't load question$/],
	["question:null", async () => new Response(JSON.stringify({ code: "X", question: null, distribution: [], answeredCount: 0, meanConfidence: null, reaction: null, guests: [] }), { status: 200 }), /No pending question/],
] as const) {
	test(`host question dock shows a proper state for ${label}, never endless loading`, async () => {
		const original = globalThis.fetch;
		let seenInit: RequestInit | undefined;
		globalThis.fetch = ((_url: string, init?: RequestInit) => { seenInit = init; return Promise.resolve(respond()); }) as typeof fetch;
		const host = document.createElement("div"); document.body.append(host);
		const root = createRoot(host);
		try {
			await act(async () => root.render(<HostQuestionDock chatId="c1" tool="quiz" />));
			const text = await settle(host, expected);
			assert.equal(seenInit?.credentials, "same-origin");
			assert.match(text, expected);
			assert.doesNotMatch(text, /Loading question…/);
		} finally {
			await act(async () => root.unmount());
			globalThis.fetch = original;
			host.remove();
		}
	});
}
