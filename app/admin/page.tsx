import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { hostIdFromCookieHeader, isAdminHost, adminMetrics } from "@/src/server";
import { SignOutButton } from "@/components/sign-out-button";

export const dynamic = "force-dynamic";

/** /admin v1 — first-party growth / engagement / money / cost dashboard.
 *  Server-rendered, read-only (no forms, no fetches), admin hosts only;
 *  non-admin hosts get a 404, guests are stopped at the proxy (403). */
export default async function AdminPage() {
	const jar = await cookies();
	const cookieHeader = jar.getAll().map((c) => `${c.name}=${c.value}`).join("; ");
	const hostId = hostIdFromCookieHeader(cookieHeader || null);
	if (!hostId || !isAdminHost(hostId)) notFound();
	const m = adminMetrics();
	const dash = "—";
	const int = (n: number) => n.toLocaleString("en-US");
	const avg = (n: number | null, digits = 1) => (n === null ? dash : n.toFixed(digits));
	const usd = (n: number | null) => (n === null ? dash : `$${n.toFixed(n < 1 ? 4 : 2)}`);
	const idr = (n: number | null) => (n === null ? dash : `Rp${int(n)}`);
	const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : dash);

	const card = "rounded-xl border border-border bg-card p-4";
	const label = "text-xs uppercase tracking-wider text-muted-foreground";
	const value = "mt-1 font-title text-2xl tabular-nums";
	const row = "flex items-baseline justify-between gap-3 border-b border-border/50 py-1.5 text-sm last:border-0";
	const k = "text-muted-foreground";

	return (
		<main data-testid="admin-page" className="h-dvh min-w-0 flex-1 overflow-y-auto">
			<div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
			<div className="flex items-start justify-between gap-3">
			<h1 className="font-title text-2xl tracking-tight">Admin</h1>
			<SignOutButton />
			</div>
			<p className="mt-1 text-xs text-muted-foreground">
				First-party metrics from rooms.db · {new Date(m.now).toISOString().slice(0, 16).replace("T", " ")} UTC · read-only
			</p>

			<section data-testid="admin-growth" className="mt-6">
				<h2 className="text-sm uppercase tracking-widest text-muted-foreground">Growth</h2>
				<div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
					<div className={card}><div className={label}>Signups 7d</div><div className={value} data-testid="signups7">{int(m.growth.signups7)}</div></div>
					<div className={card}><div className={label}>Signups 30d</div><div className={value}>{int(m.growth.signups30)}</div></div>
					<div className={card}><div className={label}>Total hosts</div><div className={value} data-testid="total-hosts">{int(m.growth.totalHosts)}</div></div>
					<div className={card}><div className={label}>Live sessions now</div><div className={value} data-testid="live-sessions">{int(m.growth.liveSessions)}</div></div>
				</div>
				<div className={`${card} mt-3`}>
					<div className={label}>New rooms / day (7d, WIB)</div>
					{m.growth.roomsPerDay.map((d) => (
						<div key={d.day} className={row}>
							<span className={k}>{d.day}</span>
							<span className="tabular-nums">{int(d.n)}</span>
						</div>
					))}
				</div>
			</section>

			<section data-testid="admin-engagement" className="mt-6">
				<h2 className="text-sm uppercase tracking-widest text-muted-foreground">Engagement</h2>
				<div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
					<div className={card}>
						<div className={label}>Turns used this week (vs caps)</div>
						<div className={value}>
							{int(m.engagement.weeklyTurnsUsed)}
							{m.engagement.weeklyCapacity !== null && <span className="text-base text-muted-foreground"> / {int(m.engagement.weeklyCapacity)}</span>}
						</div>
						<div className="mt-2 text-xs text-muted-foreground">
							Caps: {m.engagement.weeklyCapPerHost}/week · {m.engagement.weeklyCapacity !== null ? pct(m.engagement.weeklyTurnsUsed, m.engagement.weeklyCapacity) : dash} of metered capacity
						</div>
					</div>
					<div className={card}>
						<div className={label}>Hosts near wall (≥80% weekly)</div>
						<div className={value} data-testid="hosts-near-wall">{int(m.engagement.hostsNearWall)}</div>
						<div className="mt-2 text-xs text-muted-foreground">Sessions at session cap: {int(m.engagement.sessionsAtSessionCap)}</div>
					</div>
					<div className={card}>
						<div className={label}>Avg guests / room</div>
						<div className={value}>{avg(m.engagement.avgRoomSize, 2)}</div>
						<div className="mt-2 text-xs text-muted-foreground">Rooms 24h: {int(m.engagement.rooms24h)}</div>
					</div>
					<div className={card}>
						<div className={label}>Avg answers / question</div>
						<div className={value}>{avg(m.engagement.avgAnswersPerQuestion, 2)}</div>
						<div className="mt-2 text-xs text-muted-foreground">Questions 24h: {int(m.engagement.questions24h)}</div>
					</div>
				</div>
			</section>

			<section data-testid="admin-money" className="mt-6">
				<h2 className="text-sm uppercase tracking-widest text-muted-foreground">Money</h2>
				{!m.money.live && (
					<p className="mt-1 text-xs text-muted-foreground">Billing not configured (DOKU env unset) — all money figures render {dash}.</p>
				)}
				<div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
					<div className={card}><div className={label}>Credits sold</div><div className={value} data-testid="credits-sold">{m.money.creditsSold === null ? dash : int(m.money.creditsSold)}</div></div>
					<div className={card}><div className={label}>Redeemed hosts</div><div className={value}>{m.money.redeemedHosts === null ? dash : int(m.money.redeemedHosts)}</div></div>
					<div className={card}><div className={label}>Revenue</div><div className={value}>{idr(m.money.revenueIdr)}</div></div>
					<div className={card}><div className={label}>QRIS webhook ok / fail</div><div className={value}>{m.money.webhookOk === null ? dash : `${int(m.money.webhookOk)} / ${int(m.money.webhookFail ?? 0)}`}</div></div>
				</div>
				<div className={`${card} mt-3`}>
					<div className={label}>Packs by tier</div>
					{m.money.packs === null ? (
						<div className={`${row} ${k}`}><span>{dash}</span></div>
					) : m.money.packs.length === 0 ? (
						<div className={`${row} ${k}`}><span>No paid invoices yet</span></div>
					) : m.money.packs.map((p) => (
						<div key={p.plan} className={row}>
							<span className={k}>{p.plan}</span>
							<span className="tabular-nums">{int(p.n)} · {idr(p.idr)}</span>
						</div>
					))}
				</div>
			</section>

			<section data-testid="admin-hosts-usage" className="mt-6">
				<h2 className="text-sm uppercase tracking-widest text-muted-foreground">Hosts · turns this week</h2>
				<div className={`${card} mt-2`}>
					{m.hostsUsage.length === 0 ? (
						<div className={`${row} ${k}`}><span>{dash}</span></div>
					) : m.hostsUsage.map((h) => (
						<div key={h.id} data-testid="host-usage" className={row}>
							<span className={k}>{h.label}</span>
							<span className="tabular-nums">{h.row ?? dash}</span>
						</div>
					))}
				</div>
			</section>

			<section data-testid="admin-cost" className="mt-6">
				<h2 className="text-sm uppercase tracking-widest text-muted-foreground">Cost</h2>
				<div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
					<div className={card}>
						<div className={label}>AI turns / day (7d, WIB)</div>
						{m.cost.turnsPerDay.map((d) => (
							<div key={d.day} className={row}>
								<span className={k}>{d.day}</span>
								<span className="tabular-nums">{int(d.n)}</span>
							</div>
						))}
					</div>
					<div className={card}>
						<div className={label}>Tokens &amp; est. OpenRouter spend / day</div>
						{m.cost.tokensPerDay.map((d) => {
							const usdDay = (d.input / 1e6) * m.cost.rateIn + (d.output / 1e6) * m.cost.rateOut;
							return (
								<div key={d.day} className={row}>
									<span className={k}>{d.day}</span>
									<span className="tabular-nums">{int(d.input)} in · {int(d.output)} out · {usd(usdDay)}</span>
								</div>
							);
						})}
						<div className="mt-2 text-xs text-muted-foreground">
							Est. rates: ${m.cost.rateIn}/M in · ${m.cost.rateOut}/M out (env KUIS2_AI_USD_PER_MTOK_IN/OUT)
						</div>
					</div>
					<div className={card}>
						<div className={label}>Today: spend vs revenue</div>
						<div className={row}><span className={k}>Est. spend</span><span className="tabular-nums">{usd(m.cost.spendTodayUsd)}</span></div>
						<div className={row}><span className={k}>Revenue</span><span className="tabular-nums">{usd(m.cost.revenueTodayUsd)}</span></div>
						<div className={row}><span className={k}>Margin</span><span className="tabular-nums" data-testid="margin-today">{usd(m.cost.marginTodayUsd)}</span></div>
					</div>
					<div className={card}>
						<div className={label}>30d: spend vs revenue</div>
						<div className={row}><span className={k}>Est. spend</span><span className="tabular-nums">{usd(m.cost.spend30Usd)}</span></div>
						<div className={row}><span className={k}>Revenue</span><span className="tabular-nums">{usd(m.cost.revenue30Usd)}</span></div>
						<div className={row}><span className={k}>Margin</span><span className="tabular-nums">{usd(m.cost.margin30Usd)}</span></div>
						<div className="mt-2 text-xs text-muted-foreground">IDR→USD at {int(m.cost.usdIdr)} (env KUIS2_USD_IDR)</div>
					</div>
				</div>
			</section>
			</div>
		</main>
	);
}
