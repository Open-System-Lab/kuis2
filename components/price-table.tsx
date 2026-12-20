"use client";

import { useEffect, useState } from "react";
import { PLANS, PRICE_TABLE_COPY, type PlanDef } from "@/src/core/plans";

/** POST /api/billing/checkout → redirect to the DOKU QRIS checkout page. */
export async function beginCheckout(plan: string): Promise<void> {
	const res = await fetch("/api/billing/checkout", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ plan }),
	});
	if (res.status === 401) {
		window.location.href = "/login";
		return;
	}
	const body = (await res.json().catch(() => ({}))) as { url?: unknown; error?: unknown };
	if (!res.ok || typeof body.url !== "string") throw new Error(typeof body.error === "string" ? body.error : "Checkout gagal");
	window.location.href = body.url;
}

export function CheckoutButton({ plan, className }: { plan: PlanDef; className?: string }) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	if (!plan.selfServe) {
		return plan.id === "sekolah" ? (
			<a href="mailto:me@fitrafep.com?subject=Paket%20Sekolah%20OpenMastery" className={className ?? "text-sm text-foreground underline underline-offset-2"}>
				Hubungi kami
			</a>
		) : null;
	}
	return (
		<span className="inline-flex flex-col items-start gap-1">
			<button
				type="button"
				disabled={busy}
				onClick={() => {
					setBusy(true);
					setError("");
					void beginCheckout(plan.id).catch((err: unknown) => {
						setError(err instanceof Error ? err.message : "Checkout gagal");
					}).finally(() => setBusy(false));
				}}
				className={className ?? "min-h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50"}
			>
				{busy ? "Membuka QRIS…" : `Bayar QRIS · ${plan.priceLabel}`}
			</button>
			{error && <span className="text-xs text-red-400" role="alert">{error}</span>}
		</span>
	);
}

/** Price table rendered on /login + /signup, copy from src/core/plans.ts.
 * Hidden until DOKU checkout is configured (checkoutReady from /api/limits) so
 * no dead "Bayar QRIS" button or pre-gate price ever shows. */
export function PriceTable() {
	const [ready, setReady] = useState(false);
	useEffect(() => {
		fetch("/api/limits", { cache: "no-store" })
			.then((res) => (res.ok ? res.json() : null))
			.then((data: { checkoutReady?: boolean } | null) => setReady(data?.checkoutReady === true))
			.catch(() => {});
	}, []);
	if (!ready) return null;
	return (
		<section className="mt-6 w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-lg" aria-label={PRICE_TABLE_COPY.title}>
			<h2 className="font-title text-lg tracking-tight">{PRICE_TABLE_COPY.title}</h2>
			<ul className="mt-3 flex flex-col gap-3">
				{PLANS.map((plan) => (
					<li key={plan.id} className="flex flex-col gap-1 border-t border-border pt-3 first:border-t-0 first:pt-0">
						<div className="flex items-baseline justify-between gap-2">
							<span className="text-sm font-medium text-foreground">{plan.name}</span>
							<span className="text-sm text-muted-foreground">{plan.priceLabel}</span>
						</div>
						<p className="text-xs text-muted-foreground">{plan.tagline}</p>
						{plan.selfServe && <CheckoutButton plan={plan} className="mt-1 min-h-9 self-start rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50" />}
						{plan.id === "sekolah" && <CheckoutButton plan={plan} className="mt-1 self-start text-sm text-foreground underline underline-offset-2" />}
					</li>
				))}
			</ul>
			<p className="mt-3 text-xs text-muted-foreground">{PRICE_TABLE_COPY.fairUse}</p>
			<p className="mt-2 text-xs text-muted-foreground">{PRICE_TABLE_COPY.note}</p>
		</section>
	);
}
