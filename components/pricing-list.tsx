import { CheckoutButton } from "@/components/price-table";
import { PLANS, PRICE_TABLE_COPY } from "@/src/core";

/** Server-rendered prepaid credit-pack list (src/core/plans.ts is the one
 * source: Gratis / Paket 100 / Paket 300 / Paket 700, no Sekolah tier).
 * The list always renders; only the checkout CTA is gated on DOKU config
 * (checkoutReady prop, computed by the server page; disabled + "Checkout
 * belum aktif"). Logged-out visitors go to /login. */
export function PricingList({ authed = false, checkoutReady = false }: { authed?: boolean; checkoutReady?: boolean }) {
	const copy = PRICE_TABLE_COPY;
	return (
		<div className="rounded-xl border border-border bg-card p-6 shadow-lg">
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h3 className="font-title text-xl tracking-tight">{copy.title}</h3>
				<p className="text-xs text-muted-foreground">{copy.note}</p>
			</div>
			<table className="mt-4 w-full text-sm">
				<thead>
					<tr className="text-xs text-muted-foreground">
						<th className="text-left font-normal" />
						<th className="text-right font-normal">Harga</th>
						<th className="pl-3 text-right font-normal">Kredit AI</th>
					</tr>
				</thead>
				<tbody>
					{PLANS.map((plan) => (
						<tr key={plan.id} className="border-t border-border">
							<td className="py-2 text-sm font-medium text-foreground">{plan.name}</td>
							<td className="py-2 text-right text-sm tabular-nums text-muted-foreground">{plan.priceLabel}</td>
							<td className="py-2 pl-3 text-right text-xs text-muted-foreground">{plan.turns === null ? plan.tagline : `${plan.turns} kredit`}</td>
						</tr>
					))}
				</tbody>
			</table>
			<div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
				{authed ? (
					PLANS.filter((plan) => plan.selfServe).map((plan) => (
						<div key={plan.id} className="flex items-center gap-2 text-xs text-muted-foreground">
							<span>{plan.name} · {plan.priceLabel}</span>
							{checkoutReady ? (
								<CheckoutButton plan={plan} label={copy.cta} />
							) : (
								<button type="button" disabled className="min-h-9 cursor-not-allowed rounded-md border border-border px-3 text-sm text-muted-foreground opacity-70">
									Checkout belum aktif
								</button>
							)}
						</div>
					))
				) : (
					<a
						href="/login?next=%2Fharga"
						className="inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
					>
						Masuk dengan Google untuk membeli paket kredit
					</a>
				)}
			</div>
			<p className="mt-3 text-xs text-muted-foreground">{copy.perTurn}</p>
			<p className="mt-2 text-xs text-muted-foreground">{copy.footnote}</p>
		</div>
	);
}
