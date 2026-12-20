/** SSR pins — the turn/credit pill renders ONLY for the explicit host role,
 *  carries the numbers + aria-label, and never on guest/projector. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TurnCounterPill } from "../components/chat.tsx";
import { buildTurnUsage } from "../src/core/turn-limits.ts";

const usage = buildTurnUsage(23, 7, 0);

describe("TurnCounterPill", () => {
	it("host: prints the numbers, tone normal, aria-label carries the sentence", () => {
		const html = renderToStaticMarkup(<TurnCounterPill role="host" usage={usage} />);
		assert.match(html, /data-testid="turn-pill"/);
		assert.match(html, /data-tone="normal"/);
		assert.match(html, /Sesi 7\/20 · Pekan 23\/60/);
		assert.match(html, /aria-label="7 dari 20 giliran AI di sesi ini · 23 dari 60 giliran AI pekan ini · reset Senin 00:00 WIB"/);
	});
	it("host amber and red tones from the same usage object", () => {
		assert.match(renderToStaticMarkup(<TurnCounterPill role="host" usage={buildTurnUsage(48, 7, 0)} />), /data-tone="amber"/);
		assert.match(renderToStaticMarkup(<TurnCounterPill role="host" usage={buildTurnUsage(60, 7, 0)} />), /data-tone="red"[^>]*aria-label|aria-label[^>]*data-tone="red"/);
		assert.match(renderToStaticMarkup(<TurnCounterPill role="host" usage={buildTurnUsage(60, 7, 0)} />), /Pekan 60\/60/);
	});
	it("host with credit: balance only, no free caps", () => {
		const html = renderToStaticMarkup(<TurnCounterPill role="host" usage={buildTurnUsage(60, 20, 0)} credit={97} />);
		assert.match(html, /Kredit 97 giliran/);
		assert.doesNotMatch(html, /Sesi |Pekan |data-tone="red"|data-tone="amber"/);
	});
	it("guest and projector never render it", () => {
		for (const role of ["guest", "projector", undefined] as const) {
			assert.equal(renderToStaticMarkup(<TurnCounterPill role={role} usage={usage} />), "");
		}
	});
});
