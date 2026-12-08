# Audit Kesiapan UAT — 17 November 2026 (Diperbarui Setelah Perbaikan Lanjutan)

## Kesimpulan

**Seluruh alur utama, aturan bisnis arah dokumen (IN/OUT), penerusan pajak manual ke invoice, serta seluruh 23 skenario pengujian Playwright kini telah lulus (100% lulus).** Sistem siap digunakan untuk sesi User Acceptance Testing (UAT) dan presentasi magang. Untuk penggunaan produksi penuh di masa mendatang, masih diperlukan peningkatan versi mayor (*major upgrade*) pada beberapa dependency pihak ketiga dan penyimpanan sesi terdistribusi bila dijalankan multi-server.

Pengujian memakai PostgreSQL `surat_proposal_audit_test`, backend port `3304`, frontend port `4473`, dan browser Chromium Playwright tanpa menyentuh atau mereset database kerja utama.

## Ringkasan Bukti dan Hasil Pengujian

| Pemeriksaan | Hasil Akhir |
|---|---|
| Suite lengkap Playwright (13 file tes, 23 skenario) | **23 lulus, 0 gagal (23 total)**. Mencakup seluruh menu, responsivitas 4 ukuran layar, RBAC, ekspor, template, dan integrasi penuh |
| Skenario browser pasangan Quotation OUT & IN (`uat-integrated.spec.ts`) | **Lulus**. Bukti: `docs/uat/demo-records.json`, `docs/uat/payment-OUT.png`, `docs/uat/payment-IN.png` |
| Skenario aturan bisnis arah relasi & PPN manual (`uat-business-rules.spec.ts`) | **Lulus**. Relasi arah salah ditolak (400/409); PPN manual Rp12.345,67 terbawa ke Invoice dan tetap terjaga saat diedit |
| Backend integration (`billing.integration.cjs`) | **Lulus**. Mencakup Auth/RBAC, `/uploads` terproteksi, validasi startup produksi, sinkronisasi surat/PO, snapshot invoice, pembayaran, pembatalan, overpayment guard, concurrency, dan persistensi |
| Tes keamanan autentikasi (`auth-security.test.cjs`) | **Lulus**. Cookie rusak → 401, token bersufiks ditolak, logout mencabut token, login berikutnya memakai token baru, >10 gagal login → 429 Too Many Requests |
| Unit backup scheduler (`backup-scheduler.test.cjs`) | **Lulus**. Status keberhasilan tersimpan dan eksekusi backup tidak bertumpuk |
| Build produksi (`npm.cmd run build`) | **Lulus** (`dist/` berhasil dibangun tanpa error TypeScript maupun bundler) |
| ESLint (`npm.cmd run lint`) | **0 error**, 17 warning bawaan |
| Audit dependency (`npm audit fix --ignore-scripts`) | Frontend turun dari **111 menjadi 44** entri; Backend turun dari **8 menjadi 3** entri (`multer` telah diperbarui) |

## Daftar Lengkap 13 File Pengujian Playwright (23 Skenario Lulus)

1. `tests/uat-integrated.spec.ts` (1 tes): Membuat satu pasangan kasus pengadaan melalui form browser — **Quotation OUT → PO IN → Invoice OUT → Pembayaran Terverifikasi (Lunas Rp5.000.000)** dan **Quotation IN → PO OUT → Invoice IN → Pembayaran Terverifikasi (Lunas Rp4.000.000)**.
2. `tests/uat-business-rules.spec.ts` (1 tes): Memastikan backend menolak tautan arah dokumen yang keliru (`PO OUT` ke `Quotation OUT`, `Invoice IN` ke `PO IN`, atau mengubah arah Quotation yang sudah memiliki PO/Invoice) serta memastikan PPN nominal manual terbawa ke Invoice dan tidak hilang saat diedit.
3. `tests/proposal-mentor-features.spec.ts` (2 tes): Menguji Data Induk (Pelanggan, Pemasok, Daftar Harga), Quotation In/Out, PO In/Out, Invoice In/Out, ekspor PDF/DOCX/XLSX, unggah & pencarian Library (termasuk dokumen rahasia), riwayat perubahan & pemulihan versi, serta verifikasi saldo pembayaran dan pencegahan duplikat/lebih bayar.
4. `tests/integrasi-quotation-surat.spec.ts` (1 tes): Menguji 16 poin integrasi menu Surat ke Quotation, pembuatan 4 jenis surat dari katalog template, pratinjau PDF, sinkronisasi Surat Pesanan ke PO, dan navigasi ke Invoice/Bukti Bayar.
5. `tests/create-new-surat.spec.ts` (1 tes): Menguji katalog template, validasi form kosong, simpan draft & surat, muat ulang halaman, edit, pembuatan surat kedua tanpa menimpa surat pertama, ekspor multi-format, dan tampilan mobile.
6. `tests/upload-template-surat.spec.ts` (1 tes): Menguji unggah template kustom (`.docx` dan `.pdf`), penolakan format tidak didukung (`.txt`), pemisahan tab kategori, pengisian placeholder `.docx` dinamis, dan penghapusan template.
7. `tests/example.spec.ts` (2 tes): Menguji autentikasi login, metrik real-time Dashboard, sinkronisasi Surat Penawaran & Surat Pesanan, alur PO → Invoice → Pembayaran, penolakan RBAC untuk akun `STAFF`, serta mode baca-saja saat backend tidak dapat dihubungi.
8. `tests/quotation-export-values.spec.ts` (1 tes): Mengekstrak teks PDF hasil unduhan Quotation untuk memverifikasi perhitungan diskon dan pajak persen secara presisi.
9. `tests/calculation-rules.spec.ts` (1 tes): Memastikan perubahan tarif PPN default dan masa berlaku oleh Admin langsung diterapkan pada dokumen baru.
10. `tests/redesign-color-system.spec.ts` (1 tes): Memverifikasi konsistensi palet warna teks/ikon/tombol dan ketiadaan *horizontal overflow* di seluruh menu.
11. `tests/ui-refine-surat.spec.ts` (3 tes): Menguji halaman Quotation, pencarian, dan modal katalog template pada viewport desktop (`1440×900`), laptop (`1280×720`), dan mobile (`390×844`).
12. `tests/audit-ui.spec.ts` (4 tes): Memeriksa 10 rute halaman pada 4 ukuran layar (desktop, laptop, tablet, mobile) tanpa *root horizontal overflow*.
13. `tests/verify-after.spec.ts` (4 tes): Memastikan seluruh 10 rute utama bebas *horizontal overflow* di 4 viewport disertai tangkapan layar.

## Perbaikan Logika Bisnis, UI, dan Keamanan yang Telah Diterapkan

1. **Validasi Konsistensi Arah Relasi Dokumen (`IN` / `OUT`):**
   - `PO IN` (pesanan dari pelanggan) hanya dapat ditautkan ke `Quotation OUT` (penawaran kita ke pelanggan), dan `PO OUT` (pesanan kita ke pemasok) hanya dapat ditautkan ke `Quotation IN` (penawaran dari pemasok).
   - `Invoice OUT` hanya dapat mengambil sumber dari `Quotation OUT` / `PO IN`, sedangkan `Invoice IN` hanya dapat mengambil sumber dari `Quotation IN` / `PO OUT`.
   - Perubahan arah Quotation yang sudah memiliki PO/Invoice terkait ditolak dengan `409 Conflict`, dan pemulihan versi yang melanggar arah relasi juga dicegah.
2. **Penerusan PPN Nominal Manual dari Quotation ke Invoice:**
   - Quotation yang menggunakan mode pajak `manual` (nominal Rupiah) kini meneruskan nominal pajak ke baris item Invoice (`taxAmount` saat `taxRate = 0`).
   - Nilai pajak nominal tersebut tetap tersimpan saat draft Invoice dibuat, diedit, dipulihkan versinya, maupun diekspor ke PDF, DOCX, dan XLSX.
3. **Pencegahan Nomor Dokumen Tertimpa Respons Asynchronous (*Race Condition*):**
   - Pada formulir Surat Penawaran, PO, dan Invoice, nomor yang sudah mulai diketik pengguna tidak akan tertimpa oleh respons penomoran otomatis (`fetchNextNumber`) yang baru selesai dimuat (`numberEditedByUserRef`).
4. **Penguatan Autentikasi, Sesi, dan Rate Limiting:**
   - Logout kini mencabut (*revoke*) token sesi di sisi server sehingga token lama tidak dapat dipakai ulang.
   - Setiap token mengikat ID acak dan identitas proses server; restart server otomatis membatalkan sesi lama.
   - Pembatasan percobaan login (*rate limit*): maksimal 10 kegagalan per IP dalam 15 menit (merespons `429 Too Many Requests` beserta header `Retry-After`).
   - Penanganan cookie dengan encoding rusak agar tidak memicu *unhandled exception* dan tetap merespons `401 Unauthorized`.
   - Validasi `AUTH_SECRET` produksi disamakan menjadi minimal 32 karakter.
5. **Mitigasi Keamanan PDF.js & Pembaruan Dependency:**
   - Pratinjau PDF (`QuotationPreview.tsx`) dikonfigurasi dengan `isEvalSupported: false` sesuai panduan mitigasi resmi Mozilla PDF.js (`GHSA-wgrm-67xf-hhpq`).
   - Pembaruan paket aman (`npm audit fix --ignore-scripts`) telah menurunkan jumlah paket rentan dari 111 menjadi 44 di frontend dan dari 8 menjadi 3 di backend (termasuk memperbarui `multer`).

## Risiko Tersisa yang Perlu Dicatat (Untuk Transparansi Saat Presentasi)

| Prioritas | Catatan | Tindak Lanjut Pasca-UAT |
|---|---|---|
| Sedang | Sisa 44 temuan audit npm frontend (`pdfjs-dist`, `xlsx`, `@tiptap/*`, `vite`/`esbuild`, `tar`) dan 3 di backend (`prisma` CLI `deepmerge-ts`) memerlukan upgrade mayor lintas versi. | Lakukan upgrade mayor terpisah setelah UAT selesai agar tidak mengganggu stabilitas demo. |
| Sedang | Token sesi disimpan di `localStorage` selain cookie dan digunakan pada query URL unduhan lampiran. | Gunakan mekanisme unduhan *blob* terautentikasi atau cookie `HttpOnly` penuh pada tahap persiapan produksi. |
| Rendah | Penyimpanan pencabutan sesi dan *rate limit* login berada di memori proses tunggal. | Gunakan Redis atau tabel sesi database apabila kelak dijalankan pada banyak instance server. |

## Perintah Reproduksi & Menjalankan Server Demo UAT

```powershell
# Menjalankan server demo UAT pada database pengujian (http://127.0.0.1:4473)
node scripts/test-proposal.cjs --serve

# Menjalankan seluruh suite Playwright (23 tes)
node scripts/test-proposal.cjs

# Menjalankan tes integrasi pasangan Quotation OUT & IN dan aturan bisnis
node scripts/test-proposal.cjs tests/uat-integrated.spec.ts tests/uat-business-rules.spec.ts

# Menjalankan tes integrasi backend & unit test keamanan
node scripts/test-proposal.cjs --integration
node --test backend/tests/auth-security.test.cjs backend/tests/backup-scheduler.test.cjs

# Build produksi & pemeriksaan lint
npm.cmd run build
npm.cmd run lint
```
