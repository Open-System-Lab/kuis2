/** Google-only login: no password form, hidden password POSTs answer 410. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { POST as loginPOST } from "../app/api/auth/login/route.ts";
import { POST as signupPOST } from "../app/api/auth/signup/route.ts";

test("/login HTML source has no password or email fields, no 'atau' divider, no Masuk button", () => {
	const page = readFileSync(new URL("../app/login/page.tsx", import.meta.url), "utf8");
	for (const gone of ["type=\"password\"", "type=\"email\"", "Kata sandi\"", "Lupa sandi", "GoogleOrDivider", "/signup", ">Masuk<", "atau"]) {
		assert.ok(!page.includes(gone), gone);
	}
	assert.match(page, /Masuk dengan Google/);
	assert.match(page, /google_error/);
	assert.match(page, /Masuk dengan Google dibatalkan\./);
	assert.match(page, /Masuk dengan Google gagal\. Coba lagi\./);
});

test("POST /api/auth/login and /api/auth/signup are gone (410) and accept no passwords", async () => {
	for (const post of [loginPOST, signupPOST]) {
		const res = await post();
		assert.equal(res.status, 410);
		assert.equal(res.headers.get("cache-control"), "no-store");
		assert.ok(!(await res.text()).includes("wrong")); // body is the plain Gone envelope; never echoes credentials
	}
	const hashed = readFileSync(new URL("../src/server/room-auth.ts", import.meta.url), "utf8");
	assert.ok(!/argon2|verifyPassword|hashPassword|checkPassword|hostPassword/.test(hashed), "password branch gone from room-auth");
});
