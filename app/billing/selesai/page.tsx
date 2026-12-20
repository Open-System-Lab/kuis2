import type { Metadata } from "next";
import { BillingSelesai } from "@/components/billing-selesai";

export const metadata: Metadata = { title: "Pembayaran — OpenMastery" };

/** DOKU returns here after QRIS checkout: /billing/selesai?number=OM-... */
export default async function BillingSelesaiPage({ searchParams }: { searchParams: Promise<{ number?: string | string[] }> }) {
	const params = await searchParams;
	const number = typeof params.number === "string" ? params.number : "";
	return <BillingSelesai number={number} />;
}
