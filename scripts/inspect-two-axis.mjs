#!/usr/bin/env node
/**
 * Two-axis inspector matrix: kind (teach|practice) x audience (solo|room).
 * Runs against a live local instance with an isolated data dir:
 *   BASE_URL=http://127.0.0.1:3210 DATA_DIR=/path/to/data node scripts/inspect-two-axis.mjs
 * Checks: 4 combos creatable, room code/panel only on the 2 Presenter ones,
 * guest vocabulary = peserta in both Presenter variants, no orphan code after
 * a switch attempt (draft), migration spot-check (solo teach chat, no panel),
 * landing poses two questions (Cara belajar / Belajar dengan).
 */
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { breakglassCookieHeader } from "./lib/smoke-host-cookie.mjs";

const BASE = (process.env.BASE_URL || "http://127.0.0.1:3210").replace(/\/$/, "");
const DATA = process.env.DATA_DIR || path.join(process.cwd(), "data");
const cookie = breakglassCookieHeader(DATA);
const report = [];
const ok = (name, extra = "") => { report.push(`PASS ${name}${extra ? " — " + extra : ""}`); };

async function req(p, init = {}) {
	const res = await fetch(BASE + p, { ...init, headers: { cookie, ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers || {}) }, redirect: "manual" });
	return res;
}
async function createChat(body) {
	const res = await req("/api/chats", { method: "POST", body: JSON.stringify(body) });
	assert.equal(res.status, 200, `create ${JSON.stringify(body)} → ${res.status}`);
	return res.json();
}
const db = () => new DatabaseSync(path.join(DATA, "rooms.db"), { readOnly: true });
function chatRow(id) {
	const d = db();
	try { return d.prepare("SELECT kind, audience FROM chats WHERE chat_id = ?").get(id); } finally { d.close(); }
}
function roomCount() {
	const d = db();
	try { return d.prepare("SELECT count(*) AS c FROM rooms").get().c; } finally { d.close(); }
}

const combos = [
	{ key: "teach-solo", title: "Inspector Diajarkan Mandiri", kind: undefined, audience: "solo", expectBadge: null },
	{ key: "teach-room", title: "Inspector Diajarkan Presenter", kind: undefined, audience: "room", expectBadge: "Presenter · Diajarkan" },
	{ key: "practice-solo", title: "Inspector Latihan Mandiri", kind: "practice", audience: "solo", expectBadge: null },
	{ key: "practice-room", title: "Inspector Latihan Presenter", kind: "practice", audience: "room", expectBadge: "Presenter · Latihan" },
];

const created = [];
for (const c of combos) {
	const body = { title: c.title, audience: c.audience, ...(c.kind ? { kind: c.kind } : {}) };
	const out = await createChat(body);
	assert.equal(out.id !== undefined, true);
	created.push({ ...c, id: out.id, apiAudience: out.audience });
}

const table = [];
for (const c of created) {
	const row = chatRow(c.id);
	assert.equal(row.audience, c.audience, `${c.key}: chats.audience stored explicitly`);
	assert.equal(row.kind, c.kind === "practice" ? "practice" : "teaching", `${c.key}: kind unchanged by audience`);

	// API: GET /api/chats/:id carries audience; room host state exists only for room.
	const got = await (await req(`/api/chats/${c.id}`)).json();
	assert.equal(got.audience, c.audience, `${c.key}: GET /api/chats/:id audience`);
	const host = await req(`/api/room/host?chatId=${encodeURIComponent(c.id)}`);
	const isRoom = c.audience === "room";
	assert.equal(host.status, isRoom ? 200 : 404, `${c.key}: room host state ${host.status}`);
	let code = null;
	if (isRoom) {
		code = (await host.json()).code;
		assert.match(code, /^[A-Z0-9]{6}$/);
	} else {
		const d = db();
		let rows;
		try { rows = d.prepare("SELECT code FROM rooms WHERE chat_id = ?").all(c.id); } finally { d.close(); }
		assert.equal(rows.length, 0, `${c.key}: no rooms row for a Mandiri session`);
	}

	// SSR /chat/:id: audience badge only on room; start-room only on solo;
	// no code and no room panel in the markup.
	const pageRes = await req(`/chat/${encodeURIComponent(c.id)}`);
	assert.equal(pageRes.status, 200, `${c.key}: /chat/:id 200`);
	const html = await pageRes.text();
	// SSR separates adjacent JSX text nodes with <!-- --> markers.
	const flat = html.replace(/<!--.*?-->/g, "");
	const hasBadge = html.includes('data-testid="audience-badge"');
	if (isRoom) {
		assert.equal(hasBadge, true, `${c.key}: header badge present`);
		assert.ok(flat.includes(c.expectBadge), `${c.key}: header reads ${c.expectBadge}`);
		assert.equal(html.includes(code), false, `${c.key}: room code never in server HTML`);
	} else {
		assert.equal(hasBadge, false, `${c.key}: no audience word on a Mandiri session`);
		assert.ok(!flat.includes("Presenter · "), `${c.key}: no Presenter · header on solo`);
		assert.equal(html.includes('data-testid="room-panel"') || html.includes('data-testid="room-button"'), false, `${c.key}: no room panel on solo`);
	}
	table.push({ combo: c.key, kind: row.kind, audience: row.audience, roomCode: code ?? "—", header: c.expectBadge ?? "(no audience word)" });
}

// Guest vocabulary: both Presenter variants join + read as peserta (never siswa/murid/guru).
for (const c of created.filter((x) => x.audience === "room")) {
	const host = await (await req(`/api/room/host?chatId=${encodeURIComponent(c.id)}`)).json();
	const code = host.code;
	const joinRes = await fetch(`${BASE}/api/room/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, name: "Rina" }) });
	assert.equal(joinRes.status, 200, `${c.key}: guest join`);
	const { guestId } = await joinRes.json();
	const state = await (await fetch(`${BASE}/api/room/guest?code=${code}&guestId=${guestId}`)).json();
	const blob = JSON.stringify(state);
	assert.ok(!/siswa|murid|guru/i.test(blob), `${c.key}: guest payload vocabulary clean`);
	const joinPage = await (await fetch(`${BASE}/join/${code}`)).text();
	assert.ok(!/siswa|murid|guru/i.test(joinPage), `${c.key}: /join page vocabulary clean`);
	ok(`guest vocab ${c.key}`, "peserta, no siswa/murid/guru");
}

// Switch attempt on an OPEN session must not mint a code: the draft path is
// all the toggle touches; the live solo chat keeps audience=solo, no room row.
{
	const solo = created.find((c) => c.key === "teach-solo");
	const before = roomCount();
	const draft = await req("/chat/new?audience=room");
	assert.equal(draft.status, 200, "draft /chat/new?audience=room 200");
	const draftHtml = await draft.text();
	assert.ok(draftHtml.includes('data-testid="composer"'), "draft renders the composer");
	assert.equal(chatRow(solo.id).audience, "solo", "switching on a draft never flips the live session");
	assert.equal(roomCount(), before, "no orphan room code from a switch attempt");
	ok("no orphan code after switch attempt", `rooms=${before}`);
}

// Migration spot-check: an old solo teach chat (no rooms row) opens with no panel.
{
	const spot = await createChat({ title: "Inspector legacy solo teach", audience: "solo" });
	const html = await (await req(`/chat/${spot.id}`)).text();
	assert.equal(html.includes('data-testid="audience-badge"'), false);
	assert.equal(html.includes('data-testid="room-panel"') || html.includes('data-testid="room-button"'), false);
	const rooms = (() => { const d = db(); try { return d.prepare("SELECT count(*) AS c FROM rooms WHERE chat_id = ?").get(spot.id).c; } finally { d.close(); } })();
	assert.equal(rooms, 0);
	ok("migration spot-check", "old solo teach chat opens with no panel");
}

// Explicit Start room on a solo session: one action lands row + flag together.
{
	const s = await createChat({ title: "Inspector start room", audience: "solo" });
	assert.equal(chatRow(s.id).audience, "solo");
	assert.equal((await req(`/api/room/host?chatId=${encodeURIComponent(s.id)}`)).status, 404);
	const started = await req("/api/room/create", { method: "POST", body: JSON.stringify({ chatId: s.id }) });
	assert.equal(started.status, 200, "start room 200");
	const { code } = await started.json();
	assert.match(code, /^[A-Z0-9]{6}$/);
	assert.equal(chatRow(s.id).audience, "room", "flag and row land together");
	const host = await req(`/api/room/host?chatId=${encodeURIComponent(s.id)}`);
	assert.equal(host.status, 200);
	assert.equal((await host.json()).code, code);
	const html = await (await req(`/chat/${encodeURIComponent(s.id)}`)).text();
	assert.ok(html.includes('data-testid="audience-badge"'), "header switches to Presenter · Diajarkan after start room");
	ok("start room", `solo -> room ${code}, row+flag together`);
}

// Landing: two questions, not two mode cards.
{
	const login = await (await fetch(`${BASE}/login`)).text();
	for (const s of ["Cara belajar", "Belajar dengan", "Diajarkan", "AI mengajar langkah demi langkah, mulai dari pertanyaan penyelidik.", "Latihan", "Kerjakan soal, AI memberi umpan balik.", "Mandiri", "Kamu belajar sendiri.", "Presenter", "Kamu memandu; peserta masuk lewat kode."]) {
		assert.ok(login.includes(s), `landing has: ${s}`);
	}
	assert.ok(!login.includes(">Mode presenter<"), "no Mode presenter card heading");
	assert.ok(!login.includes(">Belajar mandiri<"), "no Belajar mandiri card heading");
	ok("landing two questions", "Cara belajar / Belajar dengan");
}

// Composer (original design, pre-87a3a88): the composer form is input + send
// only; the StatsBar row below carries the mic (middle) and the admin model
// control (right). No audience switch is core chrome: the presenter-switch
// plugin owns that control through the generic composer-bar slot.
{
	const insideForm = (html, testid) => {
		const i = html.indexOf("<form");
		const j = html.indexOf("</form>", i);
		const k = html.indexOf(`data-testid="${testid}"`);
		return i >= 0 && j > i && k > i && k < j;
	};
	const afterForm = (html, testid) => {
		const j = html.indexOf("</form>");
		const k = html.indexOf(`data-testid="${testid}"`);
		return j >= 0 && k > j;
	};
	const home = await (await req("/")).text();
	assert.ok(afterForm(home, "stats-bar"), "home keeps the stats bar below the composer");
	assert.ok(afterForm(home, "dictation-toggle"), "home mic rides the stats bar row");
	assert.ok(!insideForm(home, "composer-tools") && !insideForm(home, "dictation-toggle"), "home composer row is input + send only");
	assert.ok(afterForm(home, "home-mode-switch"), "home Teach|Practice kind switch rides the stats bar row");
	assert.ok(home.indexOf('data-testid="home-mode-switch"') < home.indexOf('data-testid="dictation-toggle"'), "kind switch sits left of the mic");
	assert.ok(!home.includes('data-testid="home-audience-switch"'), "audience control is the plugin, not core");
	const draft = await (await req("/chat/new?audience=room")).text();
	assert.ok(afterForm(draft, "stats-bar"), "draft keeps the stats bar below the composer");
	assert.ok(afterForm(draft, "dictation-toggle"), "draft mic rides the stats bar row");
	assert.ok(!insideForm(draft, "composer-tools") && !insideForm(draft, "dictation-toggle"), "draft composer row is input + send only");
	assert.ok(afterForm(draft, "new-session-mode-switch"), "draft Teach|Practice kind switch rides the stats bar row");
	assert.ok(!draft.includes('data-testid="new-session-audience-switch"'), "no core audience switch on the draft");
	const roomChat = created.find((c) => c.key === "teach-room");
	const chatHtml = await (await req(`/chat/${roomChat.id}`)).text();
	assert.ok(afterForm(chatHtml, "stats-bar"), "chat keeps the stats bar below the composer");
	assert.ok(afterForm(chatHtml, "dictation-toggle"), "chat mic rides the stats bar row");
	assert.ok(!insideForm(chatHtml, "composer-tools") && !insideForm(chatHtml, "dictation-toggle"), "chat composer row is input + send only");
	assert.ok(!chatHtml.includes('data-testid="chat-audience-switch"') && !chatHtml.includes('data-testid="start-room"'), "no core audience switch in the chat chrome");
	ok("composer", "original composer (input + send only; mic/model in the stats bar row below); Mandiri|Presenter is the plugin's composer-bar slot");
}

console.log("COMBINATIONS");
for (const r of table) console.log(`  ${r.combo.padEnd(14)} kind=${r.kind.padEnd(8)} audience=${r.audience.padEnd(4)} code=${r.roomCode.padEnd(6)} header=${r.header}`);
console.log(report.map((r) => "✓ " + r).join("\n"));
console.log(`\nALL ${report.length} CHECKS PASS`);
