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
			<LandingSections />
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

const ctaClass = "inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground";
const h2Class = "font-title text-2xl tracking-tight";

function Shot({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
	return <img src={src} alt={alt} loading="lazy" className={`rounded-lg border border-border ${className}`} />;
}

/** Landing sections from landing-v2.md (t_41cf050e), below the sign-in card.
 * Two-axis model: the landing poses the TWO QUESTIONS (Cara belajar, Belajar
 * dengan) instead of two mode cards — both axes are independent. */
function LandingSections() {
	return (
		<div className="mx-auto w-full max-w-4xl space-y-16 px-6 pb-16 text-sm leading-relaxed">
			<section>
				<h2 className={h2Class}>Masalahnya</h2>
				<p className="mt-3 max-w-2xl text-muted-foreground">
					Di kelas, yang menjawab biasanya orang yang sama. Sisanya diam — belum tentu tidak paham, belum tentu paham. Presenter tidak bisa melihat bedanya tanpa menebak.
				</p>
			</section>

			<section id="cara-belajar">
				<h2 className={h2Class}>Cara belajar</h2>
				<p className="mt-3 font-medium text-foreground">Diajarkan</p>
				<p className="mt-1 max-w-2xl text-muted-foreground">AI mengajar langkah demi langkah, mulai dari pertanyaan penyelidik.</p>
				<p className="mt-5 font-medium text-foreground">Latihan</p>
				<p className="mt-1 max-w-2xl text-muted-foreground">Kerjakan soal, AI memberi umpan balik.</p>
				<p className="mt-2 max-w-2xl text-muted-foreground">
					AI memberi soal, kamu kerjakan dan tulis langkah pikiranmu; solusinya ditunjukkan saat soal selesai. Soal dan petunjuk menyesuaikan alasanmu. Mulai dari topik yang kamu tulis, pilih bahan dari peta yang sudah kamu pelajari. 1 kredit = 1 balasan AI.
				</p>
				<a href="#masuk" className={`mt-4 ${ctaClass}`}>Mulai gratis</a>
			</section>

			<section id="belajar-dengan">
				<h2 className={h2Class}>Belajar dengan</h2>
				<p className="mt-3 font-medium text-foreground">Mandiri</p>
				<p className="mt-1 max-w-2xl text-muted-foreground">Kamu belajar sendiri.</p>
				<p className="mt-5 font-medium text-foreground">Presenter</p>
				<p className="mt-1 max-w-2xl text-muted-foreground">Kamu memandu; peserta masuk lewat kode.</p>
				<p className="mt-5 max-w-2xl text-muted-foreground">Mengajar sekelas — pertanyaan ke HP peserta, jawaban di layar Anda. Tiga langkah. Satu kelas. Tanpa aplikasi untuk peserta.</p>
				<ol className="mt-6 space-y-4">
					<li className="flex flex-col gap-5 rounded-xl border border-border bg-card p-5 sm:flex-row sm:items-start">
						<div className="flex-1">
							<h3 className="font-medium text-foreground">1. Presenter tempel brief.</h3>
							<p className="mt-1 text-muted-foreground">
								Proyek Scratch maupun topik lain. AI membacanya, mengajukan pertanyaan penyelidik ke kelas, lalu menyusun rencana pelajaran yang bisa Anda lihat.
							</p>
						</div>
						<div className="flex shrink-0 flex-wrap items-start gap-3">
							<Shot src="/proof/scratch-proof-both.png" alt="Blok Scratch berbahasa Indonesia di chat" className="w-full max-w-xs" />
							<Shot src="/proof/id-e2e-host-plan-phone.png" alt="Rencana pelajaran di layar presenter" className="w-28 sm:w-32" />
						</div>
					</li>
					<li className="flex flex-col gap-5 rounded-xl border border-border bg-card p-5 sm:flex-row sm:items-start">
						<div className="flex-1">
							<h3 className="font-medium text-foreground">2. Peserta menjawab di HP.</h3>
							<p className="mt-1 text-muted-foreground">
								Kode 6 karakter. Tanpa akun dan tanpa email — nama panggilan cukup. Pilih A–D, geser seberapa yakin (0–100), tulis alasannya bila mau.
							</p>
						</div>
						<Shot src="/proof/id-e2e-sari-q1-question-phone.png" alt="Soal pilihan ganda dan penggeser keyakinan di HP peserta" className="w-48 shrink-0" />
					</li>
					<li className="flex flex-col gap-5 rounded-xl border border-border bg-card p-5 sm:flex-row sm:items-start">
						<div className="flex-1">
							<h3 className="font-medium text-foreground">3. Presenter melihat kelasnya.</h3>
							<p className="mt-1 text-muted-foreground">
								Sebaran jawaban, nama yang memilih tiap opsi, dan rata-rata keyakinan muncul di layar saat jawaban masuk. Setelah reveal, AI menjelaskan jawaban yang dipilih kelas — blok Scratch ikut tampil di chat.
							</p>
						</div>
						<Shot src="/proof/id-e2e-sari-q1-reveal-phone.png" alt="Jawaban dan penjelasan yang dipilih kelas di HP peserta" className="w-48 shrink-0" />
					</li>
				</ol>
			</section>

			<PriceTable />

			<section id="privasi">
				<h2 className={h2Class}>Privasi</h2>
				<p className="mt-3 max-w-2xl text-muted-foreground">Peserta tanpa akun dan tanpa email; nama cukup panggilan.</p>
				<p className="mt-2 max-w-2xl text-muted-foreground">
					Data jawaban peserta dihapus otomatis 24 jam setelah aktivitas terakhir ruang. Pertanyaan dan penjelasan pelajaran tetap di riwayat presenter selama akun aktif. Data ruang tidak dibagikan ke layanan penyimpanan pihak ketiga; data peserta tidak dikirim ke Google.
				</p>
				<p className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs">
					<a href="/privasi" className="underline underline-offset-2">Privasi</a>
					<a href="/ketentuan" className="underline underline-offset-2">Ketentuan</a>
					<a href="/source" className="underline underline-offset-2">Kode sumber</a>
				</p>
			</section>

			<section className="flex flex-col items-start gap-4 border-t border-border pt-10 sm:flex-row sm:items-center sm:justify-between">
				<h2 className={h2Class}>Belajar sampai paham.</h2>
				<a href="#masuk" className={ctaClass}>Coba gratis</a>
			</section>
		</div>
	);
}
