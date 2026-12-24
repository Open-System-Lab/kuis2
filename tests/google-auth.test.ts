/** Google host sign-in: OIDC claim checks, signed state, host rows (create / link by email / no password). */
import { DatabaseSync } from "node:sqlite";
import { argon2Sync, randomBytes } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-google-auth-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");

const { parseGoogleIdToken, newOAuthState, sealOAuthState, openOAuthState, sanitizeNext, googleRedirectUri } =
	await import("../src/server/google-oauth.ts");
const { resolveGoogleHost, hostByEmail, roomDb, resetRoomDbForTests } = await import("../src/server/rooms.ts");
const { isAdminHost } = await import("../src/server/admin.ts");
const { isPublicPath } = await import("../src/server/room-auth.ts");

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const fakeIdToken = (claims: Record<string, unknown>) => `${b64({ alg: "RS256" })}.${b64(claims)}.sig`;
const NOW = 1_800_000_000_000;

function legacyHash(pw: string): string {
	const nonce = randomBytes(16);
	const tag = argon2Sync("argon2id", { message: Buffer.from(pw, "utf8"), nonce, parallelism: 1, tagLength: 32, memory: 65536, passes: 3 });
	return `argon2id$v=1$m=65536,t=3,p=1$${nonce.toString("base64url")}$${tag.toString("base64url")}`;
}

test("id_token: accepts a valid Google claim set", () => {
	const tok = fakeIdToken({
		iss: "https://accounts.google.com", aud: "cid.apps.googleusercontent.com", sub: "sub-1",
		email: "Guru@Example.com", email_verified: true, name: "Bu Guru", exp: NOW / 1000 + 600, iat: NOW / 1000,
	});
	const claims = parseGoogleIdToken(tok, "cid.apps.googleusercontent.com", NOW);
	assert.equal(claims?.sub, "sub-1");
	assert.equal(claims?.email, "guru@example.com");
	assert.equal(claims?.name, "Bu Guru");
});

test("id_token: rejects wrong aud, wrong iss, expired, unverified email", () => {
	const base = { iss: "https://accounts.google.com", aud: "cid", sub: "s", email: "a@b.co", email_verified: true, exp: NOW / 1000 + 600 };
	assert.equal(parseGoogleIdToken(fakeIdToken({ ...base, aud: "other" }), "cid", NOW), null);
	assert.equal(parseGoogleIdToken(fakeIdToken({ ...base, iss: "https://evil.example" }), "cid", NOW), null);
	assert.equal(parseGoogleIdToken(fakeIdToken({ ...base, exp: NOW / 1000 - 1 }), "cid", NOW), null);
	assert.equal(parseGoogleIdToken(fakeIdToken({ ...base, email_verified: false }), "cid", NOW), null);
	assert.equal(parseGoogleIdToken("not-a-jwt", "cid", NOW), null);
});

test("state cookie: sealed round-trips, tampered or stale rejected", () => {
	const state = newOAuthState("/chat/abc?x=1");
	const sealed = sealOAuthState(state);
	const opened = openOAuthState(sealed, state.t + 1000);
	assert.deepEqual(opened, state);
	assert.equal(openOAuthState(sealed.slice(0, -2) + "xx", state.t), null);
	assert.equal(openOAuthState(sealed, state.t + 11 * 60 * 1000), null);
	assert.equal(sanitizeNext("//evil.example"), "/");
	assert.equal(sanitizeNext("https://evil.example"), "/");
});

test("redirect_uri uses KUIS2_PUBLIC_URL", () => {
	const req = new Request("https://kuis2.fitrafep.com/api/auth/google");
	assert.equal(
		googleRedirectUri(req, { KUIS2_PUBLIC_URL: "https://kuis2.fitrafep.com/" }),
		"https://kuis2.fitrafep.com/api/auth/callback/google",
	);
});

test("host rows: create, link existing by email, reuse by sub, conflict, no student tables", () => {
	resetRoomDbForTests();
	// Legacy email/password row inserted directly (no app code creates one any more).
	roomDb().prepare("INSERT INTO hosts (id, email, password_hash, display_name, created_at, status) VALUES (?, ?, ?, ?, ?, 'active')")
		.run("host_lama", "lama@example.com", legacyHash("sandi-lama-1"), "Lama", 1);
	// Re-open: the migration strips every legacy hash.
	resetRoomDbForTests();

	// New Google user → new host row, blank password_hash.
	const fresh = resolveGoogleHost({ googleSub: "sub-new", email: "baru@example.com", displayName: "Baru" });
	assert.ok(fresh.ok && fresh.created);
	assert.equal(fresh.host.email, "baru@example.com");
	assert.equal(hostByEmail("baru@example.com")!.password_hash, "");

	// Existing legacy host → linked by verified email, keeps its id, hash already stripped.
	const before = hostByEmail("lama@example.com")!;
	assert.equal(before.password_hash, "");
	const linked = resolveGoogleHost({ googleSub: "sub-old", email: "LAMA@example.com", displayName: "Lama" });
	assert.ok(linked.ok && !linked.created);
	assert.equal(linked.host.id, before.id);
	assert.equal(hostByEmail("lama@example.com")!.password_hash, "");
	assert.equal(hostByEmail("lama@example.com")!.google_sub, "sub-old");

	// Returning Google user → same row by sub even if email case differs.
	const again = resolveGoogleHost({ googleSub: "sub-old", email: "lama@example.com" });
	assert.ok(again.ok && !again.created);
	assert.equal(again.host.id, before.id);

	// Different Google sub claiming an already-linked email → refused.
	const conflict = resolveGoogleHost({ googleSub: "sub-other", email: "lama@example.com" });
	assert.ok(!conflict.ok && conflict.status === 409);

	// Only hosts table was touched: rooms/guests/answers stay empty.
	const db = new DatabaseSync(process.env.KUIS2_DB_PATH!, { readOnly: true });
	const count = (t: string) => (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;
	assert.equal(count("hosts"), 2);
	assert.equal(count("rooms"), 0);
	assert.equal(count("guests"), 0);
	assert.equal(count("answers"), 0);
	db.close();
});

test("ADMIN_EMAILS: lowercased email becomes admin and adopts legacy breakglass chats", () => {
	resetRoomDbForTests();
	process.env.ADMIN_EMAILS = " fitra.fep@gmail.com , Other@Example.com";
	try {
		const db = roomDb();
		db.prepare("INSERT INTO chats (chat_id, host_id, kind, created_at) VALUES ('legacy-chat', 'breakglass', 'teaching', 1)").run();
		const res = resolveGoogleHost({ googleSub: "sub-fitra", email: "Fitra.Fep@Gmail.com", displayName: "Fitra" });
		assert.ok(res.ok && res.created);
		assert.equal(res.host.email, "fitra.fep@gmail.com");
		assert.equal(isAdminHost(res.host.id), true);
		assert.equal(isAdminHost(freshNonAdmin()), false);
		const row = db.prepare("SELECT host_id FROM chats WHERE chat_id = 'legacy-chat'").get() as { host_id: string };
		assert.equal(row.host_id, res.host.id);
		assert.equal((db.prepare("SELECT role FROM hosts WHERE id = ?").get(res.host.id) as { role: string }).role, "admin");
	} finally {
		delete process.env.ADMIN_EMAILS;
	}
});

function freshNonAdmin(): string {
	const r = resolveGoogleHost({ googleSub: "sub-plain", email: "orang@example.com" });
	assert.ok(r.ok);
	return r.host.id;
}

test("public paths include the Google OAuth handshake only", () => {
	assert.equal(isPublicPath("/api/auth/google"), true);
	assert.equal(isPublicPath("/api/auth/callback/google"), true);
	assert.equal(isPublicPath("/api/auth/google/extra"), false);
});
