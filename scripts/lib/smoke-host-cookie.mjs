/** Signed host-session cookie for smoke servers.
 *
 * Every host page and API route is gated by the `kuis2_host` cookie
 * (src/server/room-auth.ts). Smokes run against a throwaway LH_DATA_DIR, so
 * sign a legacy breakglass cookie with that dir's salt. Breakglass owns every
 * fixture chat with no `chats` row and counts as admin. */
import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export function breakglassCookieHeader(dataDir) {
	const saltFile = path.join(dataDir, ".kuis2-cookie-salt");
	let salt = "";
	try { salt = fs.readFileSync(saltFile, "utf8").trim(); } catch {}
	if (salt.length < 32) {
		salt = randomBytes(32).toString("hex");
		fs.writeFileSync(saltFile, salt, { mode: 0o600 });
	}
	const payload = `v3.${Buffer.from("breakglass", "utf8").toString("base64url")}.${Date.now() + 3_600_000}.0`;
	const sig = createHmac("sha256", `openmastery-host-session:${salt}`).update(payload).digest("base64url");
	return `kuis2_host=${payload}.${sig}`;
}

export function breakglassCookieValue(dataDir) {
	return breakglassCookieHeader(dataDir).slice("kuis2_host=".length);
}
