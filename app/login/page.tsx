"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LegalFooter } from "@/components/legal-footer";
import { PriceTable } from "@/components/price-table";
import { GoogleSignInButton, GoogleOrDivider } from "@/components/google-signin-button";
import { FREE_PLAN_COPY } from "@/src/core/turn-limits";

export default function LoginPage() {
	const router = useRouter();
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [next, setNext] = useState("");
	useEffect(() => {
		const params = new URLSearchParams(window.location.search);
		const rawNext = params.get("next") || "";
		if (rawNext.startsWith("/") && !rawNext.startsWith("//")) setNext(rawNext);
		const googleError = params.get("google_error");
		if (googleError) {
			const messages: Record<string, string> = {
				unconfigured: "Login Google belum dikonfigurasi.",
				cancelled: "Login Google dibatalkan.",
				inactive: "Akun ini tidak aktif.",
				conflict: "Email ini sudah tertaut ke akun Google lain.",
			};
			setError(messages[googleError] || "Login Google gagal. Coba lagi.");
		}
	}, []);
	const submit = async (e: FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError("");
		try {
			const next = new URLSearchParams(window.location.search).get("next") || "/";
			const res = await fetch("/api/auth/login", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ email, password }),
			});
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				setError(body.error || "Login failed");
				return;
			}
			router.replace(next.startsWith("/") && !next.startsWith("//") ? next : "/");
			router.refresh();
		} finally {
			setBusy(false);
		}
	};
	return (
		<main className="min-h-dvh flex-1 bg-background text-foreground">
			<div className="mx-auto grid min-h-dvh w-full max-w-6xl grid-cols-1 gap-12 p-6 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-center lg:gap-16">
				<div className="m-auto flex w-full max-w-sm flex-col items-center">
					<form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-lg">
						<h1 className="font-title text-2xl tracking-tight">OpenMastery host</h1>
						<p className="mt-1 text-sm text-muted-foreground">Sign in to your host account. Guests join with a room code.</p>
						<p className="mt-3 text-sm text-muted-foreground">{FREE_PLAN_COPY}</p>
						<GoogleSignInButton
							label="Masuk dengan Google"
							next={next}
							microcopy="Akun yang dibuat dengan Google masuk lewat tombol ini — tanpa kata sandi."
						/>
						<GoogleOrDivider />
						<label className="mt-5 block text-xs font-medium uppercase tracking-wide text-muted-foreground" htmlFor="email">Email</label>
						<input
							id="email"
							type="email"
							value={email}
							onChange={(e) => setEmail(e.target.value)}
							autoFocus
							autoComplete="username"
							className="lh-input mt-2 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2"
						/>
						<label className="mt-4 block text-xs font-medium uppercase tracking-wide text-muted-foreground" htmlFor="password">Kata sandi</label>
						<input
							id="password"
							type="password"
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							autoComplete="current-password"
							className="lh-input mt-2 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2"
						/>
						{error && <p className="mt-2 text-sm text-red-400" role="alert">{error}</p>}
						<button
							type="submit"
							disabled={busy || !password}
							className="mt-4 min-h-11 w-full rounded-md border border-border px-4 text-sm font-medium text-foreground disabled:opacity-50"
						>
							{busy ? "Memproses…" : "Masuk"}
						</button>
						<p className="mt-4 text-sm text-muted-foreground">
							No account? <Link href="/signup" className="text-foreground underline underline-offset-2">Create one</Link>
						</p>
					</form>
					<p className="mt-3 w-full text-center text-sm text-muted-foreground">
						Lupa sandi? Akun Google: gunakan &quot;Masuk dengan Google&quot;. Akun email: hubungi{" "}
						<a href="mailto:me@fitrafep.com" className="text-foreground underline underline-offset-2">me@fitrafep.com</a>.
					</p>
					<PriceTable />
					<LegalFooter />
				</div>
				<ProofPanel />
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
			<p className="mt-5 w-full pl-10 text-center text-sm text-muted-foreground">Dua klip live dari satu ruang — layar guru, HP siswa.</p>
		</aside>
	);
}
