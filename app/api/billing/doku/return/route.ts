import { invoiceState, publicOrigin } from "@/src/server";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** DOKU result-page return target: reads the invoice from the DB (never trusts
 * query state) and forwards to the status page. */
export async function GET(req: Request) {
	const url = new URL(req.url);
	const number = (url.searchParams.get("number") || url.searchParams.get("invoice_number") || "").trim();
	const inv = number ? invoiceState(number) : null;
	// Behind nginx the request origin is the loopback bind (localhost:3005); the
	// payer's browser needs the public origin (KUIS2_PUBLIC_URL), never req.url.
	const target = new URL("/billing/selesai", publicOrigin(req));
	if (inv) target.searchParams.set("number", inv.number);
	return Response.redirect(target, 302);
}
