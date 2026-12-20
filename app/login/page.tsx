"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LegalFooter } from "@/components/legal-footer";
import { PriceTable } from "@/components/price-table";
import { FREE_PLAN_COPY } from "@/src/core/turn-limits";

export default function LoginPage() {
	const router = useRouter();
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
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
		<main className="flex min-h-dvh flex-col items-center bg-background p-6 text-foreground">
			<div className="m-auto flex w-full flex-col items-center">
			<form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-lg">
				<h1 className="font-title text-2xl tracking-tight">OpenMastery host</h1>
				<p className="mt-1 text-sm text-muted-foreground">Sign in to your host account. Guests join with a room code.</p>
				<p className="mt-3 text-sm text-muted-foreground">{FREE_PLAN_COPY}</p>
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
				<label className="mt-4 block text-xs font-medium uppercase tracking-wide text-muted-foreground" htmlFor="password">Password</label>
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
					className="mt-4 min-h-11 w-full rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
				>
					{busy ? "Signing in…" : "Sign in"}
				</button>
				<p className="mt-4 text-sm text-muted-foreground">
					No account? <Link href="/signup" className="text-foreground underline underline-offset-2">Create one</Link>
				</p>
			</form>
			<PriceTable />
			<LegalFooter />
			</div>
		</main>
	);
}
