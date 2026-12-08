# React + TypeScript + Vite (Luma / Surat Penawaran)

> **Panduan lengkap clone hingga aplikasi berjalan:** lihat bagian di bawah atau buka [docs/PANDUAN_CLONE_DAN_JALANKAN.md](docs/PANDUAN_CLONE_DAN_JALANKAN.md).

## Panduan Cepat Clone & Menjalankan Project

### Prasyarat
- **Git**
- **Node.js** (disarankan v18 / v20 LTS) & **npm**
- **PostgreSQL** (berjalan lokal, default port `5432`)

### 1. Clone Repository (Gunakan Branch `cleanup/audit-kode`)
> **Penting:** Kode terbaru hasil audit dan perbaikan berada di branch **`cleanup/audit-kode`**. Pastikan clone langsung ke branch tersebut:

```powershell
git clone -b cleanup/audit-kode https://github.com/mrifkyananta-cmd/SuratPenawaran.git
cd SuratPenawaran
```

### 2. Install Dependency & Generate Prisma Client
```powershell
npm ci
npm --prefix backend ci
npm --prefix backend run prisma:generate
```

### 3. Siapkan Database PostgreSQL & File `.env`
1. Buat database PostgreSQL kosong bernama `surat_penawaran` (misalnya lewat pgAdmin atau `psql`).
2. Salin template environment untuk **frontend** dan **backend**:
   ```powershell
   Copy-Item .env.example .env
   Copy-Item backend/.env.example backend/.env
   ```
3. Edit `backend/.env` dan sesuaikan minimal variabel berikut:
   - `DATABASE_URL`: sesuaikan user, password, host, port, dan nama database PostgreSQL lokal, contoh:
     `DATABASE_URL="postgresql://postgres:password_anda@127.0.0.1:5432/surat_penawaran?schema=public"`
   - `AUTH_SECRET`: isi string acak minimal 32 karakter.
   - `AUTH_ADMIN_USERNAME` & `AUTH_ADMIN_PASSWORD`: username dan password akun Admin (minimal 8 karakter; akun otomatis dibuat di database saat backend pertama kali dijalankan).
   - `AUTH_STAFF_USERNAME` & `AUTH_STAFF_PASSWORD` *(opsional)*: akun Staf operasional.
   - `PAYMENT_VERIFICATION_TOKEN`: kata sandi/token rahasia untuk verifikasi pembayaran.
4. Pastikan `.env` di root berisi `VITE_API_BASE_URL='http://localhost:3001'`.

### 4. Jalankan Migrasi Database
```powershell
cd backend
npx prisma migrate deploy
cd ..
```
*(Opsional)* Uji koneksi database sebelum menjalankan server:
```powershell
node --env-file=backend/.env backend/scripts/test-db-connection.cjs
```
Jika berhasil, terminal akan menampilkan `DB OK`.

### 5. Jalankan Backend & Frontend (2 Terminal Terpisah)
- **Terminal 1 — Backend (`http://localhost:3001`):**
  ```powershell
  npm --prefix backend run dev
  ```
- **Terminal 2 — Frontend (`http://localhost:5173`):**
  ```powershell
  npm run dev
  ```

### 6. Buka Aplikasi di Browser
Buka **`http://localhost:5173/`** lalu login menggunakan `AUTH_ADMIN_USERNAME` dan `AUTH_ADMIN_PASSWORD` yang telah diatur di `backend/.env`.

---

## Menjalankan Luma dan membuat Surat Penawaran

Pasang Node.js dan npm, lalu jalankan di folder proyek:

```cmd
npm ci
npm run dev
```

Buka alamat lokal yang ditampilkan Vite (biasanya `http://localhost:3000/` atau `http://localhost:5173/`), masuk menggunakan akun yang telah dikonfigurasi di backend, lalu akses menu **Dashboard**, **Surat**, **Quotation**, **PO**, **Invoice**, atau **Bukti Bayar**.

**Cara pakai Surat Penawaran:** isi data penerima dan penawaran, isi **Tabel produk** (satu baris = satu produk; klik **Tambah baris** untuk produk berikutnya, baris kosong tidak ikut dicetak), lihat hasilnya langsung di panel **Pratinjau surat**, klik **Simpan ke Quotation** untuk menyinkronkan ke database PostgreSQL, atau unduh sebagai **Excel (.xlsx)**, **PDF**, atau **Word (.docx)**.

**Template = satu sumber kebenaran.** File `public/templates/surat-penawaran.xlsx` adalah acuan. Excel diisi langsung ke file itu (logo, format, rumus), sedangkan PDF, Word, dan pratinjau membaca teks tetapnya dari file yang sama.

**Jenis Surat Lainnya (`/surat`):**
- **Surat Permintaan Barang** (`/surat/surat-permintaan-barang`): Tersimpan di tabel `LetterDocument` (`/api/letter-documents?type=SURAT_PERMINTAAN_BARANG`) dan dapat dibuka ulang/diedit kapan saja.
- **Surat Pesanan (PO)** (`/surat/surat-pesanan`): Tersimpan di tabel `LetterDocument` (`SURAT_PESANAN`), dapat dimuat dari data `PurchaseOrder` (`/po`), dan dapat disinkronkan langsung ke daftar `PurchaseOrder` saat disimpan.
- **Surat Perjanjian Jual Beli** (`/surat/surat-perjanjian-jual-beli`): Tersimpan di tabel `LetterDocument` (`SURAT_PERJANJIAN_JUAL_BELI`).

---

## Konfigurasi Backend, Database, Keamanan, dan Pengujian

### 1. Instalasi Dependency & Prisma Client

Jalankan instalasi sesuai lockfile di root (frontend) dan folder `backend`:

```powershell
npm ci
npm --prefix backend ci
npm --prefix backend run prisma:generate
```

### 2. Konfigurasi Environment & Bootstrap Akun (Autentikasi / RBAC)

- **Frontend (`.env`)**: Salin `.env.example` ke `.env` dan sesuaikan `VITE_API_BASE_URL` (default pengembangan: `http://localhost:3001`). Untuk produksi, lihat `.env.production.example`.
- **Backend (`backend/.env`)**: Salin `backend/.env.example` ke `backend/.env` dan atur:
  - `DATABASE_URL`: URL koneksi PostgreSQL utama aplikasi.
  - `AUTH_SECRET`: Secret HMAC-SHA256 minimal 32 karakter untuk menandatangani token sesi autentikasi (`luma_session` HttpOnly cookie / Bearer token).
  - `AUTH_ADMIN_USERNAME` & `AUTH_ADMIN_PASSWORD`: Kredensial akun **Administrator (`ADMIN`)** (minimal panjang password 8 karakter). Role `ADMIN` memiliki akses penuh termasuk menghapus Quotation, menghapus dokumen surat/asset, serta memverifikasi dan membatalkan pembayaran terverifikasi.
  - `AUTH_STAFF_USERNAME` & `AUTH_STAFF_PASSWORD` (opsional): Kredensial akun **Staf Operasional (`STAFF`)**. Role `STAFF` dapat membuat dan memperbarui Quotation, PO, Invoice, Bukti Bayar (status `PENDING`), serta dokumen surat, tetapi tidak diizinkan menghapus Quotation atau memverifikasi pembayaran.
  - `PAYMENT_VERIFICATION_TOKEN`: Secret khusus otorisasi dua lapis saat `ADMIN` memverifikasi atau membatalkan pembayaran terverifikasi melalui dialog SweetAlert2 (tidak pernah diekspos ke frontend, log, atau respons API).
  - `CORS_ORIGINS`: Daftar origin frontend yang diizinkan (dipisahkan koma), wajib diisi saat `NODE_ENV=production`.
  - `BILLING_TEST_DATABASE_URL`: URL database PostgreSQL khusus pengujian yang namanya **wajib berakhiran `_test`** dan berbeda dari `DATABASE_URL`.

> **Catatan Mode Production (`NODE_ENV=production`):**
> Saat dijalankan dengan `NODE_ENV=production`, `backend/server.cjs` memvalidasi keberadaan dan kekuatan `CORS_ORIGINS`, `AUTH_SECRET` (>= 32 karakter), `AUTH_ADMIN_USERNAME`, `AUTH_ADMIN_PASSWORD` (>= 8 karakter, bukan password lemah), serta `PAYMENT_VERIFICATION_TOKEN`. Jika semuanya valid, server berjalan normal dalam mode production.

### 3. Proteksi File `/uploads`

Seluruh file di folder `backend/uploads` tidak lagi diekspos secara publik tanpa autentikasi:
- Permintaan ke `/uploads/:filename` wajib menyertakan sesi autentikasi yang valid (cookie `luma_session`, header `Authorization: Bearer`, atau query `?token=` dari sesi aktif).
- Backend memvalidasi nama file terhadap path traversal (`path.basename`), memeriksa keberadaan metadata file di database (`Asset`, `QuotationAttachment`, `PurchaseOrderAttachment`, atau `PaymentAttachment`), dan mengirimkan header keamanan `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`, serta `Content-Disposition: attachment`.

### 4. Migrasi Database

Periksa status migrasi dan terapkan migrasi menggunakan `migrate deploy` (jangan gunakan `migrate reset` pada database yang berisi data):

```powershell
cd backend
npx prisma validate
npx prisma migrate status
npx prisma migrate deploy
```

### 5. Menjalankan Pengujian

- **Frontend Lint & Build**:
  ```powershell
  npm run lint
  npm run build
  ```
- **Backend Integration Test** (menggunakan database khusus `*_test`):
  ```powershell
  cd backend
  $env:DATABASE_URL = "postgresql://USER:PASSWORD@127.0.0.1:5432/surat_penawaran_test?schema=public"
  npx prisma migrate deploy
  $env:BILLING_TEST_DATABASE_URL = "postgresql://USER:PASSWORD@127.0.0.1:5432/surat_penawaran_test?schema=public"
  npm test
  ```
- **End-to-End (Playwright)**:
  ```powershell
  npx playwright test --project=chromium
  ```

Untuk menjalankan Chromium pada database UAT lokal, gunakan `node scripts/test-proposal.cjs`. Runner menyiapkan identitas admin dan staf khusus pengujian serta kode verifikasi sementara. Untuk Playwright yang mengakses server uji yang sudah berjalan, sediakan `E2E_USERNAME`, `E2E_PASSWORD`, `E2E_STAFF_USERNAME`, `E2E_STAFF_PASSWORD`, dan `E2E_PAYMENT_TOKEN` yang sesuai dengan server tersebut.

Mode demo `node scripts/test-proposal.cjs --serve` memerlukan kata sandi admin, kata sandi staf, dan kode verifikasi UAT melalui variabel di atas. Nama akun demo bawaan adalah `uat-admin` dan `uat-staff`. Gunakan nilai khusus demo dari pengelola lingkungan uji. Simpan nilai tersebut di luar Git.
