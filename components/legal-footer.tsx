import Link from "next/link";

/** Public legal footer (OpenMastery gate 1): licence source offer + privacy/terms + contact. */
export function LegalFooter() {
	return (
		<footer className="mt-6 text-center text-xs text-muted-foreground">
			<a href="/source" className="underline underline-offset-2">Kode sumber (AGPL-3.0)</a>
			<span aria-hidden="true"> · </span>
			<Link href="/privasi" className="underline underline-offset-2">Privasi</Link>
			<span aria-hidden="true"> · </span>
			<Link href="/ketentuan" className="underline underline-offset-2">Ketentuan</Link>
			<span aria-hidden="true"> · </span>
			<a href="mailto:me@fitrafep.com" className="underline underline-offset-2">Data &amp; privasi</a>
		</footer>
	);
}
