"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LegalFooter } from "@/components/legal-footer";
import { PriceTable } from "@/components/price-table";
import { GoogleSignInButton, GoogleOrDivider } from "@/components/google-signin-button";
import { FREE_PLAN_COPY } from "@/src/core/turn-limits";

export default function SignupPage() {
	const router = useRouter();
	const [email, setEmail] = useState("");
	const [displayName, setDisplayName] = useState("");
	const [password, setPassword] = useState("");
	const [confirmPassword, setConfirmPassword] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const submit = async (e: FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError("");
		try {
			const res = await fetch("/api/auth/signup", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ email, displayName, password, confirmPassword }),
			});
			if (!res.ok) {
				const body = await res.json().catch(() => ({}));
				setError(body.error || "Signup failed");
				return;
			}
			router.replace("/");
			router.refresh();
		} finally {
			setBusy(false);
		}
	};
	const canSubmit = !!email.trim() && password.length >= 8 && password === confirmPassword;
	return (
		<main className="flex min-h-dvh flex-col items-center bg-background p-6 text-foreground">
			<div className="m-auto flex w-full flex-col items-center">
			<form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-lg">
				<h1 className="font-title text-2xl tracking-tight">OpenMastery host</h1>
				<p className="mt-1 text-sm text-muted-foreground">Create a host account for this deployment.</p>
				<p className="mt-3 text-sm text-muted-foreground">{FREE_PLAN_COPY}</p>
				<GoogleSignInButton label="Daftar dengan Google" />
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
				<label className="mt-4 block text-xs font-medium uppercase tracking-wide text-muted-foreground" htmlFor="display-name">Display name</label>
				<input
					id="display-name"
					type="text"
					value={displayName}
					onChange={(e) => setDisplayName(e.target.value)}
					autoComplete="name"
					maxLength={80}
					placeholder="Optional"
					className="lh-input mt-2 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2"
				/>
				<label className="mt-4 block text-xs font-medium uppercase tracking-wide text-muted-foreground" htmlFor="password">Password</label>
				<input
					id="password"
					type="password"
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					autoComplete="new-password"
					className="lh-input mt-2 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2"
				/>
				<label className="mt-4 block text-xs font-medium uppercase tracking-wide text-muted-foreground" htmlFor="confirm-password">Confirm password</label>
				<input
					id="confirm-password"
					type="password"
					value={confirmPassword}
					onChange={(e) => setConfirmPassword(e.target.value)}
					autoComplete="new-password"
					className="lh-input mt-2 w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2"
				/>
				{error && <p className="mt-2 text-sm text-red-400" role="alert">{error}</p>}
				<button
					type="submit"
					disabled={busy || !canSubmit}
					className="mt-4 min-h-11 w-full rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
				>
					{busy ? "Creating account…" : "Create account"}
				</button>
				<p className="mt-4 text-sm text-muted-foreground">
					Sudah punya akun? <Link href="/login" className="text-foreground underline underline-offset-2">Masuk</Link>
				</p>
			</form>
			<p className="mt-3 w-full max-w-sm text-center text-sm text-muted-foreground">
				Lupa sandi? Akun Google: gunakan &quot;Masuk dengan Google&quot;. Akun email: hubungi{" "}
				<a href="mailto:me@fitrafep.com" className="text-foreground underline underline-offset-2">me@fitrafep.com</a>.
			</p>
			<PriceTable />
			<LegalFooter />
			</div>
		</main>
	);
}
