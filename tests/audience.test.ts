/**
 * Two-axis model (kind x audience): audience is its own flag (solo | room)
 * on the session's chats row, independent of kind. Pins:
 *  - migration predicate is the LIVE rooms table (UPDATE chats SET audience='room'
 *    WHERE chat_id IN (SELECT chat_id FROM rooms)), never kind='teach';
 *  - createRoom (the explicit Start room promotion) sets row + flag together;
 *  - the sweep clears the flag with the room row.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import { after, test } from "node:test";
import { DatabaseSync } from "node:sqlite";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-audience-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");
process.env.KUIS2_NO_AI = "1";
process.env.KUIS2_PUBLIC_URL = "https://kuis2.example";
fs.mkdirSync(path.join(tmp, "chats"), { recursive: true });

// Legacy DB BEFORE the module loads: old chats table (no audience column),
// one teach chat with a live room, one teach chat whose room was swept.
const legacy = new DatabaseSync(process.env.KUIS2_DB_PATH);
legacy.exec(`
	CREATE TABLE rooms (code TEXT PRIMARY KEY, chat_id TEXT NOT NULL UNIQUE, host_id TEXT, created_at INTEGER NOT NULL, last_activity_at INTEGER);
	CREATE TABLE chats (chat_id TEXT PRIMARY KEY, host_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'teaching', created_at INTEGER NOT NULL);
	INSERT INTO rooms (code, chat_id, host_id, created_at, last_activity_at) VALUES ('ABC123', 'chat_live_teach', 'breakglass', 1, ${Date.now()});
	INSERT INTO chats (chat_id, host_id, kind, created_at) VALUES ('chat_live_teach', 'breakglass', 'teaching', 1);
	INSERT INTO chats (chat_id, host_id, kind, created_at) VALUES ('chat_swept_teach', 'breakglass', 'teaching', 1);
	INSERT INTO chats (chat_id, host_id, kind, created_at) VALUES ('chat_solo_practice', 'breakglass', 'practice', 1);
`);
legacy.close();

const rooms = await import("../src/server/rooms.ts");

function writeChat(id: string, kind?: "practice") {
	fs.writeFileSync(path.join(tmp, "chats", `${id}.json`), JSON.stringify({
		id, title: id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messages: [],
		...(kind === "practice" ? { kind } : {}),
	}));
}

after(() => {
	rooms.resetRoomDbForTests();
	fs.rmSync(tmp, { recursive: true, force: true });
});

test("migration: audience=room iff a live rooms row exists (never kind=teach)", () => {
	const db = rooms.roomDb();
	const rows = db.prepare("SELECT chat_id, kind, audience FROM chats ORDER BY chat_id").all() as { chat_id: string; kind: string; audience: string }[];
	const by: Record<string, { chat_id: string; kind: string; audience: string }> = Object.fromEntries(rows.map((r) => [r.chat_id, r]));
	assert.equal(by.chat_live_teach!.audience, "room", "teach chat with a live room is room");
	assert.equal(by.chat_swept_teach!.audience, "solo", "old teach chat with no room row migrates to solo");
	assert.equal(by.chat_solo_practice!.audience, "solo", "practice chat without a room stays solo");
});

test("new sessions store audience explicitly at creation; room only for room", () => {
	writeChat("chat_solo_teach");
	assert.equal(rooms.setChatOwner("chat_solo_teach", "host_a", "teaching", "solo"), true);
	assert.equal(rooms.chatAudience("chat_solo_teach"), "solo");
	assert.equal(rooms.getRoomByChat("chat_solo_teach"), null, "a solo session has no room row");

	writeChat("chat_room_teach");
	assert.equal(rooms.setChatOwner("chat_room_teach", "host_a", "teaching", "room"), true);
	assert.equal(rooms.chatAudience("chat_room_teach"), "room");
	writeChat("chat_room_practice", "practice");
	assert.equal(rooms.setChatOwner("chat_room_practice", "host_a", "practice", "room"), true);
	assert.equal(rooms.chatOwnership("chat_room_practice")?.kind, "practice");
	assert.equal(rooms.chatAudience("chat_room_practice"), "room");
});

test("start room = explicit solo->room promotion, row + flag together; other host refused", () => {
	writeChat("chat_promote", "practice");
	rooms.setChatOwner("chat_promote", "host_a", "practice", "solo");
	assert.equal(rooms.createRoom("chat_promote", "host_b").ok, false);
	assert.equal(rooms.chatAudience("chat_promote"), "solo");
	const res = rooms.createRoom("chat_promote", "host_a");
	assert.equal(res.ok, true);
	assert.equal(rooms.chatAudience("chat_promote"), "room", "room row and audience flag land together");
	assert.equal(rooms.getRoomByChat("chat_promote")?.code, res.ok ? res.room.code : "");
});

test("sweep deletes the room row and the audience flag together", () => {
	writeChat("chat_sweep_aud");
	rooms.setChatOwner("chat_sweep_aud", "host_a", "teaching", "room");
	const created = rooms.createRoom("chat_sweep_aud", "host_a");
	assert.equal(created.ok, true);
	const code = created.ok ? created.room.code : "";
	rooms.roomDb().prepare("UPDATE rooms SET last_activity_at = ? WHERE code = ?").run(Date.now() - 25 * 3600 * 1000, code);
	rooms.sweepExpiredRooms(Date.now());
	assert.equal(rooms.getRoomByCode(code), null);
	assert.equal(rooms.chatAudience("chat_sweep_aud"), "solo", "audience flag swept with the row");
});
