"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { beginCheckout } from "@/components/price-table";

interface Invoice {
	number: string;
	pack: string;
	turns: number;
	amount: number;
	status: string;
	paidAt: number | null;
}

interface Status {
	credits: number;
	invoice: Invoice | null;
}

const POLL_EVERY_MS = 10_000;
const MAX_POLLS = 6;

/** DOKU result-page return target: polls /api/billing?number= until the
 * invoice is paid/failed or 6 polls pass (state comes from the DB, never the query). */
export function BillingSelesai({ number }: { number: string }) {
	const [status, setStatus] = useState<Status | null>(null);
	const [authRequired, setAuthRequired] = useState(false);
	const [timedOut, setTimedOut] = useState(false);
	const [retryError, setRetryError] = useState("");
	const retryRef = useRef<HTMLButtonElement | null>(null);

	useEffect(() => {
		let alive = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let polls = 0;
		const schedule = () => {
			if (polls >= MAX_POLLS) {
				setTimedOut(true);
				return;
			}
			polls += 1;
			timer = setTimeout(() => void poll(), POLL_EVERY_MS);
		};
		const poll = async () => {
			const res = await fetch(`/api/billing${number ? `?number=${encodeURIComponent(number)}` : ""}`, { cache: "no-store" });
			if (!alive) return;
			if (res.status === 401) {
				setAuthRequired(true);
				return;
			}
			if (!res.ok) {
				schedule();
				return;
			}
			const body = (await res.json()) as Status;
			if (!alive) return;
			setStatus(body);
			if (body.invoice?.status === "pending") schedule();
		};
		void poll();
		return () => {
			alive = false;
			if (timer) clearTimeout(timer);
		};
	}, [number]);

	const invoice = status?.invoice ?? null;
	const paid = invoice?.status === "paid";
	const pending = invoice?.status === "pending";
	const failed = invoice?.status === "failed" || invoice?.status === "expired";

	useEffect(() => {
		if (failed) retryRef.current?.focus();
	}, [failed]);

	const state: "idle" | "auth" | "paid" | "pending" | "timeout" | "failed" | "unknown" = authRequired
		? "auth"
		: !status
			? "idle"
			: paid
				? "paid"
				: pending
					? timedOut
						? "timeout"
						: "pending"
					: failed
						? "failed"
						: "unknown";

	return (
		<main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 bg-background px-6 py-10 text-foreground">
			<h1 className="font-title text-2xl tracking-tight">Pembayaran QRIS</h1>
			{number && <p className="text-xs text-muted-foreground">Invoice {number}</p>}
			<div role="status" aria-live="polite" className="flex flex-col gap-3">
				{state === "auth" && (
					<>
						<p className="text-sm">Masuk dengan akun yang dipakai saat membayar untuk melihat status kredit.</p>
						<Link
							href={`/login?next=${encodeURIComponent(number ? `/billing/selesai?number=${number}` : "/billing/selesai")}`}
							className="text-sm underline underline-offset-2"
						>
							Masuk
						</Link>
					</>
				)}
				{state === "idle" && <p className="text-sm text-muted-foreground">Memeriksa status pembayaran…</p>}
				{state === "paid" && (
					<>
						<p className="text-sm">Pembayaran berhasil. Kredit {invoice?.turns ?? 0} giliran sudah masuk ke akun Anda.</p>
						<Link href="/" className="text-sm underline underline-offset-2">Mulai sesi</Link>
					</>
				)}
				{state === "pending" && (
					<p className="text-sm">
						Pembayaran sedang diproses. Halaman ini memeriksa otomatis; kredit masuk begitu pembayaran dikonfirmasi.
					</p>
				)}
				{state === "timeout" && (
					<p className="text-sm">Pembayaran belum terkonfirmasi. Cek riwayat pembayaran beberapa menit lagi.</p>
				)}
				{state === "failed" && (
					<>
						<p className="text-sm">Pembayaran belum berhasil. Tidak ada kredit yang masuk.</p>
						<button
							ref={retryRef}
							type="button"
							className="min-h-9 self-start rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50"
							onClick={() => {
								if (!invoice?.pack) return;
								setRetryError("");
								void beginCheckout(invoice.pack).catch((err: unknown) => {
									setRetryError(err instanceof Error ? err.message : "Checkout gagal");
								});
							}}
						>
							Coba lagi
						</button>
						{retryError && <p className="text-xs text-error" role="alert">{retryError}</p>}
					</>
				)}
				{state === "unknown" && (
					<p className="text-sm">
						Nomor pembayaran tidak ditemukan. Cek riwayat pembayaran di aplikasi, atau email{" "}
						<a href="mailto:me@fitrafep.com" className="underline underline-offset-2">me@fitrafep.com</a>.
					</p>
				)}
			</div>
		</main>
	);
}
