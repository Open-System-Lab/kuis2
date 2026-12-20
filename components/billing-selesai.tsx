"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

interface Status {
	plan: string;
	planUntil: number | null;
	open: { number: string; state: string } | null;
}

const PLAN_NAMES: Record<string, string> = { free: "Gratis", mandiri: "Mandiri", guru: "Guru", sekolah: "Sekolah" };

/** DOKU result-page return target: polls /api/billing until paid or the invoice expires. */
export function BillingSelesai({ number }: { number: string }) {
	const [status, setStatus] = useState<Status | null>(null);
	const [authRequired, setAuthRequired] = useState(false);

	useEffect(() => {
		let alive = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			const res = await fetch("/api/billing", { cache: "no-store" });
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
			const paid = body.plan !== "free";
			const pending = body.open?.state === "pending";
			if (!paid && pending) timer = setTimeout(() => void poll(), 3000);
		};
		void poll();
		return () => {
			alive = false;
			if (timer) clearTimeout(timer);
		};
	}, []);

	const paid = !!status && status.plan !== "free";
	const pending = !!status && !paid && status.open?.state === "pending";
	const until = status?.planUntil ? new Date(status.planUntil).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" }) : "";

	return (
		<main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 bg-background px-6 py-10 text-foreground">
			<h1 className="font-title text-2xl tracking-tight">Pembayaran QRIS</h1>
			{number && <p className="text-xs text-muted-foreground">Invoice {number}</p>}
			{authRequired && (
				<>
					<p className="text-sm">Masuk dengan akun yang dipakai saat membayar untuk melihat status paket.</p>
					<Link href="/login" className="text-sm underline underline-offset-2">Masuk</Link>
				</>
			)}
			{!authRequired && !status && <p className="text-sm text-muted-foreground">Memeriksa status pembayaran…</p>}
			{paid && status && (
				<>
					<p className="text-sm">Paket {PLAN_NAMES[status.plan] ?? status.plan} aktif sampai {until}.</p>
					<Link href="/chat/new" className="text-sm underline underline-offset-2">Mulai sesi</Link>
				</>
			)}
			{pending && (
				<p className="text-sm">Menunggu konfirmasi pembayaran dari DOKU. Halaman ini memperbarui status otomatis.</p>
			)}
			{status && !paid && !pending && (
				<>
					<p className="text-sm">Pembayaran belum diterima atau invoice sudah kedaluwarsa.</p>
					<Link href="/login" className="text-sm underline underline-offset-2">Pilih paket lagi</Link>
				</>
			)}
		</main>
	);
}
