import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kuis2-hostjail-"));
process.env.LH_DATA_DIR = tmp;

const { runHostFileScope } = await import("../src/agent/tools/file-access.ts");
const { resolveSourcePath, sourceSearchRoots } = await import("../src/agent/tools/fs-shared.ts");
const { resolvePolicy } = await import("../src/agent/tools/file-access.ts");

function makeHosts() {
	const users = path.join(tmp, "users");
	const a = path.join(users, "host_a");
	const b = path.join(users, "host_b");
	fs.mkdirSync(a, { recursive: true });
	fs.mkdirSync(b, { recursive: true });
	fs.writeFileSync(path.join(a, "notes.md"), "alpha notes");
	fs.writeFileSync(path.join(b, "secret.md"), "beta secret");
	fs.writeFileSync(path.join(tmp, "auth.json"), '{"OPENAI_API_KEY":"sk-test"}');
	// Symlink escape planted inside host A's folder.
	if (!fs.existsSync(path.join(a, "escape"))) fs.symlinkSync("/etc/passwd", path.join(a, "escape"));
	return { a, b };
}

test("host file scope jails every fs tool path to the host's own folder", () => {
	const { a, b } = makeHosts();
	runHostFileScope({ hostId: "host_a", root: fs.realpathSync(a) }, () => {
		const policy = resolvePolicy();
		assert.equal(policy.restricted, true);
		assert.deepEqual(policy.folders, [fs.realpathSync(a)]);
		// default + relative paths anchor in the host folder
		assert.equal(resolveSourcePath(), fs.realpathSync(a));
		assert.equal(resolveSourcePath("notes.md"), path.join(fs.realpathSync(a), "notes.md"));
		assert.deepEqual(sourceSearchRoots(undefined, policy).roots, [fs.realpathSync(a)]);
		// escapes: absolute, relative traversal, other host, wildcard, symlink
		for (const bad of [
			"/etc/passwd",
			`${fs.realpathSync(a)}/../../auth.json`,
			path.join(b, "secret.md"),
			path.join(tmp, "auth.json"),
			"/data/*/*",
			"escape",
			"./escape",
			`${fs.realpathSync(a)}/escape`,
		]) {
			assert.throws(() => resolveSourcePath(bad, policy), /Access denied/, `must deny ${bad}`);
		}
	});
});

test("host B scope cannot read host A's files or the app auth store", () => {
	const { a, b } = makeHosts();
	runHostFileScope({ hostId: "host_b", root: fs.realpathSync(b) }, () => {
		const policy = resolvePolicy();
		assert.equal(resolveSourcePath("secret.md"), path.join(fs.realpathSync(b), "secret.md"));
		for (const bad of [path.join(a, "notes.md"), path.join(tmp, "auth.json"), "/etc/passwd", "../host_a/notes.md"]) {
			assert.throws(() => resolveSourcePath(bad, policy), /Access denied/, `must deny ${bad}`);
		}
	});
});

test("outside a host scope the legacy behavior is unchanged", () => {
	// no scope: global policy (unrestricted in tests) resolves normally
	assert.equal(resolveSourcePath(tmp), fs.realpathSync(tmp));
});
