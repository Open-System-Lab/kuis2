import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { LegalFooter } from "@/components/legal-footer";
import { PricingList } from "@/components/pricing-list";
import { dokuConfig, dokuReady, hostIdFromCookieHeader } from "@/src/server";

export const metadata: Metadata = { title: "Paket — OpenMastery" };
export const dynamic = "force-dynamic";

/** /pricing alias of /harga (same server-rendered pricing list). */
export default async function PricingPage() {
	const cookie = (await headers()).get("cookie");
	const authed = !!cookie && !!hostIdFromCookieHeader(cookie);
	return (
		<main className="mx-auto min-h-dvh w-full max-w-3xl bg-background px-5 py-10 text-foreground sm:px-6">
			<div className="flex items-center justify-between gap-4">
				<Link href="/" className="font-title text-lg lowercase tracking-tight">openmastery</Link>
				<Link href="/login" className="rounded-md border border-border px-3 py-1.5 text-sm">Masuk</Link>
			</div>
			<h1 className="mt-10 font-title text-3xl tracking-tight">Paket</h1>
			<p className="mt-2 max-w-2xl text-sm text-muted-foreground">
				Kredit prabayar untuk balasan AI dan Dictation. Kuota gratis mingguan tetap berlaku tanpa membeli paket.
			</p>
			<div className="mt-6 max-w-2xl">
				<PricingList authed={authed} checkoutReady={dokuReady(dokuConfig())} />
			</div>
			<p className="mt-6 text-xs text-muted-foreground">
				<a href="/#cara-kerja" className="underline underline-offset-2">Cara kerja</a> · <a href="/privasi" className="underline underline-offset-2">Privasi</a> · <a href="/ketentuan" className="underline underline-offset-2">Ketentuan</a>
			</p>
			<LegalFooter />
		</main>
	);
}
