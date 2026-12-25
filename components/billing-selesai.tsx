"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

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

/** DOKU result-page return target: polls /api/billing?number= until the
 * invoice is paid or expires (state comes from the DB, never the query). */
export function BillingSelesai({ number }: { number: string }) {
	const [status, setStatus] = useState<Status | null>(null);
	const [authRequired, setAuthRequired] = useState(false);

	useEffect(() => {
		let alive = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			const res = await fetch(`/api/billing${number ? `?number=${encodeURIComponent(number)}` : ""}`, { cache: "no-store" });
			if (!alive) return;
			if (res.status === 401) {
				setAuthRequired(true);
				return;
			}
			if (!res.ok) {
				timer = setTimeout(() => void poll(), 3000);
				return;
			}
			const body = (await res.json()) as Status;
			if (!alive) return;
			setStatus(body);
			if (body.invoice?.status === "pending") timer = setTimeout(() => void poll(), 3000);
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

	return (
		<main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 bg-background px-6 py-10 text-foreground">
			<h1 className="font-title text-2xl tracking-tight">Pembayaran QRIS</h1>
			{number && <p className="text-xs text-muted-foreground">Invoice {number}</p>}
			{authRequired && (
				<>
					<p className="text-sm">Masuk dengan akun yang dipakai saat membayar untuk melihat status kredit.</p>
					<Link href="/login" className="text-sm underline underline-offset-2">Masuk</Link>
				</>
			)}
			{!authRequired && !status && <p className="text-sm text-muted-foreground">Memeriksa status pembayaran…</p>}
			{paid && status && (
				<>
					<p className="text-sm">Pembayaran diterima. Kredit +{invoice?.turns ?? 0} giliran masuk. Total kredit: {status.credits} giliran.</p>
					<Link href="/" className="text-sm underline underline-offset-2">Mulai sesi</Link>
				</>
			)}
			{pending && <p className="text-sm">Menunggu konfirmasi pembayaran QRIS. Halaman ini memperbarui status otomatis.</p>}
			{status && !paid && !pending && (
				<>
					<p className="text-sm">Pembayaran belum diterima atau invoice sudah kedaluwarsa.</p>
					<Link href="/login" className="text-sm underline underline-offset-2">Isi kredit lagi</Link>
				</>
			)}
		</main>
	);
}
