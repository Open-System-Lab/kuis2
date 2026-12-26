/** Per-host file jail roots: /data/users/<host_id>/.
 *  Each host's agent file tools are scoped here by the turn composition root
 *  (chat-handler); nothing else in /data (chats, rooms.db, auth.json) is
 *  reachable because the canonical resolver rejects every path outside it. */
import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import { runHostFileScope } from "../agent/tools/file-access.ts";

export function hostFilesRoot(hostId: string): string {
	if (!/^[A-Za-z0-9_-]{1,80}$/.test(hostId)) throw new Error("Invalid host id");
	const usersDir = path.join(/* turbopackIgnore: true */ PATHS.data, "users");
	fs.mkdirSync(usersDir, { recursive: true, mode: 0o711 });
	const root = path.join(/* turbopackIgnore: true */ usersDir, hostId);
	try {
		const stat = fs.lstatSync(/* turbopackIgnore: true */ root);
		if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Unsafe host folder");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		fs.mkdirSync(/* turbopackIgnore: true */ root, { recursive: true, mode: 0o700 });
	}
	return fs.realpathSync.native(/* turbopackIgnore: true */ root);
}

export function withHostFiles<T>(hostId: string, fn: () => T): T {
	return runHostFileScope({ hostId, root: hostFilesRoot(hostId) }, fn);
}
