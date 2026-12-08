import { uat } from './uat-credentials'
import { test, expect, Page } from '@playwright/test'
import path from 'node:path'

const FIXTURES_DIR = path.resolve('tests/fixtures')
const API_BASE = (process.env.E2E_API_BASE_URL || 'http://localhost:3001') + '/api'

async function loginUI(page: Page, username: string, password: string) {
  await page.goto('/')
  const loginHeading = page.getByRole('heading', { name: 'Masuk ke SKS' })
  if (!(await loginHeading.isVisible({ timeout: 4000 }).catch(() => false))) {
    await page.evaluate(() => localStorage.removeItem('luma-auth-session'))
    await page.goto('/')
  }
  await expect(loginHeading).toBeVisible({ timeout: 15000 })
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('form', { name: 'Formulir login' }).getByRole('button', { name: 'Masuk' }).click()
  await expect(page.locator('.swal2-modal')).toContainText('Berhasil masuk', { timeout: 10000 })
  await page.locator('.swal2-confirm').click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible({ timeout: 10000 })
}

async function apiLogin(username: string, password: string): Promise<string> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  const body = (await res.json()) as { token: string }
  return body.token
}

test.describe('Pengujian Fitur Proposal Mentor — LETRIFKY E2E', () => {
  test.describe.configure({ mode: 'serial' })
  test('Quotation In/Out, PO In/Out, Invoice In/Out, Penomoran Otomatis, Perhitungan, Ekspor Multiformat, Library, Filter, Riwayat Perubahan, RBAC, dan UI/UX Utuh', async ({
    page,
  }) => {
    test.setTimeout(240000)

    const nonce = Date.now().toString().slice(-6)
    const createdQuotations: string[] = []
    const createdPOs: string[] = []
    const createdInvoices: string[] = []
    const createdLibraryDocs: string[] = []
    const createdParties: string[] = []
    const createdPriceItems: string[] = []

    const adminToken = await apiLogin(uat.adminUsername, uat.adminPassword)
    const staffToken = await apiLogin(uat.staffUsername, uat.staffPassword)
    const authHeader = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' })

    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await loginUI(page, uat.adminUsername, uat.adminPassword)

      // 0. Konfirmasi navigasi sidebar dan tampilan awal
      for (const navLabel of ['Home', 'Quotation', 'PO', 'Invoice & Pembayaran']) {
        await expect(page.getByRole('link', { name: navLabel, exact: true }).first()).toBeVisible()
      }
      await expect(page.getByRole('link', { name: 'Bukti Bayar', exact: true })).toHaveCount(0)
      const rootOverflowHome = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
      expect(rootOverflowHome).toBe(false)

      // 1. Data Induk Terpusat (Pelanggan, Pemasok, Daftar Harga)
      await page.getByRole('button', { name: 'Data Induk' }).click()
      await expect(page.getByRole('heading', { name: 'Data Induk Terpusat' })).toBeVisible()
      const customerName = `PT Pelanggan Uji ${nonce}`
      const supplierName = `PT Pemasok Uji ${nonce}`
      const productName = `Paket Server Rak ${nonce}`

      await page.getByPlaceholder('Nama perusahaan / pihak').fill(customerName)
      await page.getByPlaceholder('Kota').fill('Jakarta')
      await page.getByRole('button', { name: 'Tambah Pihak' }).click()
      await expect(page.locator('.swal2-modal')).toContainText('Data pelanggan/pemasok disimpan')
      await page.locator('.swal2-confirm').click()

      await page.getByLabel('Jenis pihak').selectOption('SUPPLIER')
      await page.getByPlaceholder('Nama perusahaan / pihak').fill(supplierName)
      await page.getByPlaceholder('Kota').fill('Bandung')
      await page.getByRole('button', { name: 'Tambah Pihak' }).click()
      await expect(page.locator('.swal2-modal')).toContainText('Data pelanggan/pemasok disimpan')
      await page.locator('.swal2-confirm').click()

      await page.getByPlaceholder('Nama barang / jasa').fill(productName)
      await page.getByPlaceholder('Harga satuan').fill('2500000')
      await page.getByRole('button', { name: 'Tambah Harga' }).click()
      await expect(page.locator('.swal2-modal')).toContainText('Item daftar harga disimpan')
      await page.locator('.swal2-confirm').click()
      await page.getByLabel('Tutup data induk').click()

      const partiesRes = await fetch(`${API_BASE}/parties?search=${encodeURIComponent(nonce)}`, { headers: authHeader(adminToken) })
      for (const p of (await partiesRes.json()) as Array<{ id: string }>) createdParties.push(p.id)
      const pricesRes = await fetch(`${API_BASE}/price-items?search=${encodeURIComponent(nonce)}`, { headers: authHeader(adminToken) })
      for (const pr of (await pricesRes.json()) as Array<{ id: string }>) createdPriceItems.push(pr.id)

      // 2. Quotation Out (penomoran otomatis + template) & Quotation In
      await page.goto('/quotation/surat-penawaran')
      await expect(page.getByRole('heading', { name: 'Surat Penawaran' })).toBeVisible()
      const autoQuoteInput = page.getByLabel(/Nomor penawaran/i)
      await expect(autoQuoteInput).toHaveValue(/^QT-OUT-\d{6}-\d{4}$/, { timeout: 10000 })
      const quoteOutNumber = await autoQuoteInput.inputValue()

      await page.getByLabel(/Nama atau perusahaan tujuan/i).fill(customerName)
      await page.getByLabel('Deskripsi produk 1').fill(productName)
      await page.locator('#btn-save-document').click()
      await expect(page.locator('.swal2-modal')).toContainText('tersimpan', { timeout: 10000 })
      await page.locator('.swal2-confirm').click()

      // Buat Quotation In melalui API & verifikasi muncul serta dapat difilter di UI Quotation
      const quoteInNumber = `QT-SUP-${nonce}`
      const qInRes = await fetch(`${API_BASE}/quotations`, {
        method: 'POST',
        headers: authHeader(adminToken),
        body: JSON.stringify({
          direction: 'IN',
          number: quoteInNumber,
          recipient: supplierName,
          date: '2026-11-13',
          type: 'Barang',
          status: 'Approved',
          items: [{ description: productName, quantity: 2, unit: 'unit', unitPrice: 2500000, discount: 100000, taxRate: 11 }],
        }),
      })
      expect(qInRes.status).toBe(201)
      const qInBody = (await qInRes.json()) as { id: string }
      createdQuotations.push(qInBody.id)

      const allQuotesRes = await fetch(`${API_BASE}/quotations`, { headers: authHeader(adminToken) })
      const allQuotes = (await allQuotesRes.json()) as Array<{ id: string; number: string }>
      const qOutFound = allQuotes.find((q) => q.number === quoteOutNumber)
      if (qOutFound) createdQuotations.push(qOutFound.id)

      // Cek penomoran tidak duplikat (409 jika nomor sama dipakai ulang)
      const dupQuoteRes = await fetch(`${API_BASE}/quotations`, {
        method: 'POST',
        headers: authHeader(adminToken),
        body: JSON.stringify({
          direction: 'IN',
          number: quoteInNumber,
          recipient: supplierName,
          date: '2026-11-13',
          items: [{ description: 'Item', quantity: 1, unit: 'pcs', unitPrice: 1000 }],
        }),
      })
      expect(dupQuoteRes.status).toBe(409)

      await page.goto('/quotation')
      await page.getByLabel('Filter arah quotation').selectOption('IN')
      await expect(page.getByText(quoteInNumber, { exact: true }).first()).toBeVisible()
      await page.getByLabel('Filter arah quotation').selectOption('OUT')
      await expect(page.getByText(quoteOutNumber, { exact: true }).first()).toBeVisible()
      await page.getByLabel('Filter arah quotation').selectOption('')

      // 3. Purchase Order In & Out + Relasi Quotation + Lampiran Faktur Pajak + Ekspor
      await page.goto('/po')
      await expect(page.getByRole('heading', { name: 'Purchase Order' })).toBeVisible()

      // PO Out (nomor otomatis)
      await page.getByRole('button', { name: 'PO Out', exact: true }).click()
      const poOutNumberInput = page.getByLabel(/Nomor PO/i)
      await expect(poOutNumberInput).toHaveValue(/^PO-OUT-\d{6}-\d{4}$/)
      const poOutNumber = await poOutNumberInput.inputValue()
      await page.locator('input[list="po-party-options"]').fill(supplierName)
      await page.getByLabel('Nilai PO (opsional)').fill('5440000')
      await page.getByRole('button', { name: 'Simpan PO' }).click()
      await expect(page.locator('.swal2-modal')).toContainText('PO berhasil dicatat')
      await page.locator('.swal2-confirm').click()

      // PO In (dari customer, terhubung ke Quotation Out + lampiran pendukung)
      await page.getByRole('button', { name: /PO In \/ Quick In/i }).click()
      const poInNumber = `PO-CUST-${nonce}`
      await page.getByLabel(/Nomor PO atau SPK \(dari customer\)/i).fill(poInNumber)
      if (qOutFound) {
        await page.getByLabel(/Quotation asal/i).selectOption(qOutFound.id)
      } else {
        await page.locator('input[list="po-party-options"]').fill(customerName)
      }
      await page.locator('input[type="file"]').setInputFiles(path.join(FIXTURES_DIR, 'template-penawaran.pdf'))
      await page.getByRole('button', { name: 'Simpan PO' }).click()
      await expect(page.locator('.swal2-modal')).toContainText('PO berhasil dicatat')
      await page.locator('.swal2-confirm').click()

      const posRes = await fetch(`${API_BASE}/purchase-orders?search=${encodeURIComponent(poInNumber)}`, { headers: authHeader(adminToken) })
      for (const po of (await posRes.json()) as Array<{ id: string }>) createdPOs.push(po.id)
      const posOutRes = await fetch(`${API_BASE}/purchase-orders?search=${encodeURIComponent(poOutNumber)}`, { headers: authHeader(adminToken) })
      for (const po of (await posOutRes.json()) as Array<{ id: string }>) createdPOs.push(po.id)

      await page.getByLabel('Filter jenis PO').selectOption('OUT')
      await expect(page.getByText(poOutNumber)).toBeVisible()
      await page.getByLabel('Filter jenis PO').selectOption('IN')
      await expect(page.getByText(poInNumber)).toBeVisible()

      // Detail PO -> verifikasi lampiran, Dokumen Lainnya (Faktur Pajak, dll), Riwayat Perubahan, dan Ekspor PDF
      const poRow = page.locator('tbody tr', { hasText: poInNumber })
      await poRow.getByRole('button', { name: /Detail/i }).click()
      await expect(page.getByText('template-penawaran.pdf')).toBeVisible()
      await expect(page.getByRole('heading', { name: /Dokumen Lainnya/ })).toBeVisible()
      await expect(page.getByTestId('audit-entry').first()).toBeVisible()
      await expect(page.getByRole('button', { name: /Unduh PO (PDF|DOCX|XLSX)/ })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'template-penawaran.pdf' })).toHaveAttribute('href', /uploads/)
      await page.getByRole('button', { name: 'Tutup', exact: true }).click()

      // 4. Invoice Out & Invoice In + Perhitungan Otomatis + Riwayat Perubahan + Ekspor Multiformat
      await page.goto('/invoice')
      await expect(page.getByRole('heading', { name: 'Invoice' })).toBeVisible()
      await page.getByRole('button', { name: 'Buat Invoice' }).click()
      const invOutNumInput = page.getByLabel(/Nomor Invoice/i)
      await expect(invOutNumInput).toHaveValue(/^INV-OUT-\d{6}-\d{4}$/)
      const invOutNumber = await invOutNumInput.inputValue()

      await page.locator('input[list="invoice-party-options"]').fill(customerName)
      // Pilih produk dari daftar harga -> otomatis mengisi harga 2.500.000 dan pajak 11%
      await page.locator('input[list="invoice-price-options"]').first().fill(productName)
      await page.getByLabel('Jumlah').first().fill('2')
      await page.getByLabel('Diskon').first().fill('500000')
      await page.getByLabel('Pajak (%)').first().fill('11')
      // Subtotal = 2 * 2.500.000 - 500.000 = 4.500.000; PPN 11% = 495.000; Total = 4.995.000
      await expect(page.getByText(/4\.995\.000/).first()).toBeVisible()
      await page.getByRole('button', { name: /Simpan Draft/i }).click()
      await expect(page.locator('.swal2-modal')).toContainText('Draft invoice berhasil dibuat')
      await page.locator('.swal2-confirm').click()

      // Detail Invoice terbuka otomatis: periksa perhitungan, Dokumen Lainnya (Faktur Pajak, SPK, atau lainnya), riwayat perubahan, dan ekspor PDF/DOCX/XLSX
      await expect(page.getByRole('heading', { name: 'Detail Invoice' })).toBeVisible()
      await expect(page.getByRole('heading', { name: /Dokumen Lainnya/ })).toBeVisible()
      await expect(page.getByTestId('audit-entry').first()).toBeVisible()
      for (const fmt of ['PDF', 'DOCX', 'XLSX']) {
        const [dl] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: `Unduh invoice ${fmt}` }).click(),
        ])
        expect(dl.suggestedFilename().toLowerCase()).toContain(`.${fmt.toLowerCase()}`)
      }
      await page.getByRole('button', { name: 'Tutup', exact: true }).click()

      // Buat Invoice In (tagihan dari pemasok)
      const invInNumber = `INV-IN-${nonce}`
      const invInRes = await fetch(`${API_BASE}/invoices`, {
        method: 'POST',
        headers: authHeader(adminToken),
        body: JSON.stringify({
          direction: 'IN',
          number: invInNumber,
          customerName: supplierName,
          issueDate: '2026-11-13',
          dueDate: '2026-12-13',
          items: [{ description: productName, quantity: 1, unit: 'unit', unitPrice: 2500000, discount: 0, taxRate: 11 }],
        }),
      })
      expect(invInRes.status).toBe(201)
      createdInvoices.push(((await invInRes.json()) as { id: string }).id)

      const invOutListRes = await fetch(`${API_BASE}/invoices?search=${encodeURIComponent(invOutNumber)}`, { headers: authHeader(adminToken) })
      for (const inv of (await invOutListRes.json()) as Array<{ id: string }>) createdInvoices.push(inv.id)

      await page.getByLabel('Filter jenis invoice').selectOption('IN')
      await expect(page.getByText(invInNumber)).toBeVisible()
      await page.getByLabel('Filter jenis invoice').selectOption('OUT')
      await expect(page.getByText(invOutNumber)).toBeVisible()

      // 5. Library Dokumen Penjualan Terpusat + Dokumen Lainnya (Faktur Pajak / SPK) + Hak Akses (RBAC)
      await page.goto('/')
      const librarySection = page.getByRole('region', { name: 'Library Dokumen Penjualan' })
      await expect(librarySection).toBeVisible()

      await librarySection.getByRole('button', { name: 'Unggah Dokumen Lainnya' }).click()
      const fpTitle = `Faktur Pajak ${nonce}`
      await librarySection.getByLabel(/Kategori Dokumen/).selectOption('FAKTUR_PAJAK')
      await librarySection.getByLabel(/Arah Dokumen/).selectOption('OUT')
      await librarySection.getByLabel('Judul Dokumen').fill(fpTitle)
      await librarySection.getByLabel('Nomor Dokumen').fill(`010.000-${nonce}`)
      await librarySection.getByLabel('Pelanggan / Pemasok').fill(customerName)
      await librarySection.getByLabel('Tag (pisahkan koma)').fill(`pajak, ${nonce}`)
      await librarySection.getByLabel(/Batasi akses dokumen ini/i).check()
      await librarySection.getByLabel(/File \(PDF\/DOCX/i).setInputFiles(path.join(FIXTURES_DIR, 'template-penawaran.pdf'))
      await librarySection.getByRole('button', { name: 'Simpan ke Library' }).click()
      await expect(page.locator('.swal2-modal')).toContainText('Dokumen berhasil disimpan di Library')
      await page.locator('.swal2-confirm').click()

      // Cari di Library menggunakan kata kunci unik
      await librarySection.getByPlaceholder(/Cari nomor, pihak terkait/i).fill(nonce)
      await expect(librarySection.getByText(fpTitle)).toBeVisible()

      const libResAdmin = await fetch(`${API_BASE}/library?q=${encodeURIComponent(nonce)}`, { headers: authHeader(adminToken) })
      const libBodyAdmin = (await libResAdmin.json()) as { items: Array<{ id: string; source: string; title: string }> }
      for (const item of libBodyAdmin.items.filter((i) => i.source === 'upload')) createdLibraryDocs.push(item.id)
      expect(libBodyAdmin.items.some((i) => i.title === fpTitle)).toBe(true)

      // Verifikasi RBAC: STAFF tidak dapat melihat dokumen rahasia di Library dan tidak dapat menghapus Quotation
      const libResStaff = await fetch(`${API_BASE}/library?q=${encodeURIComponent(nonce)}`, { headers: authHeader(staffToken) })
      const libBodyStaff = (await libResStaff.json()) as { items: Array<{ title: string }> }
      expect(libBodyStaff.items.some((i) => i.title === fpTitle)).toBe(false)

      const staffDelQuote = await fetch(`${API_BASE}/quotations/${qInBody.id}`, {
        method: 'DELETE',
        headers: authHeader(staffToken),
      })
      expect(staffDelQuote.status).toBe(403)

      // 6. Verifikasi Versi & Riwayat (lihat & pulihkan versi lama) serta Aturan Perhitungan
      const patchQRes = await fetch(`${API_BASE}/quotations/${qInBody.id}/status`, {
        method: 'PATCH',
        headers: authHeader(adminToken),
        body: JSON.stringify({ status: 'Revised' }),
      })
      expect(patchQRes.status).toBe(200)
      await page.waitForTimeout(400)
      const logsRes = await fetch(`${API_BASE}/audit-logs?entityId=${encodeURIComponent(qInBody.id)}`, {
        headers: authHeader(adminToken),
      })
      const logs = (await logsRes.json()) as Array<{ id: string; action: string }>
      const statusLog = logs.find((l) => l.action === 'STATUS')
      expect(statusLog).toBeTruthy()
      if (statusLog) {
        const restoreRes = await fetch(`${API_BASE}/audit-logs/${statusLog.id}/restore`, {
          method: 'POST',
          headers: authHeader(adminToken),
          body: '{}',
        })
        expect(restoreRes.status).toBe(200)
        const restored = (await restoreRes.json()) as { status: string }
        expect(restored.status).toBe('Approved')
      }

      const rulesRes = await fetch(`${API_BASE}/calculation-rules`, { headers: authHeader(adminToken) })
      expect(rulesRes.status).toBe(200)
      const rules = (await rulesRes.json()) as { defaultTaxRate: number }
      expect(rules.defaultTaxRate).toBeGreaterThanOrEqual(0)
    } finally {
      // Cleanup seluruh data pengujian agar database produksi tetap bersih
      for (const id of createdLibraryDocs) {
        await fetch(`${API_BASE}/library/${id}`, { method: 'DELETE', headers: authHeader(adminToken) }).catch(() => {})
      }
      for (const id of createdInvoices) {
        await fetch(`${API_BASE}/invoices/${id}`, { method: 'DELETE', headers: authHeader(adminToken) }).catch(() => {})
      }
      for (const id of createdPOs) {
        await fetch(`${API_BASE}/purchase-orders/${id}`, { method: 'DELETE', headers: authHeader(adminToken) }).catch(() => {})
      }
      for (const id of createdQuotations) {
        await fetch(`${API_BASE}/quotations/${id}`, { method: 'DELETE', headers: authHeader(adminToken) }).catch(() => {})
      }
      for (const id of createdParties) {
        await fetch(`${API_BASE}/parties/${id}`, { method: 'DELETE', headers: authHeader(adminToken) }).catch(() => {})
      }
      const leftoverPartiesRes = await fetch(`${API_BASE}/parties?search=${encodeURIComponent(nonce)}`, {
        headers: authHeader(adminToken),
      }).catch(() => null)
      if (leftoverPartiesRes?.ok) {
        const leftoverParties = (await leftoverPartiesRes.json()) as Array<{ id: string }>
        for (const p of leftoverParties) {
          await fetch(`${API_BASE}/parties/${p.id}`, { method: 'DELETE', headers: authHeader(adminToken) }).catch(() => {})
        }
      }
      for (const id of createdPriceItems) {
        await fetch(`${API_BASE}/price-items/${id}`, { method: 'DELETE', headers: authHeader(adminToken) }).catch(() => {})
      }
    }
  })

  test('Menu Invoice & Pembayaran: Tab 1 (Invoice), Tab 2 (Bukti Pembayaran), Upload Bukti, Verifikasi Saldo, Riwayat Pembayaran, dan Pencegahan Duplikat/Lebih Bayar', async ({
    page,
  }) => {
    test.setTimeout(180000)

    const nonce = Date.now().toString().slice(-6)
    const createdInvoices: string[] = []
    const createdPayments: string[] = []
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    const adminToken = await apiLogin(uat.adminUsername, uat.adminPassword)
    const authHeader = (token: string) => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' })

    // Rekam ID invoice & pembayaran awal (di luar data uji sementara) untuk memastikan data lama tetap tersedia
    const initialInvoicesRes = await fetch(`${API_BASE}/invoices`, { headers: authHeader(adminToken) })
    const initialInvoices = ((await initialInvoicesRes.json()) as Array<{ id: string; customerName: string }>).filter(
      (i) => !i.customerName.startsWith('PT Pelanggan Uji ') && !i.customerName.startsWith('PT Pemasok Uji ') && !i.customerName.startsWith('PT Integrasi Bayar '),
    )
    const initialPaymentsRes = await fetch(`${API_BASE}/payments`, { headers: authHeader(adminToken) })
    const initialPayments = ((await initialPaymentsRes.json()) as Array<{ id: string; reference: string | null }>).filter(
      (p) => !p.reference?.startsWith('REF-1-'),
    )

    try {
      await page.setViewportSize({ width: 1440, height: 900 })
      await loginUI(page, uat.adminUsername, uat.adminPassword)

      // 1. Buka menu Invoice & Pembayaran dari sidebar dan pastikan menu Bukti Bayar mandiri sudah dihapus
      const mergedMenuLink = page.getByRole('link', { name: 'Invoice & Pembayaran', exact: true }).first()
      await expect(mergedMenuLink).toBeVisible()
      await expect(page.getByRole('link', { name: 'Bukti Bayar', exact: true })).toHaveCount(0)
      await mergedMenuLink.click()

      await expect(page.getByRole('heading', { name: 'Invoice & Pembayaran' })).toBeVisible()
      const tabInvoice = page.getByRole('tab', { name: 'Invoice', exact: true })
      const tabPayment = page.getByRole('tab', { name: 'Bukti Pembayaran', exact: true })
      await expect(tabInvoice).toHaveAttribute('aria-selected', 'true')
      await expect(tabPayment).toHaveAttribute('aria-selected', 'false')

      // Pastikan kedua tab dapat dibuka dengan lancar
      await tabPayment.click()
      await expect(tabPayment).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByPlaceholder('Cari referensi, invoice, atau pelanggan')).toBeVisible()
      await tabInvoice.click()
      await expect(tabInvoice).toHaveAttribute('aria-selected', 'true')

      // 2. Buat Invoice baru di Tab 1 — Invoice dan terbitkan (Issued)
      const customerName = `PT Integrasi Bayar ${nonce}`
      await page.getByRole('button', { name: 'Buat Invoice' }).click()
      const invNumInput = page.getByLabel(/Nomor Invoice/i)
      await expect(invNumInput).toHaveValue(/^INV-OUT-\d{6}-\d{4}$/)
      const invNumber = await invNumInput.inputValue()

      await page.locator('input[list="invoice-party-options"]').fill(customerName)
      await page.locator('input[list="invoice-price-options"]').first().fill(`Jasa Instalasi ${nonce}`)
      await page.getByLabel('Jumlah').first().fill('1')
      await page.getByLabel('Harga Satuan').first().fill('2000000')
      await page.getByLabel('Diskon').first().fill('0')
      await page.getByLabel('Pajak (%)').first().fill('11')
      // Total = 2.000.000 + 220.000 = 2.220.000
      await expect(page.locator('form').getByText(/2\.220\.000/)).toBeVisible()
      await page.getByRole('button', { name: /Simpan Draft/i }).click()
      await expect(page.locator('.swal2-modal')).toContainText('Draft invoice berhasil dibuat')
      await page.locator('.swal2-confirm').click()

      const invSearchRes = await fetch(`${API_BASE}/invoices?search=${encodeURIComponent(invNumber)}`, { headers: authHeader(adminToken) })
      const invFoundList = (await invSearchRes.json()) as Array<{ id: string }>
      expect(invFoundList.length).toBeGreaterThan(0)
      const createdInvoiceId = invFoundList[0].id
      createdInvoices.push(createdInvoiceId)

      // Terbitkan Invoice agar dapat menerima pembayaran
      await expect(page.getByRole('heading', { name: 'Detail Invoice' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Riwayat Pembayaran Invoice' })).toContainText('Belum ada catatan pembayaran untuk invoice ini.')
      await page.getByRole('button', { name: 'Terbitkan', exact: true }).click()
      await expect(page.locator('.swal2-modal')).toContainText('Terbitkan invoice?')
      await page.locator('.swal2-confirm').click()
      await expect(page.locator('.swal2-modal')).toContainText('Invoice berhasil diterbitkan')
      await page.locator('.swal2-confirm').click()

      // 3. Klik "Catat Pembayaran" dari Detail Invoice -> berpindah ke Tab 2 (Bukti Pembayaran) & membuka form terhubung ke invoice
      await page.getByRole('button', { name: 'Catat Pembayaran' }).last().click()
      await expect(tabPayment).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('heading', { name: 'Catat Pembayaran' })).toBeVisible()

      // Cegah pembayaran melebihi sisa tagihan tanpa mekanisme persetujuan khusus
      await page.getByLabel('Nominal Pembayaran').fill('3000000')
      await page.getByRole('button', { name: 'Simpan Pending' }).click()
      await expect(page.locator('.swal2-modal')).toContainText('Nominal melebihi sisa tagihan')
      await page.locator('.swal2-confirm').click()

      // Catat pembayaran pertama (Rp 1.000.000) beserta upload bukti pembayaran
      const payRef1 = `REF-1-${nonce}`
      await page.getByLabel('Nominal Pembayaran').fill('1000000')
      await page.getByLabel('Metode').selectOption('Transfer Bank')
      await page.getByLabel('Referensi Transaksi (opsional)').fill(payRef1)
      await page.getByLabel('Keterangan (opsional)').fill('Pembayaran termin 1')
      await page.getByLabel('Bukti Pembayaran (opsional)').setInputFiles(path.join(FIXTURES_DIR, 'template-penawaran.pdf'))
      await page.getByRole('button', { name: 'Simpan Pending' }).click()
      await expect(page.locator('.swal2-modal')).toContainText('Pembayaran Pending berhasil dicatat')
      await page.locator('.swal2-confirm').click()

      const paySearchRes = await fetch(`${API_BASE}/payments?search=${encodeURIComponent(payRef1)}`, { headers: authHeader(adminToken) })
      const payFoundList = (await paySearchRes.json()) as Array<{ id: string }>
      expect(payFoundList.length).toBe(1)
      createdPayments.push(payFoundList[0].id)

      // Cegah pembayaran ganda dengan referensi yang sama pada invoice yang sama
      const dupPayRes = await fetch(`${API_BASE}/payments`, {
        method: 'POST',
        headers: authHeader(adminToken),
        body: JSON.stringify({
          invoiceId: createdInvoiceId,
          amount: '500000',
          paymentDate: '2026-11-13',
          method: 'Transfer Bank',
          reference: payRef1,
        }),
      })
      expect(dupPayRes.status).toBe(409)

      // 4. Pastikan pembayaran berstatus Pending (Menunggu Verifikasi) BELUM mengurangi sisa tagihan invoice
      await tabInvoice.click()
      const invRowBeforeVerify = page.locator('#panel-invoice tbody tr', { hasText: invNumber })
      await expect(invRowBeforeVerify).toContainText('Issued')
      await invRowBeforeVerify.getByRole('button', { name: /Detail/i }).click()
      const invoicePaymentHistorySection = page.getByRole('region', { name: 'Riwayat Pembayaran Invoice' })
      await expect(invoicePaymentHistorySection).toContainText(payRef1)
      await expect(invoicePaymentHistorySection).toContainText('Menunggu Verifikasi')
      await expect(invoicePaymentHistorySection).toContainText('template-penawaran.pdf')

      // Klik "Kelola" dari tabel Riwayat Pembayaran pada Detail Invoice untuk membuka Detail Pembayaran di Tab 2
      await invoicePaymentHistorySection.getByRole('button', { name: /Kelola/i }).click()
      await expect(tabPayment).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('heading', { name: 'Detail Pembayaran' })).toBeVisible()
      await expect(page.getByText('template-penawaran.pdf')).toBeVisible()

      // 5. Verifikasi pembayaran dan pastikan saldo serta status invoice diperbarui otomatis
      await page.getByRole('button', { name: 'Verifikasi', exact: true }).click()
      await expect(page.locator('.swal2-modal')).toContainText('Verifikasi pembayaran?')
      await page.locator('.swal2-confirm').click()
      await expect(page.locator('.swal2-modal')).toContainText('Kode verifikasi pembayaran')
      await page.locator('.swal2-input').fill(uat.paymentToken)
      await page.locator('.swal2-confirm').click()
      await expect(page.locator('.swal2-modal')).toContainText('Pembayaran berhasil diverifikasi')
      await page.locator('.swal2-confirm').click()

      // Riwayat Pembayaran di Detail Pembayaran tampil dengan benar
      await expect(page.getByRole('heading', { name: 'Riwayat Pembayaran' })).toBeVisible()
      await expect(page.getByText(/Menunggu Verifikasi → Terverifikasi/)).toBeVisible()
      await page.getByRole('button', { name: 'Tutup', exact: true }).click()

      // Periksa Tab 1 — Invoice: Dibayar menjadi Rp 1.000.000, Sisa menjadi Rp 1.220.000, Status menjadi Partially Paid
      await tabInvoice.click()
      const invRowAfterVerify = page.locator('#panel-invoice tbody tr', { hasText: invNumber })
      await expect(invRowAfterVerify).toContainText('Partially Paid')
      await expect(invRowAfterVerify).toContainText(/1\.000\.000/)
      await expect(invRowAfterVerify).toContainText(/1\.220\.000/)

      await invRowAfterVerify.getByRole('button', { name: /Detail/i }).click()
      await expect(page.getByRole('region', { name: 'Riwayat Pembayaran Invoice' })).toContainText('Terverifikasi')
      await page.getByRole('button', { name: 'Tutup', exact: true }).click()

      // 6. Pastikan kompatibilitas URL lama (/bukti-bayar) tetap berfungsi dan membuka Tab 2 — Bukti Pembayaran
      await page.goto('/bukti-bayar')
      await expect(page.getByRole('heading', { name: 'Invoice & Pembayaran' })).toBeVisible()
      await expect(page.getByRole('tab', { name: 'Bukti Pembayaran', exact: true })).toHaveAttribute('aria-selected', 'true')

      expect(pageErrors).toEqual([])
    } finally {
      // Batalkan pembayaran uji coba lalu hapus invoice uji coba agar data produksi tetap utuh
      for (const payId of createdPayments) {
        await fetch(`${API_BASE}/payments/${payId}/cancel`, {
          method: 'PATCH',
          headers: { ...authHeader(adminToken), 'x-payment-verification-token': uat.paymentToken },
          body: JSON.stringify({ reason: 'Cleanup E2E test' }),
        }).catch(() => {})
      }
      for (const invId of createdInvoices) {
        await fetch(`${API_BASE}/invoices/${invId}`, {
          method: 'DELETE',
          headers: authHeader(adminToken),
        }).catch(() => {})
      }

      // Pastikan seluruh data lama tetap tersedia
      const finalInvoicesRes = await fetch(`${API_BASE}/invoices`, { headers: authHeader(adminToken) })
      const finalInvoices = (await finalInvoicesRes.json()) as Array<{ id: string }>
      for (const prevInv of initialInvoices) {
        expect(finalInvoices.some((i) => i.id === prevInv.id)).toBe(true)
      }
      const finalPaymentsRes = await fetch(`${API_BASE}/payments`, { headers: authHeader(adminToken) })
      const finalPayments = (await finalPaymentsRes.json()) as Array<{ id: string }>
      for (const prevPay of initialPayments) {
        expect(finalPayments.some((p) => p.id === prevPay.id)).toBe(true)
      }
    }
  })
})
