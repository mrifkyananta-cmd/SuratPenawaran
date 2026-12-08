# Hasil UAT internal — 8 Desember 2026

## Hasil pengujian

| Pemeriksaan | Hasil |
| --- | --- |
| Browser Chromium, seluruh suite Playwright | **35/35 lulus dalam satu run** (`node scripts/test-proposal.cjs`) |
| Integrasi backend pada `surat_proposal_audit_test` | **Lulus** (`node scripts/test-proposal.cjs --integration`) |
| Tes autentikasi, backup scheduler, dan manajemen akun | **12/12 lulus** (`node --test backend/tests/auth-security.test.cjs backend/tests/backup-scheduler.test.cjs backend/tests/users.integration.test.cjs`) |
| Build produksi | **Lulus** (`npm.cmd run build`) |
| ESLint | **0 error, 20 warning** (`npm.cmd run lint`) |

Suite browser memeriksa login, hak akses, data induk, Quotation/PO/Invoice IN dan OUT, pembayaran, surat, template, unggah, pratinjau, ekspor, library, nomor, perhitungan, serta responsivitas desktop, laptop, tablet, dan ponsel. Tes menggunakan database pengujian; database operasional tidak direset.

## Perbaikan yang diverifikasi

- Draft Surat Penawaran dipertahankan saat pengguna kembali ke katalog dan memilih template lagi.
- Detail PO IN menyediakan ekspor PDF, DOCX, dan XLSX seperti alur dokumen lainnya.
- Input jumlah dan harga pada Invoice/PO tidak lagi mengubah angka tidak valid secara diam-diam; validasi browser dan backend menolaknya.
- Tes historis disesuaikan dengan label, alur Invoice IN/OUT, nilai PO yang dihitung otomatis, dan navigasi aplikasi saat ini.

## Batas kesimpulan

**Seluruh skenario pengujian yang dijalankan lulus.** Hasil ini belum membuktikan semua fitur dalam proposal sudah tersedia atau sistem bebas kerentanan. BPJS, PPh 21, slip gaji, surat jalan khusus, dan retensi menyeluruh masih di luar cakupan implementasi saat ini. Token sesi masih digunakan pada URL unduhan; audit dependency terbaru belum selesai karena registry npm tidak dapat diakses. Build juga memperingatkan penggunaan `eval` dari `pdfjs-dist` dan ukuran bundle. Pengujian Firefox/WebKit, pemulihan backup penuh, audit penetrasi, dan UAT mentor belum dilakukan.
