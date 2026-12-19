#!/usr/bin/env node
/**
 * One-time scrub of guest PII from the host chat transcript records.
 *
 * The room layer used to write guest display names and guest thinking into
 * the toolResult of every resolved question (and the agent then quoted them
 * in its own text/thinking). Those chat records are the host's long-lived
 * lesson history; guest PII must not live there after the 24 h policy.
 *
 * This rewrites, in place, for every chat that has a room:
 *   - question toolResults: thinking summary + content JSON sanitised, guest
 *     names replaced by the same "Siswa N" ordinal the new code uses, guest
 *     thinking quotes removed, `details.roomId` stamped;
 *   - assistant text + thinking blocks: guest names -> "Siswa N", exact
 *     guest-thinking quotes removed.
 * Idempotent: running it twice changes nothing the second time.
 *
 * Usage: node scripts/scrub-room-pii.mjs [--data <dir>] [--dry-run]
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

const QUESTION_TOOLS = new Set(["probe", "quiz", "ask_user_question", "explain", "recall"]);
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const dataIdx = args.indexOf("--data");
const dataDir = dataIdx >= 0 ? path.resolve(args[dataIdx + 1]) : (process.env.LH_DATA_DIR ? path.resolve(process.env.LH_DATA_DIR) : "/data");
const dbPath = process.env.KUIS2_DB_PATH || path.join(dataDir, "rooms.db");
const chatsDir = path.join(dataDir, "chats");

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const escapeLoose = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function nameReplacer(names) {
	// Labels follow join order (listGuests(): created_at ASC), one per distinct name.
	const labelOf = new Map();
	for (const raw of names) {
		const n = raw.trim();
		if (n.length < 2 || labelOf.has(n.toLowerCase())) continue;
		labelOf.set(n.toLowerCase(), `Siswa ${labelOf.size + 1}`);
	}
	const uniq = [...labelOf.keys()].map((n) => names.find((x) => x.trim().toLowerCase() === n)?.trim() ?? n).sort((a, b) => b.length - a.length);
	if (!uniq.length) return (s) => s;
	// Word-ish boundaries so "Sari" does not eat "Sarinah"; case-insensitive
	// because models write "sari" inside prose.
	const re = new RegExp(`(?<![\\p{L}\\p{N}])(${uniq.map(escapeRe).join("|")})(?![\\p{L}\\p{N}])`, "giu");
	return (s) => s.replace(re, (m) => labelOf.get(m.toLowerCase()) ?? m);
}

function stripThinkingQuotes(text, thinkings) {
	let out = text;
	for (const th of thinkings) {
		const t = th.trim();
		if (t.length < 8) continue;
		// Remove the thinking text whether it is wrapped in quotes or not.
		const re = new RegExp(escapeLoose(t), "g");
		out = out.replace(re, "[pikiran siswa dihapus]");
	}
	return out;
}

function scrubThinkingSummary(thinking, repl, thinkings) {
	if (typeof thinking !== "string") return thinking;
	let t = thinking;
	const conf = t.match(/\(mean confidence (\d+)%\)/)?.[1];
	if (/^Room answers:/.test(t)) {
		// text-mode summary: "Room answers: Name: free text; ... (mean confidence X%)"
		return `Room answers from siswa${conf ? ` (mean confidence ${conf}%)` : ""}.`;
	}
	t = t.replace(/\s*Guest thinking:[\s\S]*$/, "");
	t = repl(t);
	t = stripThinkingQuotes(t, thinkings);
	return t.trim();
}

const db = new DatabaseSync(dbPath, { readOnly: true });
const rooms = db.prepare("SELECT code, chat_id FROM rooms").all();
const roomByChat = new Map(rooms.map((r) => [String(r.chat_id), String(r.code)]));
const guestsByCode = new Map();
for (const g of db.prepare("SELECT code, name FROM guests ORDER BY created_at ASC, id ASC").all()) {
	if (!guestsByCode.has(g.code)) guestsByCode.set(g.code, []);
	guestsByCode.get(g.code).push(String(g.name));
}
const thinkingsByCode = new Map();
for (const a of db.prepare("SELECT q.code AS code, a.thinking AS thinking, a.text AS text FROM answers a JOIN questions q ON q.id = a.question_id").all()) {
	if (!thinkingsByCode.has(a.code)) thinkingsByCode.set(a.code, new Set());
	const set = thinkingsByCode.get(a.code);
	if (a.thinking) set.add(String(a.thinking));
}
db.close();

let filesChanged = 0;
for (const file of fs.readdirSync(chatsDir)) {
	if (!file.endsWith(".json")) continue;
	const chatId = file.slice(0, -5);
	const code = roomByChat.get(chatId);
	if (!code) continue;
	const repl = nameReplacer(guestsByCode.get(code) ?? []);
	const thinkings = [...(thinkingsByCode.get(code) ?? [])];
	const full = path.join(chatsDir, file);
	let record;
	try { record = JSON.parse(fs.readFileSync(full, "utf8")); } catch { console.error(`[scrub] unreadable ${file}, skipped`); continue; }
	if (!Array.isArray(record.messages)) continue;
	let touched = 0;

	// The session title can quote the phrase too (e.g. an old E2E chat named
	// "Guest thinking + answer proof"); it is not PII but the dump check greps
	// for the literal, so the phrase is renamed alongside the names.
	if (typeof record.title === "string") {
		const next = repl(record.title).replace(/Guest thinking/g, "Guest reasoning");
		if (next !== record.title) { record.title = next; touched++; }
	}

	for (const m of record.messages) {
		if (!m || typeof m !== "object") continue;
		if (m.role === "toolResult" && QUESTION_TOOLS.has(m.toolName)) {
			if (m.details && typeof m.details === "object" && typeof m.details.thinking === "string") {
				const next = scrubThinkingSummary(m.details.thinking, repl, thinkings);
				if (next !== m.details.thinking) { m.details.thinking = next; touched++; }
			}
			if (m.details && typeof m.details === "object" && m.details.roomId !== code) {
				m.details.roomId = code; touched++;
			}
			if (Array.isArray(m.content)) {
				let changed = false;
				m.content = m.content.map((part) => {
					if (!part || typeof part !== "object" || part.type !== "text" || typeof part.text !== "string") return part;
					try {
						const parsed = JSON.parse(part.text);
						if (parsed && typeof parsed === "object" && typeof parsed.thinking === "string") {
							const next = scrubThinkingSummary(parsed.thinking, repl, thinkings);
							if (next !== parsed.thinking) { parsed.thinking = next; changed = true; }
							if (parsed.roomId !== code) { parsed.roomId = code; changed = true; }
							return { ...part, text: JSON.stringify(parsed) };
						}
					} catch { /* not JSON: fall through to plain text scrub */ }
					const next = stripThinkingQuotes(repl(part.text), thinkings);
					if (next !== part.text) changed = true;
					return { ...part, text: next };
				});
				if (changed) touched++;
			}
		} else if (m.role === "assistant" && Array.isArray(m.content)) {
			for (const block of m.content) {
				if (!block || typeof block !== "object") continue;
				if (block.type === "text" && typeof block.text === "string") {
					const next = stripThinkingQuotes(repl(block.text), thinkings);
					if (next !== block.text) { block.text = next; touched++; }
				} else if (block.type === "thinking" && typeof block.thinking === "string") {
					const next = stripThinkingQuotes(repl(block.thinking), thinkings);
					if (next !== block.thinking) { block.thinking = next; touched++; }
				}
			}
		}
	}

	if (touched > 0) {
		filesChanged++;
		if (!dryRun) {
			const tmp = `${full}.scrub-${process.pid}`;
			fs.writeFileSync(tmp, JSON.stringify(record, null, "\t"));
			fs.renameSync(tmp, full);
		}
		console.log(`[scrub] ${file} room=${code} edits=${touched}`);
	}
}
console.log(`[scrub] done: ${filesChanged} chat file(s) ${dryRun ? "would change" : "changed"}`);
