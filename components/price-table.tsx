"use client";

import { useEffect, useState } from "react";
import { PLANS, PRICE_TABLE_COPY, type PlanDef } from "@/src/core";

interface PricePayload {
	checkoutReady?: boolean;
	plans?: PlanDef[];
	priceCopy?: { title: string; note: string; perTurn: string; footnote: string; cta: string };
}

/** POST /api/billing/checkout { pack } → redirect to the DOKU QRIS checkout page. */
export async function beginCheckout(pack: string): Promise<void> {
	const res = await fetch("/api/billing/checkout", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ pack }),
	});
	if (res.status === 401) {
		window.location.href = "/login";
		return;
	}
	const body = (await res.json().catch(() => ({}))) as { url?: unknown; error?: unknown };
	if (!res.ok || typeof body.url !== "string") throw new Error(typeof body.error === "string" ? body.error : "Checkout gagal");
	window.location.href = body.url;
}

export function CheckoutButton({ plan, label = "Isi kredit", className }: { plan: PlanDef; label?: string; className?: string }) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	if (!plan.selfServe) return null;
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
				{busy ? "Membuka halaman pembayaran…" : label}
			</button>
			{error && <span className="text-xs text-error" role="alert">{error}</span>}
		</span>
	);
}

/** Prepaid credit-pack table (t_f27847c4/paket-copy-v2-nosekolah.md §1), copy
 * from src/core/plans.ts. The pack list always renders (marketing: the price
 * list must never disappear); only the checkout buttons are gated on
 * checkoutReady from /api/limits — disabled + "Checkout belum aktif" until
 * DOKU checkout is configured. */
export function PriceTable() {
	const [data, setData] = useState<PricePayload | null>(null);
	useEffect(() => {
		fetch("/api/limits", { cache: "no-store" })
			.then((res) => (res.ok ? res.json() : null))
			.then((payload: PricePayload | null) => setData(payload))
			.catch(() => {});
	}, []);
	const plans = data?.plans ?? PLANS;
	const copy = data?.priceCopy ?? PRICE_TABLE_COPY;
	const checkoutReady = data?.checkoutReady === true;
	return (
		<section id="harga" className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-lg" aria-label={copy.title}>
			<h2 className="font-title text-lg tracking-tight">{copy.title}</h2>
			<p className="mt-1 text-xs text-muted-foreground">{copy.note}</p>
			<table className="mt-3 w-full text-sm">
				<thead>
					<tr className="text-xs text-muted-foreground">
						<th className="text-left font-normal" />
						<th className="text-right font-normal">Harga</th>
						<th className="pl-3 text-right font-normal">Kredit AI</th>
					</tr>
				</thead>
				<tbody>
					{plans.map((plan) => (
						<tr key={plan.id} className="border-t border-border">
							<td className="py-2 text-sm font-medium text-foreground">{plan.name}</td>
							<td className="py-2 text-right text-sm tabular-nums text-muted-foreground">{plan.priceLabel}</td>
							<td className="py-2 pl-3 text-right text-xs text-muted-foreground">{plan.turns === null ? plan.tagline : `${plan.turns} kredit`}</td>
						</tr>
					))}
				</tbody>
			</table>
			<div className="mt-3 flex flex-col gap-2">
				{plans
					.filter((plan) => plan.selfServe)
					.map((plan) => (
						<div key={plan.id} className="flex items-center justify-between gap-2">
							<span className="text-xs text-muted-foreground">{plan.name} · {plan.priceLabel}</span>
							{checkoutReady ? (
								<CheckoutButton plan={plan} label={copy.cta} className="min-h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50" />
							) : (
								<button type="button" disabled className="min-h-9 cursor-not-allowed rounded-md border border-border px-3 text-sm text-muted-foreground opacity-70">
									Checkout belum aktif
								</button>
							)}
						</div>
					))}
			</div>
			<p className="mt-3 text-xs text-muted-foreground">{copy.perTurn}</p>
			<p className="mt-2 text-xs text-muted-foreground">{copy.footnote}</p>
		</section>
	);
}
