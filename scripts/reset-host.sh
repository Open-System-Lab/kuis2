#!/usr/bin/env bash
# Reset the password hash for one OpenMastery host account.
# Runbook (DB lives in the kuis2 container's /data volume; host cannot traverse it):
#   read -rsp 'New password: ' PW; echo
#   sudo docker cp scripts/reset-host.sh kuis2:/tmp/reset-host.sh
#   printf '%s' "$PW" | sudo docker exec -i kuis2 bash /tmp/reset-host.sh host@example.com --dry-run
#   printf '%s' "$PW" | sudo docker exec -i kuis2 bash /tmp/reset-host.sh host@example.com
#   sudo docker exec kuis2 rm -f /tmp/reset-host.sh; unset PW
# New password arrives on stdin only (never argv/env, never printed, never logged).
# argon2id params match hashPassword() in src/server/room-auth.ts: m=65536,t=3,p=1.
# Existing kuis2_host cookies stay valid up to 7 d after a reset; to revoke every
# host session, also remove /data/.kuis2-cookie-salt and restart kuis2.
# Usage: scripts/reset-host.sh <email> [--dry-run] [--db <path>]
set -euo pipefail

DRY_RUN=0
DB="${KUIS2_DB_PATH:-${LH_DATA_DIR:-/data}/rooms.db}"
EMAIL=""
while [ $# -gt 0 ]; do
	case "$1" in
		--dry-run) DRY_RUN=1 ;;
		--db) shift; DB="${1:?--db needs a path}" ;;
		-h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
		--) shift; break ;;
		--*) echo "unknown option: $1" >&2; exit 2 ;;
		*) if [ -n "$EMAIL" ]; then echo "unexpected argument: $1" >&2; exit 2; fi; EMAIL="$1" ;;
	esac
	shift
done
if [ -z "$EMAIL" ] && [ $# -gt 0 ]; then EMAIL="$1"; fi
[ -n "$EMAIL" ] || { echo "usage: $0 <email> [--dry-run] [--db <path>]  (new password on stdin)" >&2; exit 2; }

export RESET_EMAIL="$EMAIL" RESET_DB="$DB" RESET_DRY_RUN="$DRY_RUN"
exec node --input-type=module -e '
import { argon2Sync, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

const email = process.env.RESET_EMAIL.trim().toLowerCase();
const dbPath = process.env.RESET_DB;
const dryRun = process.env.RESET_DRY_RUN === "1";
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { console.error("invalid email"); process.exit(2); }
if (process.stdin.isTTY) { console.error("pipe the new password on stdin (see runbook in the script header)"); process.exit(2); }
const password = fs.readFileSync(0, "utf8").replace(/\r?\n$/, "");
if (password.length < 8 || password.length > 200) { console.error("password must be 8..200 chars on stdin"); process.exit(2); }
if (!fs.existsSync(dbPath)) { console.error(`db not found: ${dbPath}`); process.exit(2); }
const db = new DatabaseSync(dbPath, { readOnly: dryRun });
let host;
try {
	host = db.prepare("SELECT id, email, status FROM hosts WHERE email = ?").get(email);
} catch (err) {
	db.close();
	console.error(`cannot read hosts table in ${dbPath}: ${err.message}`);
	process.exit(2);
}
if (!host) { db.close(); console.error(`no host with email ${email}`); process.exit(1); }
const nonce = randomBytes(16);
const tag = argon2Sync("argon2id", { message: Buffer.from(password, "utf8"), nonce, parallelism: 1, tagLength: 32, memory: 65536, passes: 3 });
const hash = `argon2id$v=1$m=65536,t=3,p=1$${nonce.toString("base64url")}$${tag.toString("base64url")}`;
if (dryRun) {
	db.close();
	console.log(`DRY RUN: would reset password for ${host.email} (host ${host.id}, status ${host.status}); argon2id hash computed (${hash.length} chars), DB untouched`);
} else {
	const res = db.prepare("UPDATE hosts SET password_hash = ? WHERE id = ?").run(hash, host.id);
	db.close();
	if (Number(res.changes) !== 1) { console.error(`update changed ${res.changes} rows, expected 1`); process.exit(1); }
	console.log(`Password reset for ${host.email} (host ${host.id})`);
}
'
