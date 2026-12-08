# Audit kesesuaian dan keamanan — 7 Desember 2026

## Kesimpulan

Aplikasi **belum sepenuhnya sesuai** dengan seluruh isi proposal pada `Aplikasi_Integrasi_Dokumen_Reporting_v1.0.docx`. Modul transaksi utama tersedia dan tes backend lulus, tetapi beberapa butir proposal masih merupakan rencana. Belum ada dasar untuk menyatakan aplikasi bebas celah keamanan atau siap produksi.

## Kesesuaian fitur

| Butir dokumen | Hasil pemeriksaan |
| --- | --- |
| Login, peran admin/staf, manajemen akun | Tersedia; tes akun 10/10 lulus, tes autentikasi lulus. Peran Finance/HR ada, tetapi matriks akses departemen belum diuji penuh. |
| Home, data induk pelanggan/pemasok/harga, aturan PPN | Tersedia; tes aturan perhitungan browser lulus. |
| Quotation IN/OUT, PO IN/OUT, Invoice IN/OUT, pembayaran | Tersedia; tes integrasi backend lulus. Relasi arah, saldo, kelebihan bayar, dan verifikasi tercakup. |
| Template surat, pratinjau, ekspor PDF/DOCX/XLSX | Tersedia untuk alur utama. Tes angka PDF Quotation lulus; kesetaraan seluruh hasil ekspor belum diperiksa menyeluruh. |
| Library, unggah, pencarian, versi, riwayat | Tersedia. Isi file PDF/DOCX/XLSX dapat diindeks; gambar pindai belum memiliki OCR. |
| Backup dan retensi | Penjadwalan backup dan perlindungan retensi pada upload tersedia. Restore penuh belum dibuktikan; retensi belum mencakup semua jalur penghapusan dokumen/lampiran. |
| BPJS, PPh 21, penggajian/slip gaji, surat jalan khusus | Belum menjadi modul operasional pada cakupan UAT ini. Kalimat pada bagian 4, 5, 6, dan 8 dokumen perlu dibaca sebagai sasaran pengembangan, bukan fitur selesai. |
| e-Faktur, integrasi akuntansi, tanda tangan elektronik tersertifikasi | Di luar cakupan tahap awal menurut dokumen. |

## Pengujian ulang

- Build produksi: lulus. Bundler memberi peringatan `eval` pada `pdfjs-dist` dan ukuran bundle.
- ESLint: 0 error, 20 warning.
- Integrasi backend pada database `surat_proposal_audit_test`: lulus setelah dua asumsi tes lama disesuaikan dengan perilaku penomoran dan validasi pembaruan saat ini.
- Tes keamanan autentikasi dan scheduler backup: 2/2 lulus.
- Tes manajemen akun: 10/10 lulus.
- Lima skenario browser terpilih: 2 lulus, 2 gagal, 1 tidak berjalan. Kegagalan pertama berkaitan dengan nomor draft Quotation yang berubah setelah kembali dari katalog template. Kegagalan kedua mencari judul panel PO lama yang berbeda dari UI saat ini. Hasil 23/23 dan 5/5 di laporan UAT lama adalah hasil historis, bukan hasil pengujian ulang ini.

## Temuan keamanan dan tindak lanjut

1. Token sesi masih disimpan di `localStorage` dan ditambahkan ke parameter URL untuk mengunduh file. URL dapat tercatat di riwayat browser atau log perantara. Migrasikan unduhan ke permintaan terautentikasi tanpa token URL dan gunakan sesi cookie HttpOnly secara konsisten.
2. Audit kerentanan dependency terbaru belum selesai: `npm audit` gagal menghubungi registry npm, termasuk saat dicoba ulang dengan akses yang lebih luas. Audit lama mencatat temuan dependency yang belum selesai. Jalankan ulang audit ketika koneksi tersedia, lalu evaluasi pembaruan mayor terpisah.
3. Retensi belum melindungi setiap endpoint penghapusan; uji pemulihan backup penuh juga belum ada. Keduanya perlu dituntaskan sebelum produksi.
4. Beberapa tes browser lama bergantung pada label/urutan UI sebelumnya. Perbarui tes setelah perilaku draft Quotation dikonfirmasi sebagai persyaratan, lalu jalankan suite penuh.

Audit ini memeriksa kode, konfigurasi, dan tes yang dapat dijalankan secara lokal. Audit penetrasi eksternal, pemeriksaan semua kombinasi peran, seluruh format cetak, serta lingkungan produksi belum dilakukan.
