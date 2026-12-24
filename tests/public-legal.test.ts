import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { isPublicPath } from "../src/server/room-auth.ts";
import { GET as sourceGET } from "../app/source/route.ts";

describe("public legal pages (AGPL source offer)", () => {
	it("lets guests reach /source, /privasi and /ketentuan only", () => {
		for (const p of ["/source", "/privasi", "/ketentuan"]) assert.equal(isPublicPath(p), true, p);
		assert.equal(isPublicPath("/settings"), false);
	});

	it("login renders the AGPL footer; /signup is a 302 to /login", async () => {
		const footer = readFileSync(new URL("../components/legal-footer.tsx", import.meta.url), "utf8");
		for (const s of ["/source", "AGPL-3.0", "/privasi", "Privasi", "/ketentuan", "Ketentuan", "mailto:me@fitrafep.com"]) {
			assert.ok(footer.includes(s), s);
		}
		assert.match(readFileSync(new URL("../app/login/page.tsx", import.meta.url), "utf8"), /<LegalFooter \/>/);
		assert.equal(existsSync(new URL("../app/signup/page.tsx", import.meta.url)), false);
		const { GET } = await import("../app/signup/route.ts");
		process.env.KUIS2_PUBLIC_URL = "https://kuis2.fitrafep.com";
		try {
			const res = GET(new Request("https://kuis2.fitrafep.com/signup?next=%2Fchat%2Fabc"));
			assert.equal(res.status, 302);
			assert.equal(res.headers.get("location"), "https://kuis2.fitrafep.com/login?next=%2Fchat%2Fabc");
			assert.equal(GET(new Request("https://kuis2.fitrafep.com/signup?next=//evil.example")).headers.get("location"), "https://kuis2.fitrafep.com/login");
		} finally {
			delete process.env.KUIS2_PUBLIC_URL;
		}
	});

	it("/source serves the gzip tarball, or 503 when not built", async () => {
		const dir = mkdtempSync(path.join(os.tmpdir(), "om-source-"));
		const file = path.join(dir, "source.tar.gz");
		writeFileSync(file, Buffer.from([0x1f, 0x8b, 0x08, 0x00]));
		process.env.KUIS2_SOURCE_TARBALL = file;
		try {
			const ok = await sourceGET();
			assert.equal(ok.status, 200);
			assert.equal(ok.headers.get("content-type"), "application/gzip");
			assert.equal((await ok.arrayBuffer()).byteLength, 4);
			process.env.KUIS2_SOURCE_TARBALL = path.join(dir, "missing.tar.gz");
			assert.equal((await sourceGET()).status, 503);
		} finally {
			delete process.env.KUIS2_SOURCE_TARBALL;
		}
	});
});
