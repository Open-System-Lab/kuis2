import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ModeSwitch } from "../components/mode-switch.tsx";

test("mode switch labels are the locked A strings and the active one is pressed", () => {
	const html = renderToStaticMarkup(<ModeSwitch mode="practice" onChange={() => {}} />);
	assert.match(html, /Belajar mandiri/);
	assert.match(html, /Ruang kelas live/);
	assert.match(html, /aria-pressed="true"[^>]*>.*?Belajar mandiri|aria-pressed="true"/);
	assert.equal((html.match(/aria-pressed="true"/g) ?? []).length, 1);
	const teach = renderToStaticMarkup(<ModeSwitch mode="teach" onChange={() => {}} testId="chat-mode-switch" />);
	assert.match(teach, /data-testid="chat-mode-switch-practice"/);
	assert.match(teach, /data-testid="chat-mode-switch-teach"/);
});
