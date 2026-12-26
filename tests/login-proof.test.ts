import assert from "node:assert/strict";
import { statSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { isPublicPath } from "../src/server/room-auth.ts";

describe("login proof panel assets", () => {
	it("serves /proof/* publicly (clips + posters)", () => {
		for (const f of ["openmastery-live-host.mp4", "openmastery-live-phone.mp4", "openmastery-live-host-poster.webp", "openmastery-live-phone-poster.webp", "scratch-proof-both.png", "id-e2e-host-plan-phone.png", "id-e2e-sari-q1-question-phone.png", "id-e2e-sari-q1-reveal-phone.png"]) {
			assert.equal(isPublicPath(`/proof/${f}`), true, f);
			assert.ok(statSync(new URL(`../public/proof/${f}`, import.meta.url)).size > 10_000, f);
		}
		assert.equal(isPublicPath("/proof"), false);
	});

	it("keeps the proof panel out of screen readers and honors reduced motion", () => {
		const page = readFileSync(new URL("../app/login/page.tsx", import.meta.url), "utf8");
		// caption outside the aria-hidden wrappers; both media boxes aria-hidden
		const hidden = page.match(/aria-hidden="true"/g) ?? [];
		assert.equal(hidden.length, 2);
		assert.ok(page.indexOf("Dua klip live dari satu ruang") > page.indexOf('aria-hidden="true"'));
		assert.match(page, /motion-reduce:hidden/);
		assert.match(page, /motion-reduce:block/);
	});
});
