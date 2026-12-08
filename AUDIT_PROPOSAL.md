# Audit proposal aplikasi pembuatan dokumen

Sumber: `D:\Proposal_Aplikasi_Pembuatan_Dokumen.docx`, dibaca langsung dari DOCX pada 16 November 2026. Fokus penerimaan: tahap awal dokumen penjualan. SDM/penggajian, BPJS, PPh 21, integrasi akuntansi, aplikasi seluler native, dan tanda tangan tersertifikasi bukan kriteria penerimaan tahap awal.

Kesimpulan: aplikasi sudah menyediakan sebagian besar alur penjualan, tetapi **belum dapat dinyatakan memenuhi seluruh proposal**. Pengujian dan perbaikan di bawah tidak mengubah desain/layout/CSS. Workspace sebelumnya sudah memiliki banyak perubahan; perubahan tersebut dipertahankan.

## Kesesuaian

| Persyaratan | Hasil pemeriksaan |
| --- | --- |
| Quotation In/Out, PO In/Out, Invoice In/Out | Tersedia; diuji pada API dan browser dengan database khusus pengujian. |
| Template, pratinjau, penyimpanan dan membuka ulang surat | Tersedia; alur integrasi mencakup penawaran, permintaan barang, pesanan dan perjanjian jual beli, termasuk upload template. |
| Data induk pelanggan/pemasok/harga | Tersedia; CRUD dan pemakaian pada dokumen diuji. |
| Nomor otomatis per jenis/arah/periode | Tersedia; preview dan penyimpanan diuji. Bukti pengujian ini tidak mencakup beban tinggi untuk penomoran. |
| Perhitungan dan aturan tersimpan | Tersedia. Default dokumen baru, diskon dan mode pajak ekspor diperbaiki. |
| Ekspor PDF, DOCX, XLSX | Tersedia untuk dokumen penjualan utama; download diuji. Isi numerik PDF quotation memiliki tes regresi khusus. Kesetaraan seluruh isi/format setiap berkas ekspor belum diaudit menyeluruh. |
| Library terpusat dan upload dokumen pendamping | Tersedia untuk dokumen aplikasi dan file upload; filter, upload dan pembatasan dokumen rahasia diuji. |
| Pencarian | Nomor, metadata, tanggal, pihak, jenis, status, tag, teks/item dokumen aplikasi, serta ekstraksi isi teks file unggahan PDF, DOCX, dan XLSX (`searchText`) tersedia dan diuji. Hasil pindai gambar tetap memerlukan OCR eksternal. |
| Arsip dokumen terbit | Saat invoice diterbitkan (`ISSUED`), file PDF arsip terbit otomatis dibuat secara permanen di server (`uploads`) dan didaftarkan ke Library (`systemManaged: true`), dilindungi dari perubahan/penghapusan, serta digunakan saat mengunduh PDF invoice terbit. |
| Versi dan riwayat | Audit perubahan dan pemulihan versi tersedia, termasuk pemulihan penuh snapshot draft invoice (`_invoiceVersion`: rincian item, nilai total, tanggal, pihak, dan relasi PO/Quotation) dalam satu transaksi database. |
| Backup | Backup database/file dan konfigurasi perhitungan tersedia; penjadwalan backup berkala otomatis (`backup-scheduler.cjs`) berjalan saat backend aktif, menyimpan status terakhir (`backup-status.json`), mencegah eksekusi tumpang tindih, dan diuji. |
| Retensi | Library upload memiliki masa simpan dan perlindungan penghapusan. Pengaturan kini tetap berlaku setelah restart. **Retensi belum menjadi kebijakan menyeluruh pada semua endpoint penghapusan dokumen aplikasi/lampiran.** |
| Hak akses | Login, admin/staf, verifikasi pembayaran dan pembatasan file rahasia diuji. Akun Finance/HR tersedia di konfigurasi; matriks akses departemen lengkap dan skenario HR belum diuji. |
| Persetujuan | Opsional dalam proposal; status dokumen tersedia, alur approval bertingkat belum dinilai sebagai wajib. |

## Perbaikan

- `backend/modules/documents.cjs` & `backend/modules/document-content.cjs`: retensi dibaca dari konfigurasi tersimpan, penyimpanan konfigurasi memakai file sementara dan rename; audit tidak memotong nilai panjang; audit menggunakan hasil mutasi terkait agar perubahan cepat tidak tertukar; pemulihan dan catatan audit ditulis dalam satu transaksi; staf tidak dapat membaca/memulihkan riwayat library rahasia; nilai lama yang sudah terpotong ditolak untuk pemulihan; ekstraksi teks otomatis untuk PDF, DOCX, dan XLSX yang diunggah ke Library (`searchText`) serta pencantuman bukti pembayaran di Library.
- `backend/modules/billing.cjs` & `backend/modules/invoice-archive.cjs`: penerbitan invoice (`PATCH /api/invoices/:id/issue`) dikunci secara transaksi (`FOR UPDATE`), otomatis menghasilkan berkas PDF arsip permanen di server dan mendaftarkannya ke Library (`systemManaged: true`), menolak penghapusan/perubahan arsip maupun invoice terbit, menyediakan endpoint `/api/invoices/:id/archive`, serta menyimpan dan memulihkan versi lengkap draft invoice (`_invoiceVersion` beserta rincian item).
- `backend/scripts/backup.cjs` & `backend/modules/backup-scheduler.cjs`: backup menyertakan direktori pengaturan; deteksi otomatis `pg_dump` di Windows; validasi masa simpan backup; penjadwalan backup berkala otomatis saat server berjalan beserta pengujian unit (`backend/tests/backup-scheduler.test.cjs`).
- Form quotation/invoice: pengaturan tarif/masa berlaku default dipakai pada pembuatan baru; tidak mengganti desain formulir.
- Ekspor quotation dari daftar dan library: menerima mode `percent` maupun `percentage`, memperhitungkan diskon; ekspor library mempertahankan ketentuan surat yang tersimpan.
- Infrastruktur pengujian: endpoint backend dapat diarahkan ke database uji; screenshot berada dalam workspace; runner khusus dan reporter menyediakan hasil per skenario.

## Validasi dan batasannya

- `npm.cmd run build`: lulus.
- `npm.cmd run lint`: 0 error, 17 warning yang sudah ada (React hooks/fast refresh dan tipe pada tes lama).
- Suite browser final: **5/5 lulus, exit code 0 (1,2 menit)** pada Chromium: aturan admin, integrasi 16 langkah template/surat, penjualan In/Out + library + ekspor + RBAC + riwayat, invoice/pembayaran, dan pemeriksaan angka PDF. PDF regresi memuat pajak `539.000` dan total `5.439.000` untuk 2 × 2.500.000 dikurangi diskon 100.000 dengan pajak 11%.
- Backend integration: lulus, termasuk autentikasi/RBAC, file terlindungi, konfigurasi production, sinkronisasi surat/PO/quotation, invoice, pembayaran, verifikasi/pembatalan, pencegahan pembayaran berlebih, concurrency pembayaran, persistensi, serta regresi audit/retensi/kerahasiaan.
- Audit browser seluruh suite lama dijalankan: desktop/laptop/tablet/ponsel tidak memiliki overflow pada 10 halaman yang diperiksa. Sejumlah tes historis gagal karena masih mengasumsikan halaman `Daftar Surat`, modal quotation lama, atau warna lama; tampilan aplikasi tidak diubah untuk memenuhi asumsi tersebut. Salah satu pengujian library awal berjalan pada proses backend sebelum perbaikan selesai dimuat dan harus diulang.
- Runner browser awal mengalami masalah penghentian server di Windows; runner baru mengelola proses frontend/backend secara langsung. Hasil suite final disimpan oleh reporter per skenario di `tmp/proposal-test-results.json`.
- Backup database uji berhasil dibuat dengan PostgreSQL 17 `pg_dump`; `pg_restore --list` dapat membaca arsip. Ini bukan bukti restore penuh berhasil.
- Pengujian menggunakan database lokal `surat_proposal_audit_test`; tidak melakukan reset/migrasi database operasional. Upload sementara pengujian memakai direktori upload aplikasi dan nama UUID; berkas lama tidak dihapus.

## Menjalankan ulang

Memerlukan PostgreSQL lokal dari konfigurasi `backend/.env` dan izin membuat database uji. Runner tidak mencetak password database. Build/lint memakai `npm.cmd` agar tidak terhalang kebijakan eksekusi PowerShell.

```powershell
npm.cmd run build
npm.cmd run lint
node scripts/test-proposal.cjs --integration
node scripts/test-proposal.cjs tests/proposal-mentor-features.spec.ts tests/integrasi-quotation-surat.spec.ts tests/calculation-rules.spec.ts tests/quotation-export-values.spec.ts
node scripts/test-proposal.cjs --backup
```

Tanpa argumen, runner menjalankan semua tes Chromium, termasuk tes historis yang perlu disesuaikan dengan navigasi/desain sekarang. Firefox/WebKit belum diuji dalam audit ini.
