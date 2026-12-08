# Panduan UAT & Naskah Presentasi Lengkap (Sesuai Proposal Mentor)

Tanggal Pengujian: 17 November 2026 | Target Presentasi UAT: 18 November 2026

---

## 1. Cara Menjalankan Server Demo Saat Presentasi

Jalankan perintah berikut dari folder proyek:
```powershell
node scripts/test-proposal.cjs --serve
```
Lalu buka **`http://127.0.0.1:4473`** di browser.
- **Database Demo:** `surat_proposal_audit_test` (terpisah dari database kerja).
- **Akun admin:** gunakan nilai E2E_USERNAME dan E2E_PASSWORD dari lingkungan demo.
- **Akun staf:** gunakan nilai E2E_STAFF_USERNAME dan E2E_STAFF_PASSWORD dari lingkungan demo.
- **Kode Verifikasi Pembayaran Admin:** `E2E_PAYMENT_TOKEN`

---

## 2. Kalimat Penyampaian Revisi Berdasarkan Proposal Mentor

Gunakan naskah ini di awal atau akhir presentasi untuk menjelaskan revisi yang telah Anda kerjakan sesuai proposal mentor:

### A. Kalimat Pembuka Revisi Proposal
> *"Selamat pagi/siang Bapak/Ibu dan Mentor. Pada sesi UAT hari ini, saya akan mempresentasikan sistem pembuatan dokumen dan administrasi penjualan PT Luma yang telah direvisi dan disesuaikan dengan dokumen Proposal Aplikasi Pembuatan Dokumen dari mentor. Fokus pengembangan tahap ini mencakup siklus penuh dokumen transaksi masuk dan keluar (In/Out), pengelolaan template dan Library terpusat, otomatisasi penomoran dan perhitungan pajak, pelacakan riwayat versi (audit trail), hingga kontrol hak akses (RBAC) dan penjadwalan backup otomatis."*

### B. Poin-Poin Revisi Sesuai Proposal Mentor (Beserta Kalimat Penjelasannya)

1. **Dukungan Dokumen Dua Arah: Quotation In/Out, PO In/Out, dan Invoice In/Out**
   > *"Sesuai arahan pada proposal bahwa perusahaan tidak hanya mengeluarkan dokumen ke pelanggan tetapi juga menerima dokumen dari pemasok (vendor), saya telah merevisi modul Quotation, Purchase Order (PO), dan Invoice agar mendukung dua arah transaksi, yaitu **OUT (dokumen keluar/penjualan)** dan **IN (dokumen masuk/pembelian)** lengkap dengan validasi silang agar relasi antar-dokumen tidak tertukar."*

2. **Penyatuan Menu Surat ke Menu Quotation & Katalog Template Kustom**
   > *"Untuk menyederhanakan navigasi, menu pembuatan surat kini terintegrasi di dalam menu Quotation melalui katalog template. Pengguna dapat memakai 4 template resmi bawaan (Surat Penawaran, Surat Permintaan Barang, Surat Pesanan, dan Surat Perjanjian Jual Beli) maupun mengunggah template kustom berformat `.docx` dan `.pdf`, termasuk pengisian placeholder Word (`.docx`) secara dinamis."*

3. **Penyatuan Menu Invoice & Bukti Pembayaran dalam Satu Menu Ber-Tab**
   > *"Menu Bukti Bayar yang sebelumnya terpisah di sidebar kini telah digabungkan ke dalam menu **Invoice & Pembayaran** menggunakan dua tab terstruktur: **Tab 1 (Invoice)** dan **Tab 2 (Bukti Pembayaran)**, serta tombol ganda Catat Pembayaran pada tab pembayaran telah dirapikan menjadi satu tombol utama di bagian atas agar antarmuka lebih bersih."*

4. **Data Induk Terpusat, Penomoran Otomatis per Periode, dan Aturan Perhitungan**
   > *"Sesuai kebutuhan efisiensi input di proposal, saya menambahkan **Data Induk Terpusat** untuk menyimpan daftar pelanggan, pemasok, daftar harga standar, serta pengaturan tarif PPN default dan masa retensi dokumen. Nomor dokumen untuk transaksi keluar (`QT-OUT`, `PO-OUT`, `INV-OUT`) kini dibuat otomatis berdasarkan jenis, arah, dan periode bulan berjalan."*

5. **Library Dokumen Penjualan Terpusat, Ekstraksi Teks Pencarian, & Arsip Permanen Invoice Terbit**
   > *"Di halaman Home kini tersedia **Library Dokumen Penjualan Terpusat** yang menghimpun seluruh Quotation, PO, Invoice, Bukti Pembayaran, serta dokumen pendukung tambahan seperti Faktur Pajak dan SPK. Sistem juga mengekstrak isi teks dari file PDF, Word, dan Excel yang diunggah agar bisa dicari berdasarkan isi dokumennya, serta secara otomatis membuat arsip PDF permanen yang terkunci saat sebuah Invoice diterbitkan."*

6. **Riwayat Perubahan (Audit Trail), Pemulihan Versi, Retensi, dan Backup Otomatis**
   > *"Untuk memenuhi aspek tata kelola dan keamanan data di proposal, setiap dokumen kini memiliki **Riwayat Perubahan (Audit History)** yang mencatat siapa yang mengubah data beserta fitur **Pulihkan Versi** untuk mengembalikan snapshot dokumen sebelumnya. Selain itu, dokumen memiliki perlindungan masa simpan (retensi) dan sistem dilengkapi penjadwalan **backup database & konfigurasi otomatis**."*

---

## 3. Panduan Langkah Penggunaan, Alur Keterhubungan Antar-Menu, Logika Sistem, dan Kalimat Presentasi per Fitur

### Menu 1: Login & Keamanan Autentikasi
- **Cara Menggunakan:**
  1. Buka aplikasi di browser, masukkan nama akun dan kata sandi admin demo.
  2. Klik tombol **Masuk**.
- **Mengapa Berjalan Seperti Ini (Logika Sistem):**
  Sistem memisahkan hak akses antara **Admin** (memiliki wewenang verifikasi pembayaran, hapus/pulihkan versi, kelola aturan & dokumen rahasia) dan **Staff** (input operasional harian). Sistem juga membatasi gagal login maksimal 10 kali dalam 15 menit untuk mencegah serangan *brute-force*, dan saat *Logout* token langsung dicabut di server.
- **Nyambung ke Menu Apa Saja:**
  Sesi dan peran pengguna (`ADMIN` / `STAFF`) yang aktif saat login akan menentukan tombol dan dokumen apa saja yang tampil di **Home (Library & Data Induk)**, **Quotation**, **PO**, serta **Invoice & Pembayaran**.
- **Kalimat Presentasi:**
  > *"Pertama, kita masuk melalui halaman Login. Di sini saya masuk sebagai Admin. Mengapa sistem membedakan akun Admin dan Staff? Karena dalam alur keuangan perusahaan, staf operasional boleh menginput draf dokumen dan bukti bayar, tetapi persetujuan sensitif seperti verifikasi pelunasan pembayaran, pengaturan pajak, dan akses dokumen rahasia harus dikendalikan oleh Admin."*

---

### Menu 2: Home — Dashboard Operasional, Data Induk Terpusat, & Library Dokumen
- **Cara Menggunakan:**
  1. **Kartu Ringkasan Dashboard:** Amati 4 kartu metrik di bagian atas (*Total Quotation, PO Aktif, Status Invoice, Menunggu Verifikasi Bayar*). Klik salah satu kartu untuk langsung menuju menu terkait.
  2. **Data Induk Terpusat:** Klik tombol **Data Induk**, pilih jenis pihak (*Pelanggan* atau *Pemasok*), isi nama & kota lalu klik **Tambah Pihak**. Isi juga nama barang/jasa & harga satuan pada **Daftar Harga Standar** lalu klik **Tambah Harga**. Di bagian bawah modal, Admin dapat mengatur **Tarif PPN Default (%)** dan **Masa Retensi Faktur Pajak (Tahun)**.
  3. **Library Dokumen Terpusat:** Gunakan kolom pencarian atau filter (*Kategori, Arah In/Out, Status, Rentang Tanggal*) untuk mencari dokumen. Klik **Unggah Dokumen Lainnya** untuk menyimpan dokumen pendukung seperti Faktur Pajak atau SPK (centang *Batasi akses dokumen ini* bila bersifat rahasia).
- **Mengapa Berjalan Seperti Ini (Logika Sistem):**
  - Dashboard membaca agregasi langsung dari database agar pimpinan dapat memantau dokumen yang butuh tindak lanjut (*follow-up*) atau pembayaran yang belum diverifikasi.
  - Data Induk dibuat terpusat agar pengguna tidak mengetik ulang nama perusahaan dan harga barang berulang kali yang rawan salah ketik (*typo*).
  - Library menggabungkan dokumen yang dibuat dari aplikasi dan file yang diunggah manual, serta melindungi dokumen berstatus retensi aktif agar tidak terhapus sebelum masa simpannya habis.
- **Nyambung ke Menu Apa Saja:**
  - Data Pelanggan, Pemasok, daftar harga, dan tarif PPN dari **Data Induk** otomatis muncul sebagai pilihan *auto-complete* di form **Quotation**, **PO**, dan **Invoice**.
  - Seluruh dokumen yang disimpan di **Quotation**, **PO**, **Invoice**, dan **Bukti Pembayaran** otomatis terdaftar dan bisa diunduh/dibuka dari **Library** di halaman Home, serta memperbarui angka di **Kartu Dashboard**.
- **Kalimat Presentasi:**
  > *"Setelah masuk, kita berada di halaman Home. Di bagian atas terdapat metrik operasional real-time yang langsung berubah setiap ada transaksi baru di menu Quotation, PO, maupun Invoice. Sebelum membuat transaksi, kita memiliki fitur Data Induk Terpusat untuk menyimpan master pelanggan, pemasok, harga barang, dan aturan PPN default. Mengapa dibuat seperti ini? Agar saat staf membuat Quotation, PO, atau Invoice, nama mitra dan harga barang otomatis terisi secara konsisten. Di bagian bawah juga terdapat Library Dokumen Terpusat yang menghimpun seluruh surat, transaksi, hingga Faktur Pajak dalam satu tempat."*

---

### Menu 3: Quotation — Membuat Quotation OUT, Quotation IN, Template Kustom, & Surat Pendukung
- **Cara Menggunakan:**
  1. Buka menu **Quotation** di sidebar, lalu klik tombol **Create New**.
  2. Pada modal **Pilih Template Surat**, pilih **Surat Penawaran** lalu klik **Gunakan Template** (atau klik **+ Tambah Template** jika ingin mengunggah file template `.docx`/`.pdf` milik perusahaan).
  3. **Membuat Quotation OUT (Penjualan ke Pelanggan):**
     - Pastikan **Jenis quotation** adalah `Quotation Out (penawaran kita)`. Nomor penawaran (`QT-OUT-YYYYMM-XXXX`) otomatis terisi.
     - Pilih nama pelanggan dari daftar, isi rincian barang/jasa, jumlah, harga satuan, diskon, dan pengaturan PPN (mode **Persentase** atau **Nominal Manual**).
     - Periksa tampilan surat pada panel **Pratinjau Dokumen** di sebelah kanan.
     - Klik **Simpan sebagai Draft** (jika masih konsep) atau **Simpan Surat** (untuk menyimpan sebagai Quotation disetujui).
  4. **Membuat Quotation IN (Penawaran dari Pemasok):**
     - Buat penawaran baru, ubah **Jenis quotation** menjadi `Quotation In (dari pemasok)`.
     - Nomor dikosongkan agar pengguna dapat mengetik nomor surat asli yang tertera pada dokumen pemasok, lalu pilih nama pemasok dan rincian harganya, kemudian klik **Simpan Surat**.
  5. **Membuat Surat Resmi Lainnya:**
     - Dari tombol **Create New**, pengguna juga dapat memilih **Surat Permintaan Barang**, **Surat Pesanan (PO)**, atau **Surat Perjanjian Jual Beli**.
- **Mengapa Berjalan Seperti Ini (Logika Sistem):**
  - Pada **Quotation OUT**, sistem memberi nomor urut otomatis karena surat tersebut diterbitkan oleh perusahaan kita. Sebaliknya, pada **Quotation IN**, nomor tidak di-generate otomatis karena kita harus mencatat nomor referensi asli dari surat penawaran vendor.
  - Sistem mendukung dua mode PPN (Persentase dan Nominal Manual) karena dalam praktik pengadaan terkadang ada pembulatan nilai pajak khusus dari kontrak/vendor.
- **Nyambung ke Menu Apa Saja:**
  - **Quotation OUT** yang disimpan akan muncul sebagai sumber referensi pada pembuatan **PO IN** di menu **PO** dan pembuatan **Invoice OUT** di menu **Invoice & Pembayaran**.
  - **Quotation IN** yang disimpan akan muncul sebagai sumber referensi pada pembuatan **PO OUT** di menu **PO** dan pembuatan **Invoice IN** di menu **Invoice & Pembayaran**.
  - Jika pengguna membuat **Surat Pesanan (PO)** dari katalog template dengan opsi sinkronisasi aktif, datanya langsung masuk ke tabel menu **PO**!
  - Semua Quotation & Surat otomatis tampil di **Library Home** dan menghitung metrik **Total Quotation** di Dashboard.
- **Kalimat Presentasi:**
  > *"Selanjutnya kita masuk ke menu Quotation. Saat klik Create New, sistem menampilkan katalog template surat resmi. Di sini saya mendemonstrasikan pembuatan satu kasus pengadaan terintegrasi yang memiliki dua sisi: pertama **Quotation OUT**, yaitu surat penawaran yang kita kirimkan kepada pelanggan dengan nomor urut otomatis perusahaan; kedua **Quotation IN**, yaitu penawaran harga yang kita terima dari pemasok dengan mencatat nomor surat dari pemasok tersebut. Setelah Quotation ini disimpan, datanya tidak berhenti di sini, melainkan langsung terhubung ke menu **PO**, menu **Invoice & Pembayaran**, serta **Library di halaman Home**."*

---

### Menu 4: PO (Purchase Order) — Mencatat PO IN & PO OUT yang Terhubung ke Quotation
- **Cara Menggunakan:**
  1. Buka menu **PO** di sidebar.
  2. **Mencatat PO IN (Pesanan Masuk dari Pelanggan):**
     - Klik tombol **PO In / Quick In**.
     - Pada dropdown **Quotation asal**, pilih **Quotation OUT** yang telah kita buat sebelumnya. Nama pelanggan akan otomatis terisi mengikuti Quotation tersebut.
     - Masukkan nomor PO atau SPK dari pelanggan, nilai PO, dan unggah file lampiran bukti PO pelanggan (PDF/Gambar), lalu klik **Simpan PO**.
  3. **Membuat PO OUT (Pesanan Pembelian ke Pemasok):**
     - Klik tombol **PO Out**. Nomor `PO-OUT-YYYYMM-XXXX` otomatis dibuat oleh sistem.
     - Pada dropdown **Quotation asal**, pilih **Quotation IN** dari pemasok. Nama pemasok otomatis terisi.
     - Isi nilai pesanan dan lampiran bila ada, lalu klik **Simpan PO**.
  4. Klik tombol **Detail** pada baris PO untuk melihat informasi lengkap, mengunggah dokumen pendukung tambahan (mis. Faktur Pajak/SPK), melihat **Riwayat Perubahan**, membuka lampiran asli untuk PO In atau mengunduh PDF/DOCX/XLSX untuk PO Out, atau langsung menekan tombol **Buat Invoice**.
- **Mengapa Berjalan Seperti Ini (Logika Sistem):**
  Logika bisnis pengadaan mengharuskan arah dokumen saling berpasangan secara terbalik antara kita dan mitra:
  - Penawaran keluar kita (**Quotation OUT**) dibalas oleh pelanggan dengan pesanan masuk (**PO IN**).
  - Penawaran masuk dari pemasok (**Quotation IN**) kita tindak lanjuti dengan mengeluarkan pesanan pembelian (**PO OUT**).
  Oleh karena itu, dropdown dan backend telah diprogram untuk menyaring dan menolak apabila pengguna mencoba menautkan arah yang salah (misalnya PO IN dihubungkan ke Quotation IN).
- **Nyambung ke Menu Apa Saja:**
  - Setiap PO yang ditautkan ke Quotation akan langsung memunculkan nomor PO tersebut pada kolom **Nomor PO Terkait** di halaman **Quotation**.
  - Dari modal Detail PO, tombol **Buat Invoice** akan langsung membawa pengguna ke menu **Invoice & Pembayaran** dengan form pembuatan Invoice yang sudah terisi otomatis oleh data PO dan item Quotation asalnya!
  - Status PO juga langsung memperbarui kartu **PO Aktif** dan **Library** di halaman **Home**.
- **Kalimat Presentasi:**
  > *"Setelah Quotation disetujui, alur berlanjut ke menu Purchase Order (PO). Untuk alur penjualan, ketika pelanggan mengirimkan pesanan, kita klik **PO In / Quick In** dan memilih **Quotation OUT** sebagai asalnya. Sedangkan untuk alur pembelian ke vendor, kita klik **PO Out** dan memilih **Quotation IN** dari vendor. Mengapa sistem memfilter pilihan Quotation seperti ini? Agar secara logika bisnis tidak mungkin terjadi kesalahan menautkan penawaran pelanggan ke pesanan vendor. Begitu PO disimpan, nomor PO ini langsung tercatat kembali pada detail Quotation asalnya, dan dari detail PO ini kita bisa langsung menekan tombol **Buat Invoice** untuk meneruskan data ke menu Invoice."*

---

### Menu 5: Invoice & Pembayaran (Tab 1: Invoice OUT & Invoice IN)
- **Cara Menggunakan:**
  1. Buka menu **Invoice & Pembayaran** (atau klik **Buat Invoice** dari Detail PO).
  2. **Membuat Invoice OUT (Tagihan ke Pelanggan):**
     - Pastikan **Jenis Invoice** adalah `Invoice Out (tagihan ke pelanggan)` dengan nomor otomatis `INV-OUT-...`.
     - Pilih **PO Asal** (`PO IN` pelanggan) atau **Quotation Asal** (`Quotation OUT`). Nama pelanggan dan seluruh rincian barang, harga, diskon, serta pajak (baik persen maupun nominal manual) otomatis ditarik ke formulir.
     - Tentukan **Tanggal Jatuh Tempo**, lalu klik **Simpan Draft**.
     - Pada modal **Detail Invoice** yang terbuka, periksa kembali angka subtotal, pajak, dan total, lalu klik tombol **Terbitkan** dan konfirmasi.
  3. **Membuat Invoice IN (Tagihan dari Pemasok):**
     - Klik **Buat Invoice**, ubah **Jenis Invoice** menjadi `Invoice In (tagihan dari pemasok)`.
     - Ketik nomor invoice dari pemasok, pilih **PO Asal** (`PO OUT` kita ke pemasok), tentukan jatuh tempo, klik **Simpan Draft**, lalu klik **Terbitkan**.
  4. Setelah terbit, gunakan tombol **PDF**, **DOCX**, atau **XLSX** di bagian bawah Detail Invoice untuk mengunduh dokumen tagihan.
- **Mengapa Berjalan Seperti Ini (Logika Sistem):**
  - Rincian item Invoice disimpan sebagai **snapshot independen** dari Quotation/PO. Mengapa? Karena dalam akuntansi, apabila di kemudian hari master harga atau dokumen penawaran diubah, nilai tagihan pada Invoice yang sudah dibuat tidak boleh ikut berubah sendiri.
  - Saat masih berstatus **Draft**, Invoice masih bisa diedit atau dipulihkan versinya. Namun begitu diklik **Terbitkan (`ISSUED`)**, sistem mengunci isi Invoice dan secara otomatis mencetak berkas **PDF Arsip Permanen** ke dalam **Library** (`systemManaged`) yang tidak dapat dihapus, demi kepatuhan audit keuangan.
- **Nyambung ke Menu Apa Saja:**
  - Terhubung langsung dengan **PO** dan **Quotation** asal.
  - Saat diterbitkan, otomatis mendaftarkan berkas PDF arsip resmi ke **Library Dokumen Terpusat** di menu **Home** dan memperbarui metrik **Status Invoice** di Dashboard.
  - Dari Detail Invoice yang sudah terbit (`ISSUED` / `PARTIALLY_PAID`), tombol **Catat Pembayaran** atau **Tambah Pembayaran** akan langsung menghubungkan Invoice ini ke **Tab 2: Bukti Pembayaran**.
- **Kalimat Presentasi:**
  > *"Dari PO yang sudah tercatat, kita masuk ke menu **Invoice & Pembayaran** pada **Tab 1 (Invoice)**. Ketika kita memilih PO IN pelanggan pada pembuatan **Invoice OUT**, atau memilih PO OUT pemasok pada **Invoice IN**, sistem secara otomatis menarik nama pihak beserta seluruh rincian barang, diskon, dan pajak dari Quotation terkait. Mengapa rincian item pada Invoice disimpan sebagai snapshot? Agar nilai tagihan yang sudah disepakati tetap terkunci secara akuntansi meskipun harga barang di masa depan berubah. Selain itu, ketika kita menekan tombol **Terbitkan**, sistem mengunci Invoice dan otomatis menyimpan PDF arsip resminya ke Library."*

---

### Menu 6: Invoice & Pembayaran (Tab 2: Bukti Pembayaran & Verifikasi Saldo)
- **Cara Menggunakan:**
  1. Dari modal **Detail Invoice** yang sudah terbit, klik tombol **Catat Pembayaran** (atau pindah ke tab **Bukti Pembayaran** lalu klik satu-satunya tombol biru **Catat Pembayaran** di kanan atas header).
  2. Pastikan Invoice terkait sudah terpilih, isi **Nominal Pembayaran**, pilih **Metode** (*Transfer Bank, Giro, Tunai, dll.*), isi **Referensi Transaksi**, dan unggah file **Bukti Pembayaran** (PDF/JPG/PNG).
  3. Klik **Simpan Pending**.
  4. Perhatikan bahwa saat status masih **Menunggu Verifikasi (Pending)**, sisa tagihan (*balance*) pada Invoice belum berkurang.
  5. Klik tombol **Detail** pada baris pembayaran tersebut, lalu klik tombol **Verifikasi**, konfirmasi, dan masukkan kode otorisasi Admin (`E2E_PAYMENT_TOKEN`).
- **Mengapa Berjalan Seperti Ini (Logika Sistem):**
  - **Pemisahan Pencatatan dan Verifikasi (Maker-Checker):** Pembayaran yang baru diinput berstatus `PENDING` dan belum memotong saldo Invoice. Mengapa? Karena bukti transfer harus diperiksa kebenarannya terlebih dahulu oleh Admin/Finance (menggunakan peran `ADMIN` dan kode verifikasi) sebelum diakui sebagai pelunasan sah.
  - **Pencegahan Pembayaran Ganda & Lebih Bayar (*Overpayment Guard*):** Sistem otomatis menolak jika nomor referensi yang sama diinput dua kali pada Invoice yang sama, dan menolak pembayaran reguler yang melebihi sisa tagihan.
  - Begitu diverifikasi, sistem menghitung ulang total terbayar dalam satu transaksi database (*row-level lock* untuk mencegah bentrok transaksi bersamaan): jika dibayar sebagian status Invoice menjadi **Partially Paid**, dan jika dibayar penuh sisa tagihan menjadi **Rp0** dengan status **Paid (Lunas)**.
- **Nyambung ke Menu Apa Saja:**
  - Mengubah secara otomatis nilai **Dibayar**, **Sisa Tagihan**, **Status Invoice (`PARTIALLY_PAID` / `PAID`)**, dan tabel **Riwayat Pembayaran** pada **Tab 1 (Invoice)**.
  - Memperbarui kartu **Menunggu Verifikasi Bayar** dan **Status Invoice** di **Dashboard Home**, serta menampilkan berkas bukti bayar di **Library Dokumen Terpusat**.
- **Kalimat Presentasi:**
  > *"Setelah Invoice diterbitkan, proses terakhir adalah pencatatan pelunasan pada **Tab 2 (Bukti Pembayaran)**—di mana tampilan tombol Catat Pembayaran juga sudah dirapikan menjadi satu tombol utama di bagian atas. Saat pembayaran dan file buktinya disimpan, statusnya adalah **Pending (Menunggu Verifikasi)** dan belum memotong sisa tagihan Invoice. Mengapa dirancang demikian? Untuk menerapkan prinsip kontrol internal: bukti bayar yang diinput staf harus diverifikasi terlebih dahulu oleh Admin menggunakan kode otorisasi, sekaligus mencegah nomor referensi ganda atau pembayaran melebihi tagihan. Begitu Admin menekan **Verifikasi**, saldo tagihan pada menu Invoice otomatis berkurang menjadi Rp0, status Invoice berubah menjadi **Paid (Lunas)**, dan angka di Dashboard Home langsung terbarui."*
