import type { Metadata } from "next";
import { LegalFooter } from "@/components/legal-footer";

export const metadata: Metadata = { title: "Ketentuan — OpenMastery" };

export default function KetentuanPage() {
	return (
		<main className="mx-auto min-h-dvh max-w-2xl bg-background px-6 py-10 text-foreground">
			<article className="space-y-3 text-sm leading-relaxed">
				<h1 className="font-title text-3xl tracking-tight">Ketentuan</h1>
				<p className="text-muted-foreground">Terakhir diperbarui: 19 Desember 2026</p>

				<p>
					<strong>Layanan.</strong> OpenMastery adalah layanan dalam tahap beta, disediakan &quot;sebagaimana adanya&quot;.
					Fitur dapat berubah atau dihentikan sewaktu-waktu.
				</p>

				<p>
					<strong>Akun.</strong> Akun guru hanya untuk pengguna berusia 18 tahun ke atas dengan email yang valid. Satu
					akun untuk satu orang; jaga kerahasiaan kata sandi.
				</p>

				<p>
					<strong>Pemakaian.</strong> Saat menjalankan ruang kelas, masukkan hanya nama panggilan siswa. Jangan
					memasukkan data pribadi sensitif atau data siswa lain tanpa izin. Jangan menyalin, menjual, atau menyewakan
					akses layanan.
				</p>

				<p>
					<strong>Batas penggunaan.</strong> Batas penggunaan gratis tercantum di aplikasi dan dapat disesuaikan untuk
					menjaga layanan tetap berjalan.
				</p>

				<p>
					<strong>Konten.</strong> Guru memiliki isi pelajaran yang dibuatnya. Kami hanya memprosesnya untuk menjalankan
					layanan.
				</p>

				<p>
					<strong>Pembayaran dan pajak.</strong> Saat ini belum ada pembayaran. Ketentuan pajak dan faktur akan
					diumumkan di halaman ini.
				</p>

				<p>
					<strong>Tanggung jawab.</strong> Sepanjang diizinkan hukum, kami tidak bertanggung jawab atas kerugian tidak
					langsung atau kehilangan data akibat penggunaan layanan di luar kendali kami.
				</p>

				<p>
					<strong>Perubahan ketentuan.</strong> Perubahan diumumkan di halaman ini beserta tanggal pembaruan.
				</p>

				<p>
					<strong>Kontak.</strong> me@fitrafep.com
				</p>
			</article>
			<LegalFooter />
		</main>
	);
}
