import type { Metadata } from "next";
import { LegalFooter } from "@/components/legal-footer";

export const metadata: Metadata = { title: "Privasi — OpenMastery" };

export default function PrivasiPage() {
	return (
		<main className="mx-auto min-h-dvh max-w-2xl bg-background px-6 py-10 text-foreground">
			<article className="space-y-3 text-sm leading-relaxed">
				<h1 className="font-title text-3xl tracking-tight">Privasi</h1>
				<p className="text-muted-foreground">Terakhir diperbarui: 26 Desember 2026</p>

				<p>
					<strong>Pengelola data.</strong> OpenMastery dikelola secara mandiri di Indonesia. Untuk semua
					pertanyaan atau permintaan terkait data, hubungi me@fitrafep.com.
				</p>

				<h2 className="pt-2 text-base font-semibold">Data yang kami simpan</h2>
				<ul className="list-disc space-y-1 pl-5">
					<li>
						Akun presenter: email, nama (jika masuk dengan Google), dan riwayat pelajaran — pertanyaan serta penjelasan
						yang tersimpan di akun Anda.
					</li>
					<li>Peserta: tanpa akun dan tanpa email. Nama panggilan, jawaban, tingkat keyakinan, dan catatan (diketik atau hasil Dictation) peserta.</li>
					<li>Berkas yang diunggah presenter: nama, jenis, ukuran, dan isi berkas.</li>
					<li>Pembayaran: paket kredit prabayar lewat QRIS melalui DOKU; nomor invoice, paket, nominal, dan status pembayaran disimpan di akun presenter.</li>
				</ul>
				<p>
					<strong>Lokasi penyimpanan.</strong> Data akun presenter, riwayat pelajaran, dan data ruang peserta disimpan di
					server OpenMastery yang berlokasi di Hong Kong.
				</p>
				<p>
					<strong>Masuk dengan Google.</strong> Akun presenter dibuat dengan akun Google. Jika Anda masuk dengan Google,
					Google mengirimkan nama dan alamat email Anda kepada kami untuk membuat akun. Pemrosesan oleh Google tunduk
					pada kebijakan privasi Google dan dapat terjadi di luar Indonesia. Data peserta tidak dikirim ke Google.
				</p>

				<p>
					<strong>Dictation.</strong> Jika Anda memakai fitur Dictation, rekaman suara dikirim ke Deepgram untuk diubah
					menjadi teks, dan tidak disimpan setelah diproses. Rekaman dapat diproses di luar Indonesia. Hasil Dictation
					Anda simpan sebagai teks catatan seperti ketikan biasa.
				</p>

				<h2 className="pt-2 text-base font-semibold">Cara data dipakai</h2>
				<ul className="list-disc space-y-1 pl-5">
					<li>
						Menjalankan sesi: nama panggilan, jawaban, dan catatan peserta dikirim ke penyedia model AI untuk diproses
						saat sesi berjalan.
					</li>
					<li>Data tidak dijual dan tidak dipakai untuk iklan.</li>
					<li>Data ruang peserta tidak disimpan di layanan pihak ketiga; berkas unggahan presenter disimpan di Cloudflare R2.</li>
					<li>Berkas yang diunggah disimpan di Cloudflare R2 (bucket privat) dan hanya dapat dibaca akun yang mengunggahnya.</li>
				</ul>

				<h2 className="pt-2 text-base font-semibold">Berapa lama disimpan</h2>
				<ul className="list-disc space-y-1 pl-5">
					<li>Data jawaban peserta: dihapus otomatis 24 jam setelah aktivitas terakhir ruang.</li>
					<li>Berkas yang diunggah: dihapus otomatis 24 jam setelah diunggah.</li>
					<li>Riwayat pelajaran presenter: disimpan selama akun aktif.</li>
					<li>Akun: disimpan sampai Anda menghapusnya.</li>
				</ul>

				<h2 className="pt-2 text-base font-semibold">Hak Anda</h2>
				<p>
					Anda berhak meminta salinan, koreksi, atau penghapusan akun dan data Anda. Kirim permintaan ke
					me@fitrafep.com; kami menjawab dalam 7 hari kerja.
				</p>

				<h2 className="pt-2 text-base font-semibold">Peserta di bawah umur</h2>
				<p>
					Peserta tidak membuat akun. Presenter yang menjalankan ruang memastikan peserta hanya memasukkan nama panggilan, bukan
					nama lengkap.
				</p>

				<h2 className="pt-2 text-base font-semibold">Perubahan</h2>
				<p>Perubahan halaman ini diumumkan di halaman ini beserta tanggal pembaruan.</p>
			</article>
			<LegalFooter />
		</main>
	);
}
