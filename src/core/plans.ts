/**
 * ONE source of truth for paid plans: prices, entitlement limits, the Guru
 * monthly fair-use room cap, and the price-table copy (/login, /signup,
 * in-room upgrade wall, /api/limits, /api/billing). Never hardcode 29.000 or
 * 49.000 anywhere else.
 *
 * Open inputs (t_94723753): PKP y/n decides whether Guru fair use is 120 rooms
 * (non-PKP, default here) or 100 rooms / 55k (PKP) — change GURU_ROOM_CAP and
 * the guru price below; marketing copy (t_5b019b59) edits the `tagline`s.
 */
import { TURN_LIMITS } from "./turn-limits.ts";

export type PlanId = "free" | "mandiri" | "guru" | "sekolah";
export type PaidPlanId = "mandiri" | "guru";

/** Guru fair-use rooms per calendar month (WIB) — the published allowance. */
export const GURU_FAIR_USE = 100;
/** Hard technical cap enforced in code (headroom above fair use). */
export const GURU_ROOM_CAP = 120;

/** One paid period = 30 days from payment (or from the end of the current period). */
export const PLAN_MONTH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface PlanLimits {
	weekly: number | null;
	perSession: number | null;
	monthlyRooms: number | null;
}

export interface PlanDef {
	id: PlanId;
	name: string;
	/** IDR per month; `null` = quote-only (no self-serve checkout). */
	priceIdr: number | null;
	priceLabel: string;
	tagline: string;
	limits: PlanLimits;
	/** True when the plan can be bought with QRIS checkout right now. */
	selfServe: boolean;
}

export const UNLIMITED: PlanLimits = { weekly: null, perSession: null, monthlyRooms: null };

export const PLANS: readonly PlanDef[] = [
	{
		id: "free",
		name: "Gratis",
		priceIdr: 0,
		priceLabel: "Rp0",
		tagline: `Belajar mandiri dan ruang kelas live dengan ${TURN_LIMITS.weekly} giliran AI tiap minggu.`,
		limits: { weekly: TURN_LIMITS.weekly, perSession: TURN_LIMITS.perSession, monthlyRooms: null },
		selfServe: false,
	},
	{
		id: "mandiri",
		name: "Mandiri",
		priceIdr: 29_000,
		priceLabel: "Rp29.000/bln",
		tagline: "Latihan mandiri dengan giliran AI sesuai paket.",
		limits: { weekly: null, perSession: null, monthlyRooms: null },
		selfServe: true,
	},
	{
		id: "guru",
		name: "Guru",
		priceIdr: 49_000,
		priceLabel: "Rp49.000/bln",
		tagline: "Ruang kelas live; pemakaian wajar berlaku.",
		limits: { weekly: null, perSession: null, monthlyRooms: GURU_ROOM_CAP },
		selfServe: true,
	},
	{
		id: "sekolah",
		name: "Sekolah",
		priceIdr: null,
		priceLabel: "Hubungi kami",
		tagline: "Penawaran khusus untuk sekolah dan lembaga.",
		limits: UNLIMITED,
		selfServe: false,
	},
];

/** Marketing copy (t_6c7027d6), non-PKP variant. No numeric room cap until
 * PKP/cap is decided (t_e1a5ad8e); Sekolah sentence is appended only when the
 * SHOW_SEKOLAH flag is on. */
export const PRICE_TABLE_COPY = {
	title: "Paket",
	note: "Paket aktif 30 hari sejak pembayaran.",
	sekolahNote: "Paket Sekolah lewat penawaran: me@fitrafep.com.",
	fairUse: "Fair use ruang kelas live (paket Guru) dihitung per ruang yang dibuat, per bulan kalender WIB.",
} as const;

/** Sekolah row is hidden until its gate passes; opt in with SHOW_SEKOLAH=1. */
export function sekolahEnabled(): boolean {
	return process.env.SHOW_SEKOLAH === "1" || process.env.SHOW_SEKOLAH === "true";
}

/** Plans visible to the public/price UI (Sekolah filtered unless flagged). */
export function publicPlans(showSekolah = sekolahEnabled()): readonly PlanDef[] {
	return showSekolah ? PLANS : PLANS.filter((p) => p.id !== "sekolah");
}

/** Price-table copy with the Sekolah sentence only when flagged on. */
export function publicPriceCopy(showSekolah = sekolahEnabled()) {
	const { sekolahNote, ...base } = PRICE_TABLE_COPY;
	return showSekolah ? { ...base, note: `${base.note} ${sekolahNote}` } : base;
}

export function planById(id: string | null | undefined): PlanDef | undefined {
	return PLANS.find((p) => p.id === id);
}

export function paidPlan(id: string | null | undefined): PlanDef & { id: PaidPlanId; priceIdr: number } | null {
	const p = planById(id);
	if (!p || !p.selfServe || p.priceIdr === null || p.id === "free") return null;
	return p as PlanDef & { id: PaidPlanId; priceIdr: number };
}

/** A paid plan whose period has lapsed is effectively free again. */
export function effectivePlan(plan: unknown, planUntil: unknown, now: number): PlanId {
	const p = planById(typeof plan === "string" ? plan : null);
	if (!p || p.id === "free") return "free";
	const until = Number(planUntil ?? 0);
	return Number.isFinite(until) && until > now ? p.id : "free";
}

export function limitsForPlan(id: PlanId): PlanLimits {
	return planById(id)?.limits ?? UNLIMITED;
}

/** Extend from the current period end when it is still running on the same plan. */
export function nextPlanUntil(currentPlan: string | null | undefined, currentUntil: number | null | undefined, paidPlanId: PlanId, now: number): number {
	const base = currentPlan === paidPlanId && Number(currentUntil ?? 0) > now ? Number(currentUntil) : now;
	return base + PLAN_MONTH_DAYS * DAY_MS;
}

const WIB_OFFSET_MS = TURN_LIMITS.tzOffsetMinutes * 60_000;

/** UTC epoch ms of the 1st 00:00 WIB of the calendar month containing `now`. */
export function monthStartMs(now: number): number {
	const shifted = new Date(now + WIB_OFFSET_MS);
	return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - WIB_OFFSET_MS;
}
