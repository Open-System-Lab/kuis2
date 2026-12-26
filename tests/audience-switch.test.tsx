import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AudienceSwitch } from "../components/audience-switch.tsx";

test("audience switch labels are Mandiri | Presenter and the active one is pressed", () => {
	const html = renderToStaticMarkup(<AudienceSwitch audience="solo" onChange={() => {}} />);
	assert.match(html, /Mandiri/);
	assert.match(html, /Presenter/);
	assert.match(html, /Kamu belajar sendiri\./);
	assert.match(html, /Kamu memandu; peserta masuk lewat kode\./);
	assert.equal((html.match(/aria-pressed="true"/g) ?? []).length, 1);
	assert.match(html, /aria-pressed="true"[^>]*data-testid="audience-switch-solo"|data-testid="audience-switch-solo"[^>]*aria-pressed="true"/);
	const room = renderToStaticMarkup(<AudienceSwitch audience="room" onChange={() => {}} testId="chat-audience-switch" />);
	assert.match(room, /data-testid="chat-audience-switch-solo"/);
	assert.match(room, /data-testid="chat-audience-switch-room"/);
	assert.match(room, /data-testid="chat-audience-switch-room"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-testid="chat-audience-switch-room"/);
	// The switch never writes kind: neither Diajarkan nor Latihan is in it.
	assert.ok(!html.includes("Diajarkan") && !html.includes("Latihan"));
});
