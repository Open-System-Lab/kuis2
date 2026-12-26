"use client";

import { useEffect, useState } from "react";
import { LegalFooter } from "@/components/legal-footer";
import { PriceTable } from "@/components/price-table";
import { GoogleSignInButton } from "@/components/google-signin-button";
import { FREE_PLAN_COPY } from "@/src/core";

export default function LoginPage() {
	const [error, setError] = useState("");
	const [next, setNext] = useState("");
	useEffect(() => {
		const params = new URLSearchParams(window.location.search);
		const rawNext = params.get("next") || "";
		if (rawNext.startsWith("/") && !rawNext.startsWith("//")) setNext(rawNext);
		const googleError = params.get("google_error");
		if (googleError) {
			const cancelled = googleError === "cancelled" || googleError === "AccessDenied";
			setError(cancelled ? "Masuk dengan Google dibatalkan." : "Masuk dengan Google gagal. Coba lagi.");
		}
	}, []);
	return (
		<main className="min-h-dvh flex-1 bg-background text-foreground">
			<div className="mx-auto grid min-h-dvh w-full max-w-6xl grid-cols-1 gap-12 p-6 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-center lg:gap-16">
				<div className="m-auto flex w-full max-w-sm flex-col items-center">
					<div id="masuk" className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-lg">
						<h1 className="font-title text-2xl tracking-tight">Masuk ke OpenMastery</h1>
						<p className="mt-1 text-sm text-muted-foreground">Masuk sebagai presenter. Peserta bergabung dengan kode ruang.</p>
						<p className="mt-3 text-sm text-muted-foreground">{FREE_PLAN_COPY}</p>
						<GoogleSignInButton
							label="Masuk dengan Google"
							next={next}
							microcopy="Akun yang dibuat dengan Google masuk lewat tombol ini — tanpa kata sandi."
						/>
						{error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
					</div>
				</div>
				<ProofPanel />
			</div>
			<div className="mx-auto w-full max-w-sm px-6 pb-8">
				<PriceTable />
			</div>
			<p className="pb-4 text-center text-xs text-muted-foreground">
				<a href="/" className="underline underline-offset-2">Beranda</a> · <a href="/harga" className="underline underline-offset-2">Harga</a>
			</p>
			<div className="pb-10">
				<LegalFooter />
			</div>
		</main>
	);
}

/** Right column at lg+: real-room proof (two clips from one room, WBH3H7). No links/controls → no focus-order change. */
function ProofPanel() {
	return (
		<aside className="hidden lg:flex lg:flex-col lg:items-center lg:justify-center">
			<div className="relative w-full pb-16 pl-10">
				<div aria-hidden="true" className="overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
					<div className="flex h-7 items-center gap-1.5 border-b border-border px-3">
						<span className="size-2 rounded-full bg-muted-foreground/40" />
						<span className="size-2 rounded-full bg-muted-foreground/40" />
						<span className="size-2 rounded-full bg-muted-foreground/40" />
					</div>
					<video
						className="aspect-video w-full object-cover motion-reduce:hidden"
						src="/proof/openmastery-live-host.mp4"
						poster="/proof/openmastery-live-host-poster.webp"
						autoPlay
						muted
						loop
						playsInline
						preload="metadata"
					/>
					<img
						src="/proof/openmastery-live-host-poster.webp"
						alt=""
						className="hidden aspect-video w-full object-cover motion-reduce:block"
					/>
				</div>
				<div aria-hidden="true" className="absolute bottom-0 left-0 w-32 overflow-hidden rounded-3xl border-4 border-card bg-card shadow-2xl ring-1 ring-border">
					<video
						className="aspect-[390/844] w-full object-cover motion-reduce:hidden"
						src="/proof/openmastery-live-phone.mp4"
						poster="/proof/openmastery-live-phone-poster.webp"
						autoPlay
						muted
						loop
						playsInline
						preload="metadata"
					/>
					<img
						src="/proof/openmastery-live-phone-poster.webp"
						alt=""
						className="hidden aspect-[390/844] w-full object-cover motion-reduce:block"
					/>
				</div>
			</div>
			<p className="mt-5 w-full pl-10 text-center text-sm text-muted-foreground">Dua klip live dari satu ruang — layar presenter, HP peserta.</p>
		</aside>
	);
}
