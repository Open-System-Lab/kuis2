/**
 * ONE source of truth for paid credit packs (owner decision 2026-12-20):
 * prepaid, one-time QRIS, no subscriptions, credits never expire. The free
 * tier stays 60 turns/week + 20/session (src/core/turn-limits.ts); credits
 * are spent only once a free cap is reached and bypass both caps.
 *
 * Copy: t_f27847c4/paket-copy-v2-nosekolah.md (canonical, no Sekolah tier).
 */
import { TURN_LIMITS } from "./turn-limits.ts";

export type PlanId = "free" | "paket1" | "paket2" | "paket3";
export type PackId = Exclude<PlanId, "free">;

export interface PlanLimits {
	weekly: number | null;
	perSession: number | null;
	monthlyRooms: number | null;
}

export interface PlanDef {
	id: PlanId;
	name: string;
	/** IDR, one-time. `null` = not for sale. */
	priceIdr: number | null;
	priceLabel: string;
	/** Prepaid turns granted by one purchase; `null` for the free tier. */
	turns: number | null;
	tagline: string;
	/** True when the pack can be bought with QRIS checkout right now. */
	selfServe: boolean;
}

export const UNLIMITED: PlanLimits = { weekly: null, perSession: null, monthlyRooms: null };
export const FREE_LIMITS: PlanLimits = {
	weekly: TURN_LIMITS.weekly,
	perSession: TURN_LIMITS.perSession,
	monthlyRooms: null,
};

export const PLANS: readonly PlanDef[] = [
	{
		id: "free",
		name: "Gratis",
		priceIdr: 0,
		priceLabel: "Rp 0",
		turns: null,
		tagline: `${TURN_LIMITS.weekly} kredit/minggu · maks ${TURN_LIMITS.perSession} per sesi`,
		selfServe: false,
	},
	{ id: "paket1", name: "Paket 100", priceIdr: 19_000, priceLabel: "Rp 19.000", turns: 100, tagline: "100 kredit", selfServe: true },
	{ id: "paket2", name: "Paket 300", priceIdr: 49_000, priceLabel: "Rp 49.000", turns: 300, tagline: "300 kredit", selfServe: true },
	{ id: "paket3", name: "Paket 700", priceIdr: 99_000, priceLabel: "Rp 99.000", turns: 700, tagline: "700 kredit", selfServe: true },
];

/** Marketing copy — t_f27847c4/paket-copy-v2-nosekolah.md §1. */
export const PRICE_TABLE_COPY = {
	title: "Paket",
	note: "Sekali bayar. Kredit tidak hangus.",
	perTurn: "Makin besar paketnya, makin murah per kredit: Rp 190 → Rp 163 → Rp 141.",
	footnote:
		"1 kredit = 1 balasan AI, termasuk balasan otomatis. Dictation tidak termasuk kuota gratis: 1 menit = 2 kredit. Bayar sekali lewat QRIS, tidak diperpanjang otomatis. Kuota gratis mingguan (teks) dipakai lebih dulu; kredit dipakai saat kuota gratis habis atau untuk Dictation.",
	cta: "Isi kredit",
} as const;

export function publicPlans(): readonly PlanDef[] {
	return PLANS;
}

export function publicPriceCopy() {
	return PRICE_TABLE_COPY;
}

export function planById(id: string | null | undefined): PlanDef | undefined {
	return PLANS.find((p) => p.id === id);
}

/** A sellable prepaid pack (price + turns both present). */
export function packDef(id: string | null | undefined): PlanDef & { id: PackId; priceIdr: number; turns: number } | null {
	const p = planById(id);
	if (!p || !p.selfServe || p.id === "free" || p.priceIdr === null || p.turns === null) return null;
	return p as PlanDef & { id: PackId; priceIdr: number; turns: number };
}

export function limitsForPlan(_id: PlanId): PlanLimits {
	return FREE_LIMITS;
}

const WIB_OFFSET_MS = TURN_LIMITS.tzOffsetMinutes * 60_000;

/** UTC epoch ms of the 1st 00:00 WIB of the calendar month containing `now`. */
export function monthStartMs(now: number): number {
	const shifted = new Date(now + WIB_OFFSET_MS);
	return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - WIB_OFFSET_MS;
}
