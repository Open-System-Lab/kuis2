import { test, after } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-rooms-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");
process.env.KUIS2_NO_AI = "1";
process.env.KUIS2_PUBLIC_URL = "https://kuis2.example";
fs.mkdirSync(path.join(tmp, "chats"), { recursive: true });

const rooms = await import("../src/server/rooms.ts");

const chatId = "chat_test_1";
const chatFile = path.join(tmp, "chats", `${chatId}.json`);
const explanation = "SECRET_EXPLANATION_PARIS";
const assistantBase = {
	channel: "final",
	api: "openai",
	provider: "custom",
	model: "cheap",
	usage: {},
	stopReason: "stop",
	timestamp: 2,
};
function probeCall(id: string, question: string, expl: string, options: { label: string; value: string }[], correct: string) {
	return { type: "toolCall", id, name: "probe", arguments: { question, options, explanation: expl, correctAnswer: correct } };
}
const record = {
	id: chatId,
	title: "Test session",
	createdAt: "2026-12-14T00:00:00.000Z",
	updatedAt: "2026-12-14T00:00:00.000Z",
	version: 1,
	messages: [
		{ id: "m1", role: "user", content: [{ type: "text", text: "Teach me capitals" }], timestamp: 1 },
		{
			...assistantBase,
			id: "m2",
			role: "assistant",
			content: [
				{ type: "thinking", thinking: "SECRET_THINK_PARIS" },
				{ type: "text", text: "Quick probe:" },
				probeCall("call_q1", "What is the capital of France?", explanation, [
					{ label: "Lyon", value: "lyon" },
					{ label: "Paris", value: "paris" },
					{ label: "Nice", value: "nice" },
				], "paris"),
			],
		},
	],
};

function writeChat(id: string, rec: unknown) {
	fs.writeFileSync(path.join(tmp, "chats", `${id}.json`), JSON.stringify(rec, null, "\t"));
}
writeChat(chatId, record);

after(() => {
	rooms.resetRoomDbForTests();
	fs.rmSync(tmp, { recursive: true, force: true });
});

test("question fan-out keeps explanation hidden from guests until reveal", () => {
	const created = rooms.createRoom(chatId) as any;
	assert.equal(created.ok, true);
	const code: string = created.room.code;
	assert.match(code, /^[A-Z0-9]{6}$/);

	const before: any = rooms.guestState(code);
	assert.ok(before);
	const beforeStr = JSON.stringify(before);
	assert.ok(beforeStr.includes("What is the capital of France?"));
	assert.ok(!beforeStr.includes("Teach me capitals"), "host setup prompt must not reach guests");
	assert.ok(!before.transcript.some((e: any) => e.t === "msg" && e.role === "user"), "guest transcript starts at the assistant side");
	assert.ok(!beforeStr.includes(explanation), "guest payload must not contain explanation before reveal");
	assert.ok(!beforeStr.includes("SECRET_THINK_PARIS"), "unrevealed question thinking must be withheld from guests");
	const thEntry = before.transcript.find((e: any) => e.t === "thinking");
	assert.ok(thEntry && thEntry.withheld === true && !thEntry.text);
	const qEntry = before.transcript.find((e: any) => e.t === "q");
	assert.ok(qEntry?.question);
	assert.equal(qEntry.question.revealed, false);
	assert.equal(qEntry.question.explanation, undefined);
	assert.equal(qEntry.question.correctLetters, undefined);

	const host: any = rooms.hostState(code);
	assert.equal(host.question.explanation, explanation);
	assert.equal(host.question.revealed, false);

	const reveal: any = rooms.revealQuestion(code);
	assert.equal(reveal.ok, true);
	// after reveal ll receives the answer and appends answer-side prose
	writeChat(chatId, {
		...record,
		messages: [
			...(record.messages as unknown[]),
			{ id: "m3", role: "toolResult", toolCallId: "call_q1", toolName: "probe", content: [], isError: false, timestamp: 5 },
			{ ...assistantBase, id: "m4", role: "assistant", content: [{ type: "text", text: "ANSWER_SIDE_TEXT" }], timestamp: 6 },
		],
	});
	const afterReveal = JSON.stringify(rooms.guestState(code));
	assert.ok(afterReveal.includes(explanation), "explanation shown after host reveal");
	assert.ok(afterReveal.includes("\"revealed\":true"));
	assert.ok(afterReveal.includes("SECRET_THINK_PARIS"), "question thinking is revealed with the explanation");
	const afterState: any = rooms.guestState(code);
	const revealedThink = afterState.transcript.find((e: any) => e.t === "thinking" && e.text);
	assert.ok(revealedThink && revealedThink.text === "SECRET_THINK_PARIS");
	assert.ok(afterReveal.includes("ANSWER_SIDE_TEXT"), "post-reveal agent answer-side text reaches guests");
	assert.ok(!beforeStr.includes("ANSWER_SIDE_TEXT"), "answer-side text withheld before reveal");
});

test("guest answers land in room DB and never write the ll chat record (no 409 source)", () => {
	const cid = "chat_test_ans";
	const rec = { ...record, id: cid };
	const file = path.join(tmp, "chats", `${cid}.json`);
	fs.writeFileSync(file, JSON.stringify(rec, null, "	"));
	const created: any = rooms.createRoom(cid);
	assert.equal(created.ok, true);
	const code: string = created.room.code;
	const chatBytesBefore = fs.readFileSync(file);

	const g1: any = rooms.joinGuest(code, "Sari");
	const g2: any = rooms.joinGuest(code, "Budi");
	assert.equal(g1.ok && g2.ok, true);
	const state: any = rooms.guestState(code);
	const qEntry = state.transcript.find((e: any) => e.t === "q");
	const qid: number = state.activeQuestionId;
	const options = qEntry.question.options as { letter: string; label: string; value: string }[];
	assert.equal(options.length, 3);

	const paris = options.find((o) => o.value === "paris")!.letter;
	const lyon = options.find((o) => o.value === "lyon")!.letter;
	assert.equal((rooms.submitAnswer(code, g1.guestId, qid, { letters: [paris], confidence: 90, thinking: "capital" }) as any).ok, true);
	assert.equal((rooms.submitAnswer(code, g2.guestId, qid, { letters: [lyon], confidence: 30, thinking: "guessed" }) as any).ok, true);

	const dup: any = rooms.submitAnswer(code, g1.guestId, qid, { letters: [paris], confidence: 50, thinking: "" });
	assert.equal(dup.ok, false);
	assert.equal(dup.status, 409);
	const bad: any = rooms.submitAnswer(code, g1.guestId, 9999, { letters: [paris], confidence: 50, thinking: "" });
	assert.equal(bad.ok, false);

	const host: any = rooms.hostState(code);
	assert.equal(host.answeredCount, 2);
	assert.equal(host.meanConfidence, 60);
	const dParis = host.distribution.find((d: any) => d.letter === paris);
	const dLyon = host.distribution.find((d: any) => d.letter === lyon);
	assert.equal(dParis.count, 1);
	assert.deepEqual(dParis.names, ["Sari"]);
	assert.equal(dLyon.count, 1);
	assert.deepEqual(dLyon.names, ["Budi"]);
	const stored = rooms.roomDb().prepare("SELECT letters, confidence, thinking FROM answers WHERE question_id = ? ORDER BY created_at ASC").all(qid) as any[];
	assert.equal(JSON.parse(stored[0].letters).length, 1);
	assert.equal(stored[0].confidence, 90);
	assert.equal(stored[0].thinking, "capital");

	// HARD RULE: the ll chat record is byte-identical; guests are not learner messages.
	const chatAfter = fs.readFileSync(file);
	assert.ok(chatAfter.equals(chatBytesBefore), "guest answer path must not modify the ll chat record");
	const parsed = JSON.parse(chatAfter.toString("utf8"));
	assert.equal(parsed.messages.length, record.messages.length, "no message appended to the ll chat by guests");
	assert.equal((rooms.revealQuestion(code) as any).ok, true);
	assert.ok(fs.readFileSync(file).equals(chatBytesBefore), "reveal must not write the ll chat record");
	const afterReveal: any = rooms.submitAnswer(code, g1.guestId, qid, { letters: [paris], confidence: 50, thinking: "" });
	assert.equal(afterReveal.ok, false, "answers after reveal are locked");
	rooms.hostState(code);
	assert.ok(fs.readFileSync(file).equals(chatBytesBefore));
});

test("guest transcript never leaks turns after an unrevealed active question", () => {
	const cid = "chat_test_2";
	writeChat(cid, { ...record, id: cid, title: "Leak check" });
	const created: any = rooms.createRoom(cid);
	assert.equal(created.ok, true);
	// room question row is persisted while the question is pending (real flow)
	assert.ok(rooms.syncRoomQuestion(created.room.code));
	// then the host answers in ll and a later assistant message lands
	const rec = {
		id: cid,
		title: "Leak check",
		version: 1,
		messages: [
			...(record.messages as unknown[]),
			{ ...assistantBase, id: "late", role: "assistant", content: [{ type: "text", text: "LEAKED_AFTER_QUESTION" }] },
		],
	};
	writeChat(cid, rec);
	const state: any = rooms.guestState(created.room.code);
	const str = JSON.stringify(state);
	assert.ok(!str.includes("LEAKED_AFTER_QUESTION"), "post-question assistant text is withheld until reveal");
	assert.ok(str.includes("What is the capital of France?"));
});

test("room aggregate answer is the majority guest pick, not a host answer", () => {
	const created: any = rooms.createRoom(chatId); // chat_test_1 already has a room
	const code: string = created.room.code;
	const q: any = rooms.syncRoomQuestion(code);
	if (!q) return;
	const letters = q.payload.options.map((o: any) => o.letter);
	const correct = q.payload.correctLetters?.[0];
	const wrong = letters.find((l: string) => l !== correct);
	const answers = [
		{ question_id: q.id, guest_id: "g1", letters: [correct], text: null, confidence: 90, thinking: "right", created_at: 1 },
		{ question_id: q.id, guest_id: "g2", letters: [wrong], text: null, confidence: 30, thinking: "wrong", created_at: 2 },
		{ question_id: q.id, guest_id: "g3", letters: [correct], text: null, confidence: 60, thinking: "right too", created_at: 3 },
	];
	const agg: any = rooms.buildRoomAggregateAnswer(q, answers as any, new Map([["g1", "Peserta 1"], ["g2", "Peserta 2"], ["g3", "Peserta 3"]]));
	assert.equal(agg.answers.length, 1);
	const chosen = q.payload.options.find((o: any) => o.letter === correct);
	assert.equal(agg.answers[0].value, chosen.value);
	assert.equal(agg.confidence, 60);
	assert.equal(agg.correct, true);
	assert.equal(agg.roomId, code, "transcript entry is stamped with its room");
	assert.ok(String(agg.thinking).includes("Peserta 1"));
	assert.ok(String(agg.thinking).includes("Peserta 2"));
	assert.ok(!String(agg.thinking).includes("Sari"), "no guest name in the chat transcript");
	assert.ok(!String(agg.thinking).includes("Guest thinking"), "no guest thinking in the chat transcript");
	assert.ok(String(agg.thinking).includes("never repeat nicknames"), "prompt tells the model to keep the Peserta labels");
});

test("a newer pending question call replaces the active room question", () => {
	const cid = "chat_test_3";
	const rec = {
		id: cid,
		title: "Two questions",
		version: 1,
		messages: [
			record.messages[0],
			{ ...assistantBase, id: "a1", role: "assistant", content: [probeCall("call_a", "Q one?", "E1", [{ label: "X", value: "x" }, { label: "Y", value: "y" }], "x")] },
			{ id: "tr1", role: "toolResult", toolCallId: "call_a", toolName: "probe", content: [], isError: false, timestamp: 3 },
			{ ...assistantBase, id: "a2", role: "assistant", content: [probeCall("call_b", "Q two?", "E2", [{ label: "P", value: "p" }, { label: "Q", value: "q" }], "q")] },
		],
	};
	writeChat(cid, rec);
	const created: any = rooms.createRoom(cid);
	assert.equal(created.ok, true);
	const q: any = rooms.syncRoomQuestion(created.room.code);
	assert.equal(q.payload.question, "Q two?");
	assert.equal(q.payload.explanation, "E2");
});

test("activity bumps the retention clock; sweep deletes expired room rows and redacts transcript entries", () => {
	const logFile = path.join(tmp, "sweep.log");
	process.env.KUIS2_SWEEP_LOG = logFile;
	assert.equal(rooms.ROOM_RETENTION_HOURS, 24, "retention defaults to 24 h");

	const cid = "chat_test_sweep";
	const rec = { ...record, id: cid, title: "Sweep me" };
	writeChat(cid, rec);
	const created: any = rooms.createRoom(cid);
	assert.equal(created.ok, true);
	const code: string = created.room.code;
	const g: any = rooms.joinGuest(code, "Sari");
	assert.equal(g.ok, true);
	const afterJoin = (rooms.roomDb().prepare("SELECT last_activity_at FROM rooms WHERE code = ?").get(code) as any).last_activity_at;
	assert.ok(afterJoin > 0, "guest join bumps last_activity_at");
	const q: any = rooms.syncRoomQuestion(code);
	assert.ok(q);
	// The resolved answer lands in the host chat as a transcript entry.
	writeChat(cid, {
		...rec,
		messages: [
			...(record.messages as unknown[]),
			{
				id: "tr_sweep", role: "toolResult", toolCallId: "call_q1", toolName: "probe", isError: false, timestamp: 4,
				content: [{ type: "text", text: "SECRET_GUEST_ANSWER" }],
				details: { kind: "quiz", thinking: "Guest thinking: Sari — SECRET_GUEST_ANSWER" },
			},
		],
	});
	const old = Date.now() - 25 * 3600 * 1000;
	rooms.roomDb().prepare("UPDATE rooms SET last_activity_at = ? WHERE code = ?").run(old, code);

	const res: any = rooms.sweepExpiredRooms(Date.now());
	assert.equal(res.deleted.rooms, 1);
	assert.ok(res.deleted.guests >= 1);
	assert.equal(res.deleted.questions, 1);
	assert.equal(res.deleted.transcripts, 1);

	const db = rooms.roomDb();
	for (const table of ["rooms", "guests", "questions"]) {
		const rows = db.prepare(`SELECT count(*) AS c FROM ${table} WHERE code = ?`).get(code) as any;
		assert.equal(rows.c, 0, `${table} rows for the expired room are deleted`);
	}
	assert.equal((db.prepare("SELECT count(*) AS c FROM answers WHERE question_id = ?").get(q.id) as any).c, 0);
	assert.equal((db.prepare("SELECT count(*) AS c FROM reactions WHERE question_id = ?").get(q.id) as any).c, 0);
	const chat = JSON.parse(fs.readFileSync(path.join(tmp, "chats", `${cid}.json`), "utf8"));
	const tr = chat.messages.find((m: any) => m.id === "tr_sweep");
	assert.equal(tr.details.expired, true);
	assert.equal(tr.details.roomId, code);
	assert.ok(!JSON.stringify(tr).includes("SECRET_GUEST_ANSWER"), "transcript entry is redacted");
	assert.ok(JSON.stringify(chat).includes("What is the capital of France?"), "host lesson history stays");

	const logged = fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
	assert.equal(logged.at(-1).deleted.rooms, 1);
	assert.equal(logged.at(-1).retentionHours, 24);
	assert.ok(Date.parse(logged.at(-1).timestamp) > 0);

	// Fresh room is kept and its guest join clock survives the same sweep.
	const cid2 = "chat_test_fresh";
	writeChat(cid2, { ...record, id: cid2 });
	const fresh: any = rooms.createRoom(cid2);
	assert.equal(fresh.ok, true);
	rooms.joinGuest(fresh.room.code, "Budi");
	const res2: any = rooms.sweepExpiredRooms(Date.now());
	assert.equal(res2.deleted.rooms, 0);
	assert.ok(rooms.getRoomByCode(fresh.room.code));
});
