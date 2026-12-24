#!/usr/bin/env bash
# Offline operator script: delete one OpenMastery host row (no web UI for this).
# Runbook (DB lives in the kuis2 container's /data volume; host cannot traverse it):
#   sudo docker cp scripts/delete-host.sh kuis2:/tmp/delete-host.sh
#   sudo docker exec kuis2 bash /tmp/delete-host.sh host@example.com --dry-run
#   sudo docker exec kuis2 bash /tmp/delete-host.sh host@example.com
#   sudo docker exec kuis2 rm -f /tmp/delete-host.sh
# Only the hosts row is removed; sessions/rooms stay in rooms.db and chat JSON
# files stay on disk (re-create the host via Google login to regain access).
# Existing kuis2_host cookies stop working on the next request (hostById is null).
# Usage: scripts/delete-host.sh <email> [--dry-run] [--db <path>]
set -euo pipefail

DRY_RUN=0
DB="${KUIS2_DB_PATH:-${LH_DATA_DIR:-/data}/rooms.db}"
EMAIL=""
while [ $# -gt 0 ]; do
	case "$1" in
		--dry-run) DRY_RUN=1 ;;
		--db) shift; DB="${1:?--db needs a path}" ;;
		-h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
		--) shift; break ;;
		--*) echo "unknown option: $1" >&2; exit 2 ;;
		*) if [ -n "$EMAIL" ]; then echo "unexpected argument: $1" >&2; exit 2; fi; EMAIL="$1" ;;
	esac
	shift
done
if [ -z "$EMAIL" ] && [ $# -gt 0 ]; then EMAIL="$1"; fi
[ -n "$EMAIL" ] || { echo "usage: $0 <email> [--dry-run] [--db <path>]" >&2; exit 2; }

export DELETE_EMAIL="$EMAIL" DELETE_DB="$DB" DELETE_DRY_RUN="$DRY_RUN"
exec node --input-type=module -e '
import * as fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

const email = process.env.DELETE_EMAIL.trim().toLowerCase();
const dbPath = process.env.DELETE_DB;
const dryRun = process.env.DELETE_DRY_RUN === "1";
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { console.error("invalid email"); process.exit(2); }
if (!fs.existsSync(dbPath)) { console.error(`db not found: ${dbPath}`); process.exit(2); }
const db = new DatabaseSync(dbPath, { readOnly: dryRun });
let host;
try {
	host = db.prepare("SELECT id, email, status, role FROM hosts WHERE email = ?").get(email);
} catch (err) {
	db.close();
	console.error(`cannot read hosts table in ${dbPath}: ${err.message}`);
	process.exit(2);
}
if (!host) { db.close(); console.error(`no host with email ${email}`); process.exit(1); }
const chats = Number(db.prepare("SELECT count(*) AS n FROM chats WHERE host_id = ?").get(host.id).n);
if (dryRun) {
	db.close();
	console.log(`DRY RUN: would delete host ${host.email} (host ${host.id}, status ${host.status}, role ${host.role}); ${chats} chats keep its id, DB untouched`);
} else {
	const res = db.prepare("DELETE FROM hosts WHERE id = ?").run(host.id);
	db.close();
	if (Number(res.changes) !== 1) { console.error(`delete removed ${res.changes} rows, expected 1`); process.exit(1); }
	console.log(`Deleted host ${host.email} (host ${host.id}); ${chats} chats left unowned`);
}
'
