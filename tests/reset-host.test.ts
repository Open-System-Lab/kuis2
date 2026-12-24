import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { argon2Sync, randomBytes, timingSafeEqual } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-reset-host-"));
process.env.LH_DATA_DIR = tmp;
process.env.KUIS2_DB_PATH = path.join(tmp, "rooms.db");

// argon2id params equal scripts/reset-host.sh (m=65536,t=3,p=1).
function hashPassword(password: string): string {
	const nonce = randomBytes(16);
	const tag = argon2Sync("argon2id", { message: Buffer.from(password, "utf8"), nonce, parallelism: 1, tagLength: 32, memory: 65536, passes: 3 });
	return `argon2id$v=1$m=65536,t=3,p=1$${nonce.toString("base64url")}$${tag.toString("base64url")}`;
}
function verifyPassword(password: string, stored: string): boolean {
	const parts = stored.split("$");
	if (parts.length !== 5) return false;
	const nonce = Buffer.from(parts[3]!, "base64url");
	const expected = Buffer.from(parts[4]!, "base64url");
	const got = argon2Sync("argon2id", { message: Buffer.from(password, "utf8"), nonce, parallelism: 1, tagLength: expected.length, memory: 65536, passes: 3 });
	return got.length === expected.length && timingSafeEqual(got, expected);
}

const dbPath = process.env.KUIS2_DB_PATH;
const db = new DatabaseSync(dbPath);
db.exec(`CREATE TABLE hosts (
	id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
	display_name TEXT NOT NULL, created_at INTEGER NOT NULL,
	status TEXT NOT NULL DEFAULT 'active', plan TEXT NOT NULL DEFAULT 'free', plan_until INTEGER,
	role TEXT NOT NULL DEFAULT 'host', rooms_limit INTEGER)`);
const oldHash = hashPassword("old-password-1");
db.prepare("INSERT INTO hosts (id,email,password_hash,display_name,created_at) VALUES (?,?,?,?,?)")
	.run("host_t1", "host@example.com", oldHash, "Host", 1);
db.close();

const script = path.join(import.meta.dirname, "..", "scripts", "reset-host.sh");
function run(args: string[], input: string) {
	return spawnSync("bash", [script, ...args], { input, encoding: "utf8" });
}
const hashOf = () => {
	const d = new DatabaseSync(dbPath, { readOnly: true });
	const r = d.prepare("SELECT password_hash FROM hosts WHERE email = ?").get("host@example.com") as { password_hash: string };
	d.close();
	return r.password_hash;
};

test("reset-host.sh dry-run reports without touching the hash", () => {
	const newPw = "brand-new-secret-42";
	const r = run(["--dry-run", "--db", dbPath, "Host@Example.com "], newPw);
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /DRY RUN: would reset password for host@example\.com \(host host_t1/);
	assert.ok(!r.stdout.includes(newPw) && !r.stderr.includes(newPw));
	assert.equal(hashOf(), oldHash);
});

test("reset-host.sh writes a verifiable argon2id hash and never prints the password", () => {
	const newPw = "brand-new-secret-42";
	const r = run(["--db", dbPath, "host@example.com"], newPw);
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /Password reset for host@example\.com \(host host_t1\)/);
	assert.ok(!r.stdout.includes(newPw) && !r.stderr.includes(newPw));
	const stored = hashOf();
	assert.notEqual(stored, oldHash);
	assert.match(stored, /^argon2id\$v=1\$m=65536,t=3,p=1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
	assert.equal(verifyPassword(newPw, stored), true);
	assert.equal(verifyPassword("old-password-1", stored), false);
});

test("reset-host.sh refuses short passwords and unknown emails", () => {
	const before = hashOf();
	const short = run(["--db", dbPath, "host@example.com"], "short");
	assert.equal(short.status, 2);
	assert.equal(hashOf(), before);
	const unknown = run(["--db", dbPath, "nobody@example.com"], "brand-new-secret-42");
	assert.equal(unknown.status, 1);
	assert.match(unknown.stderr, /no host with email nobody@example\.com/);
	assert.equal(hashOf(), before);
});
