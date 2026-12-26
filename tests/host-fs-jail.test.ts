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

test("every file tool refuses escapes and other hosts' paths (read/ls/find/grep)", async () => {
	const { a, b } = makeHosts();
	const { readTool } = await import("../src/agent/tools/read.ts");
	const { lsTool } = await import("../src/agent/tools/ls.ts");
	const { findTool } = await import("../src/agent/tools/find.ts");
	const { grepTool } = await import("../src/agent/tools/grep.ts");
	// Harness surface: the product exposes read-only file tools only — no write,
	// patch or shell tool exists in either agent registry (asserted below).
	const { createProberTools, createTeacherTools } = await import("../src/agent/tools.ts");
	const run = async (tool: import("@earendil-works/pi-agent-core").AgentTool<any, any>, params: unknown) => {
		try {
			const result = await tool.execute!("c", params, new AbortController().signal) as unknown as { isError?: boolean; content?: { type?: string; text?: string }[] };
			return { isError: result.isError === true, text: (result.content ?? []).map((c) => (c.type === "text" ? c.text ?? "" : "")).join("\n") };
		} catch (error) {
			return { isError: true, text: error instanceof Error ? error.message : String(error) };
		}
	};
	const rootA = fs.realpathSync(a);
	await runHostFileScope({ hostId: "host_a", root: rootA }, async () => {
		// positive: host A can read/ls/find/grep its own folder
		assert.equal((await run(readTool, { path: "notes.md" })).text, "alpha notes");
		assert.match((await run(lsTool, { path: "." })).text, /notes\.md/);
		assert.match((await run(findTool, { pattern: "*.md" })).text, /notes\.md/);
		assert.match((await run(grepTool, { pattern: "alpha", path: "." })).text, /alpha notes/);
		// denies: /etc/passwd, app auth store, other host folder, traversal, symlink, encoded traversal, wildcard
		const badPaths = [
			"/etc/passwd",
			"/data/auth.json",
			path.join(b, "secret.md"),
			"../host_b/secret.md",
			"../../auth.json",
			"escape",
			"notes.md/../../host_b/secret.md",
			"%2e%2e/host_b/secret.md",
			"/data/*/*",
			"*",
		];
		for (const bad of badPaths) {
			const read = await run(readTool, { path: bad });
			assert.equal(read.isError, true, `read must deny ${bad}`);
			const ls = await run(lsTool, { path: bad });
			assert.equal(ls.isError, true, `ls must deny ${bad}`);
			// Lexical escapes that resolve inside the host root report the
			// canonical containment denial; literal %2e/glob characters never
			// resolve to another host (ENOENT inside host A).
			if (!bad.includes("%") && bad !== "*") assert.match(read.text, /Access denied/, `read deny reason for ${bad}`);
		}
		// find/grep are walks: an explicit outside path is denied; a walk from
		// the default root stays inside host A and never returns host B's file.
		assert.equal((await run(findTool, { path: b, pattern: "*" })).isError, true);
		assert.equal((await run(grepTool, { path: "/etc", pattern: "root" })).isError, true);
		const findAll = await run(findTool, { pattern: "*" });
		assert.equal(findAll.text.includes("secret.md"), false);
		const grepAll = await run(grepTool, { pattern: "." });
		assert.equal(grepAll.text.includes("beta secret"), false);
	});
	// Registry check: only read-only fs tools are registered; no write/patch/shell tool.
	const ctx = { chatId: "chat_test", chatStore: {} as never, jobStore: {} as never, spawn: () => {}, searchAvailable: () => false } as never;
	const prober = createProberTools(ctx, {});
	const teacher = createTeacherTools(ctx, {});
	const names = [...Object.keys(prober), ...Object.keys(teacher)];
	for (const forbidden of ["write", "write_file", "patch", "edit", "shell", "bash", "exec", "terminal"]) {
		assert.equal(names.includes(forbidden), false, `no ${forbidden} tool in registry`);
	}
	for (const allowed of ["read", "ls", "find", "grep"]) assert.equal(names.includes(allowed), true, `${allowed} registered`);
});
