import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { isPublicPath } from "../src/server/room-auth.ts";
import { PLANS, PRICE_TABLE_COPY } from "../src/core/plans.ts";

describe("public landing + pricing list", () => {
	it("serves /, /harga and /pricing without a host cookie; the app stays gated", () => {
		for (const p of ["/", "/harga", "/pricing"]) assert.equal(isPublicPath(p), true, p);
		for (const p of ["/chat/new", "/settings", "/api/chats"]) assert.equal(isPublicPath(p), false, p);
	});

	it("landing has numbered sections, a flow diagram, #harga, stills that exist, CTA and AGPL footer", () => {
		const landing = readFileSync(new URL("../components/landing.tsx", import.meta.url), "utf8");
		for (const marker of ["I.", "II.", "III.", "IV.", "V.", "VI.", "Penyelidik", "Rencana", "Diajarkan", "Latihan", "Peta pemahaman", "Materi", "Unggah materi", "dihapus otomatis 24 jam setelah diunggah", 'id="harga"', "PricingList", "Cara kerja", "Masuk dengan Google"]) {
			assert.ok(landing.includes(marker), marker);
		}
		assert.match(landing, /<LegalFooter \/>/);
		const assets = [...landing.matchAll(/\/proof\/[A-Za-z0-9._-]+/g)].map((m) => m[0]);
		assert.ok(assets.length >= 4);
		for (const a of new Set(assets)) assert.equal(isPublicPath(a), true, a);
	});

	it("pricing list renders every plan from plans.ts (no invented prices)", () => {
		const list = readFileSync(new URL("../components/pricing-list.tsx", import.meta.url), "utf8");
		assert.match(list, /PLANS\.map/);
		assert.match(list, /PRICE_TABLE_COPY/);
		assert.deepEqual(
			PLANS.map((p) => [p.id, p.name, p.priceLabel, p.turns]),
			[["free", "Gratis", "Rp 0", null], ["paket1", "Paket 100", "Rp 19.000", 100], ["paket2", "Paket 300", "Rp 49.000", 300], ["paket3", "Paket 700", "Rp 99.000", 700]],
		);
		assert.match(PRICE_TABLE_COPY.footnote, /Dictation[^.]*1 menit = 2 kredit/);
		// Sekolah stays gone; no subscription wording.
		assert.doesNotMatch(JSON.stringify(PLANS) + JSON.stringify(PRICE_TABLE_COPY), /sekolah|dikte|per bulan|\/bln/i);
	});

	it("price table always renders the pack list; only the checkout CTA is gated", () => {
		const table = readFileSync(new URL("../components/price-table.tsx", import.meta.url), "utf8");
		assert.doesNotMatch(table, /if \(!data\?\.checkoutReady.*\) return null/);
		assert.match(table, /Checkout belum aktif/);
	});

	it("privasi page names uploads, R2 and their 24h deletion", () => {
		const privasi = readFileSync(new URL("../app/privasi/page.tsx", import.meta.url), "utf8");
		for (const m of ["Berkas yang diunggah presenter", "Berkas yang diunggah: dihapus otomatis 24 jam setelah diunggah", "Cloudflare R2 (bucket privat)", "hanya dapat dibaca akun yang mengunggahnya"]) assert.ok(privasi.includes(m), m);
		assert.doesNotMatch(privasi, /Data ruang tidak dibagikan ke layanan penyimpanan pihak ketiga/);
	});

	it("page.tsx renders landing logged-out and Home only with a host cookie", () => {
		const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
		assert.match(page, /if \(!hostId\) return <Landing /);
		assert.match(page, /<Home /);
	});
});
