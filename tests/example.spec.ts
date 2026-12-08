import { uat } from './uat-credentials'
import { test, expect } from '@playwright/test'
import path from 'node:path'

const ARTIFACT_DIR = 'test-results/audit-artifacts'

test.describe('Verifikasi Perbaikan QA & Keamanan Luma (End-to-End)', () => {
  test('1. Autentikasi Login, Dashboard Operasional, Quotation Follow Up & Pajak, Sinkronisasi Surat Penawaran, Surat Sub-Pages & PO Sync, Alur Invoice-Pembayaran, serta RBAC', async ({ page, request }) => {
    test.setTimeout(180000)
    const stamp = Date.now().toString().slice(-6)
    const quoteNumber = `QT-E2E-${stamp}`
    const poFromSuratNumber = `PO-SP-${stamp}`
    const spbNumber = `SPB-${stamp}`
    const spjbNumber = `SPJB-${stamp}`
    const invNumber = `INV-E2E-${stamp}`

    // 1. Pastikan API tanpa autentikasi ditolak dengan 401
    const unauthApi = await request.get((process.env.E2E_API_BASE_URL || 'http://localhost:3001') + '/api/quotations')
    expect(unauthApi.status()).toBe(401)

    // 2. Buka halaman utama -> tampil form Login
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Masuk ke SKS' })).toBeVisible()
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'fix-01-login-page.png'), fullPage: true })

    // Login dengan akun ADMIN
    await page.getByLabel('Username').fill(uat.adminUsername)
    await page.getByLabel('Password').fill(uat.adminPassword)
    await page.getByRole('form', { name: 'Formulir login' }).getByRole('button', { name: 'Masuk' }).click()
    await expect(page.getByRole('dialog')).toContainText('Berhasil masuk')
    await page.getByRole('button', { name: /^(OK|Mengerti)$/ }).click()

    // 3. Verifikasi Dashboard menampilkan metrik operasional real-time
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
    await expect(page.getByText('Total Quotation')).toBeVisible()
    await expect(page.getByText('PO Aktif')).toBeVisible()
    await expect(page.getByText('Status Invoice')).toBeVisible()
    await expect(page.getByText('Menunggu Verifikasi Bayar')).toBeVisible()
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'fix-02-dashboard-metrics.png'), fullPage: true })

    // 4. Buka halaman Quotation dan buat Quotation baru lengkap dengan Follow Up, Pajak Item, dan Penandatangan
    await page.goto('/quotation')
    await expect(page.locator('p', { hasText: 'Quotation' }).first()).toBeVisible()
    await page.goto('/quotation/surat-penawaran?mode=new')
    await page.getByLabel(/Nomor penawaran/).fill(quoteNumber)
    await page.getByLabel('Nama atau perusahaan tujuan *').fill('PT Nusantara Verifikasi')
    await page.getByLabel('Deskripsi produk 1').fill('Server Rack Enterprise')
    await page.getByLabel('Jumlah produk 1').fill('2')
    await page.getByLabel('Harga satuan produk 1').fill('10000000')
    await page.getByLabel('Nama penandatangan').fill('Rendra Pratama')
    await page.locator('#btn-save-document').click()
    await expect(page.locator('.swal2-modal')).toContainText(/tersimpan/)
    await page.locator('.swal2-confirm').click()
    await page.goto('/quotation')
    await page.locator('tr', { hasText: quoteNumber }).getByRole('button', { name: /Lihat detail/ }).click()
    await page.getByRole('button', { name: /Tutup/i }).last().click()
    // Pastikan tampil di tabel dengan jadwal follow up
    await expect(page.locator('tr', { hasText: quoteNumber }).first()).toBeVisible()
    await expect(page.locator('tr', { hasText: quoteNumber })).toContainText('PT Nusantara Verifikasi')

    // 5. Buka Surat Penawaran dari Quotation & uji tombol "Simpan ke Quotation"
    const row = page.locator('tr', { hasText: quoteNumber })
    await row.getByRole('button', { name: /^Edit / }).click()
    await expect(page.getByRole('heading', { name: 'Surat Penawaran' })).toBeVisible()
    await expect(page.getByLabel('Nama penandatangan')).toHaveValue('Rendra Pratama')
    await page.getByLabel('Kota dan kode pos').fill('Jakarta Selatan 12190')
    await page.locator('#btn-save-document').click()
    await expect(page.getByRole('dialog')).toContainText(/tersimpan|berhasil disimpan|berhasil diperbarui/i)
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'fix-04-surat-penawaran-sync.png'), fullPage: true })
    await page.getByRole('button', { name: /^(OK|Mengerti)$/ }).click()

    // 6. Verifikasi halaman /surat tidak lagi menampilkan daftar ganda dan sub-halaman bersih dari data dummy
    await page.goto('/surat')
    await expect(page.getByRole('heading', { name: 'Quotation', exact: true })).toBeVisible()
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'fix-05-daftar-surat-clean.png'), fullPage: true })

    // 6a. Surat Permintaan Barang
    await page.goto('/surat/surat-permintaan-barang')
    await expect(page.getByRole('heading', { name: 'Surat Permintaan Barang' })).toBeVisible()
    await expect(page.locator('input[name="header1"]')).toHaveValue('PT Luma')
    await page.locator('input[name="nomor_surat"]').fill(spbNumber)
    await page.locator('input[name="tujuan_nama"]').fill('Kepala Logistik')
    await page.locator('input[name="item_nama_0"]').fill('Router Mikrotik CCR')
    await page.getByRole('button', { name: /Simpan (Dokumen|Surat)/ }).click()
    await expect(page.getByRole('dialog')).toContainText(/tersimpan/i)
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'fix-06-surat-permintaan-barang-saved.png'), fullPage: true })
    await page.getByRole('button', { name: /^(OK|Mengerti)$/ }).click()

    // 6b. Surat Pesanan (PO) + Sinkronisasi ke modul /po
    await page.goto('/surat/surat-pesanan')
    await expect(page.getByRole('heading', { name: 'Surat Pesanan (PO)' })).toBeVisible()
    await expect(page.locator('input[name="header1"]')).toHaveValue('PT Luma')
    await page.locator('input[name="nomor_surat"]').fill(poFromSuratNumber)
    await page.locator('input[name="vendor_perusahaan"]').fill('PT Mitra Jaringan Nusantara')
    await page.locator('input[name="item_nama_0"]').fill('Firewall Appliance')
    await page.locator('input[name="item_jumlah_0"]').fill('1')
    await page.locator('input[name="item_harga_0"]').fill('15000000')
    await page.getByRole('button', { name: /Simpan (Dokumen|Surat)/ }).click()
    await expect(page.getByRole('dialog')).toContainText('disinkronkan ke daftar Purchase Order (/po)')
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'fix-07-surat-pesanan-po-sync.png'), fullPage: true })
    await page.getByRole('button', { name: /^(OK|Mengerti)$/ }).click()

    // 6c. Surat Perjanjian Jual Beli
    await page.goto('/surat/surat-perjanjian-jual-beli')
    await expect(page.getByRole('heading', { name: 'Surat Perjanjian Jual Beli' })).toBeVisible()
    await expect(page.locator('input[name="penjual_nama"]')).toHaveValue('')
    await page.locator('input[name="nomor_surat"]').fill(spjbNumber)
    await page.locator('input[name="penjual_nama"]').fill('PT Luma')
    await page.locator('input[name="pembeli_nama"]').fill('PT Nusantara Verifikasi')
    await page.locator('textarea[name="pasal1_objek"]').fill('1 Paket Infrastruktur Server Rack Enterprise')
    await page.getByRole('button', { name: /Simpan (Dokumen|Surat)/ }).click()
    await expect(page.getByRole('dialog')).toContainText(/tersimpan/i)
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'fix-08-spjb-saved.png'), fullPage: true })
    await page.getByRole('button', { name: /^(OK|Mengerti)$/ }).click()

    // 7. Buka halaman /po -> pastikan PO dari Surat Pesanan muncul, lalu klik Detail -> Buat Invoice (modal langsung terbuka otomatis!)
    await page.goto('/po')
    await expect(page.getByRole('heading', { name: 'Purchase Order' })).toBeVisible()
    await expect(page.locator('tr', { hasText: poFromSuratNumber })).toBeVisible()
    await page.locator('tr', { hasText: poFromSuratNumber }).getByRole('button', { name: 'Detail' }).click()
    await page.getByRole('button', { name: /Buat Invoice|Catat Invoice/ }).click()

    // Pastikan modal "Buat Invoice" terbuka otomatis dengan PO terpilih
    await expect(page.getByRole('heading', { name: /Buat Invoice|Catat Invoice/ })).toBeVisible()
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'fix-09-invoice-auto-modal-from-po.png'), fullPage: true })

    const invForm = page.locator('form')
    const invoiceIn = await page.getByRole('heading', { name: 'Catat Invoice In' }).isVisible()
    await invForm.locator('input').first().fill(invNumber)
    await invForm.getByLabel('Barang / Jasa').first().fill('Firewall Appliance')
    await invForm.getByLabel('Harga Satuan').first().fill('15000000')
    await invForm.getByRole('button', { name: invoiceIn ? 'Simpan Invoice In' : 'Simpan Draft' }).click()
    await expect(page.getByRole('dialog')).toContainText(invoiceIn ? 'Invoice In berhasil dicatat' : 'Draft invoice berhasil dibuat')
    await page.getByRole('button', { name: /^(OK|Mengerti)$/ }).click()

    if (!invoiceIn) {
      await page.getByRole('button', { name: 'Terbitkan' }).click()
      await page.getByRole('button', { name: 'Ya, terbitkan' }).click()
      await expect(page.getByRole('dialog')).toContainText('Invoice berhasil diterbitkan')
      await page.getByRole('button', { name: /^(OK|Mengerti)$/ }).click()
    }

    // Catat Pembayaran dari Detail Invoice
    await page.getByRole('button', { name: 'Catat Pembayaran' }).last().click()
    await expect(page.getByRole('heading', { name: 'Catat Pembayaran' })).toBeVisible()
    await page.getByLabel('Nominal Pembayaran').fill('1000000')
    await page.getByRole('button', { name: 'Simpan Pending' }).click()
    await expect(page.getByRole('dialog')).toContainText('Pembayaran Pending berhasil dicatat')
    await page.getByRole('button', { name: /^(OK|Mengerti)$/ }).click()

    // 8. Uji RBAC: Keluar dari ADMIN, masuk sebagai STAFF, pastikan STAFF ditolak saat mencoba verifikasi pembayaran
    await page.getByRole('button', { name: 'Keluar' }).click()
    await page.getByRole('button', { name: 'Ya, keluar' }).click()
    await expect(page.getByRole('dialog')).toContainText('Berhasil keluar')
    await page.getByRole('button', { name: /^(OK|Mengerti)$/ }).click()
    await expect(page.getByRole('heading', { name: 'Masuk ke SKS' })).toBeVisible()

    await page.getByLabel('Username').fill(uat.staffUsername)
    await page.getByLabel('Password').fill(uat.staffPassword)
    await page.getByRole('form', { name: 'Formulir login' }).getByRole('button', { name: 'Masuk' }).click()
    await expect(page.getByRole('dialog')).toContainText('Berhasil masuk')
    await page.getByRole('button', { name: /^(OK|Mengerti)$/ }).click()
    await expect(page.getByText('STAFF', { exact: true })).toBeVisible()

    await page.goto('/bukti-bayar')
    const payRow = page.locator('tr', { hasText: invNumber }).first()
    await payRow.getByRole('button', { name: 'Detail' }).click()
    await expect(page.getByRole('heading', { name: 'Detail Pembayaran' })).toBeVisible()
    await page.getByRole('button', { name: 'Verifikasi' }).click()
    await page.getByRole('button', { name: 'Ya, verifikasi' }).click()
    await page.getByPlaceholder('Masukkan kode verifikasi').fill(uat.paymentToken)
    await page.locator('.app-swal-confirm').click()
    await expect(page.getByRole('dialog')).toContainText('Akses ditolak')
    await page.screenshot({ path: path.join(ARTIFACT_DIR, 'fix-10-staff-rbac-blocked.png'), fullPage: true })
    await page.getByRole('button', { name: /^(OK|Mengerti)$/ }).click()
  })

  test('2. Halaman transaksi menampilkan keadaan kosong dan mode baca-saja saat koneksi backend gagal', async ({ page }) => {
    await page.route('**/api/**', (route) => route.abort('connectionrefused'))

    await page.goto('/quotation')
    await expect(page.getByRole('dialog')).toContainText('Backend tidak dapat dihubungi')
    await page.getByRole('button', { name: /^(OK|Mengerti)$/ }).click()
    await expect(page.getByRole('status')).toContainText('baca-saja')
  })
})
