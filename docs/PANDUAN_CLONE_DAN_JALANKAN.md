# Panduan Clone dan Menjalankan Project SuratPenawaran (Luma)

Panduan ini disiapkan agar project **SuratPenawaran** dapat di-clone dan langsung dijalankan di laptop/PC baru dari nol hingga aplikasi siap digunakan.

---

## 1. Prasyarat Software

Pastikan software berikut sudah terpasang di laptop:

1. **Git** — untuk clone repository.
2. **Node.js (v18 atau v20 LTS)** dan **npm** — cek dengan `node -v` dan `npm -v`.
3. **PostgreSQL** (misalnya PostgreSQL 15/16) — pastikan service PostgreSQL dalam keadaan **berjalan** (default port `5432`).

---

## 2. Clone Repository

> **Penting:** Perubahan terbaru berada di branch **`cleanup/audit-kode`** (bukan `main`). Gunakan opsi `-b cleanup/audit-kode` saat clone.

```powershell
git clone -b cleanup/audit-kode https://github.com/mrifkyananta-cmd/SuratPenawaran.git
cd SuratPenawaran
```

Jika sudah terlanjur clone tanpa `-b`, pindah branch dengan:
```powershell
git fetch origin
git checkout cleanup/audit-kode
```

---

## 3. Install Dependency & Generate Prisma Client

Jalankan perintah berikut dari folder root `SuratPenawaran`:

```powershell
npm ci
npm --prefix backend ci
npm --prefix backend run prisma:generate
```

---

## 4. Siapkan Database PostgreSQL

1. Buka **pgAdmin** atau terminal `psql`.
2. Buat database baru bernama **`surat_penawaran`**.
   Contoh via `psql`:
   ```sql
   CREATE DATABASE surat_penawaran;
   ```

---

## 5. Konfigurasi File `.env`

File `.env` tidak ikut masuk ke Git demi keamanan, sehingga perlu disalin dari file `.env.example`.

### Windows (PowerShell)
```powershell
Copy-Item .env.example .env
Copy-Item backend/.env.example backend/.env
```

### macOS / Linux (Bash)
```bash
cp .env.example .env
cp backend/.env.example backend/.env
```

### Pengaturan `backend/.env`
Buka `backend/.env` lalu sesuaikan minimal nilai berikut:

- `DATABASE_URL` — arahkan ke PostgreSQL lokal Anda:
  ```env
  DATABASE_URL="postgresql://postgres:PASSWORD_POSTGRES_ANDA@127.0.0.1:5432/surat_penawaran?schema=public"
  ```
- `AUTH_SECRET` — isi string acak minimal 32 karakter.
- `AUTH_ADMIN_USERNAME` & `AUTH_ADMIN_PASSWORD` — username dan password untuk login pertama kali sebagai **Admin** (password minimal 8 karakter). Akun ini otomatis dibuat di database saat server backend pertama kali dijalankan jika belum ada.
- `AUTH_STAFF_USERNAME` & `AUTH_STAFF_PASSWORD` *(opsional)* — akun operasional **Staff**.
- `PAYMENT_VERIFICATION_TOKEN` — secret untuk otorisasi dua lapis saat Admin memverifikasi pembayaran.
- `CORS_ORIGINS` — biarkan default `"http://localhost:5173,http://localhost:3000"`.

### Pengaturan `.env` (Root / Frontend)
Pastikan `.env` di root berisi:
```env
VITE_API_BASE_URL='http://localhost:3001'
```

---

## 6. Jalankan Migrasi Database

Masuk ke folder `backend` dan jalankan migrasi Prisma:

```powershell
cd backend
npx prisma migrate deploy
cd ..
```

*(Opsional)* Cek apakah koneksi database sudah berhasil:
```powershell
node --env-file=backend/.env backend/scripts/test-db-connection.cjs
```
Output yang diharapkan: `DB OK`.

---

## 7. Menjalankan Aplikasi (Backend & Frontend)

Buka **2 terminal terpisah** di folder root `SuratPenawaran`:

### Terminal 1 — Jalankan Backend (Port `3001`)
```powershell
npm --prefix backend run dev
```

### Terminal 2 — Jalankan Frontend (Port `5173`)
```powershell
npm run dev
```

---

## 8. Akses Aplikasi

1. Buka browser dan kunjungi **`http://localhost:5173/`**.
2. Login menggunakan `AUTH_ADMIN_USERNAME` dan `AUTH_ADMIN_PASSWORD` yang Anda isi di `backend/.env`.
3. Setelah masuk, menu **Dashboard**, **Surat**, **Quotation**, **PO**, **Invoice**, **Bukti Bayar**, dan **Manajemen Akun** siap digunakan.

---

## 9. Troubleshooting Singkat

- **`Can't reach database server at 127.0.0.1:5432`**  
  Pastikan service PostgreSQL sudah berjalan dan user/password/port di `DATABASE_URL` (`backend/.env`) sudah sesuai.
- **Error Prisma Client belum ter-generate**  
  Jalankan ulang `npm --prefix backend run prisma:generate`.
- **Port `3001` atau `5173` sudah dipakai aplikasi lain**  
  Tutup proses yang menggunakan port tersebut, atau ubah `PORT` di `backend/.env` (dan sesuaikan `VITE_API_BASE_URL` di `.env` serta `proxy` di `vite.config.ts` bila perlu).
- **Login gagal saat pertama kali jalan**  
  Pastikan `AUTH_ADMIN_USERNAME` dan `AUTH_ADMIN_PASSWORD` sudah diisi di `backend/.env` sebelum menyalakan backend, lalu restart backend (`npm --prefix backend run dev`).
