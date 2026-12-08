import { uat } from './uat-credentials'
import { test, expect } from '@playwright/test'

const API_BASE = `${process.env.E2E_API_BASE_URL || 'http://localhost:3001'}/api`
const TEST_USERNAME = uat.adminUsername
const TEST_PASSWORD = uat.adminPassword

async function loginApi(request: Parameters<typeof test>[0] extends never ? never : any) {
  const res = await request.post(`${API_BASE}/auth/login`, {
    data: { username: TEST_USERNAME, password: TEST_PASSWORD },
  })
  expect(res.status()).toBe(200)
  const { token } = await res.json()
  return { Authorization: `Bearer ${token}` }
}

async function loginUi(page: any) {
  await page.goto('/')
  await page.getByLabel('Username').fill(TEST_USERNAME)
  await page.getByLabel('Password').fill(TEST_PASSWORD)
  await page.getByRole('form', { name: 'Formulir login' }).getByRole('button', { name: 'Masuk' }).click()
  await expect(page.locator('.swal2-modal')).toContainText('Berhasil masuk')
  await page.locator('.swal2-confirm').click()
}

test.describe('Revisi Flow Dokumen In/Out, Relasi, Angka & Info Quotation', () => {
  test('1. Perbedaan In vs Out pada Quotation, PO, dan Invoice + Kolom Info Quotation In', async ({ page, request }) => {
    test.setTimeout(120000)
    const headers = await loginApi(request)
    const tag = `FLOW-${Date.now()}`
    const quoteIds: string[] = []
    const poIds: string[] = []
    const invoiceIds: string[] = []

    try {
      await loginUi(page)

      // A. Quotation Out: memiliki Pratinjau surat, Pilih Template, dan tombol Ekspor; TIDAK memiliki kolom Info
      await page.goto('/quotation/surat-penawaran?mode=new&direction=OUT')
      await expect(page.getByRole('heading', { name: 'Pratinjau surat' })).toBeVisible()
      await expect(page.getByRole('button', { name: /Unduh PDF/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /Unduh Excel/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /Unduh Word/i })).toBeVisible()
      await expect(page.getByLabel('Info')).toHaveCount(0)

      // B. Quotation In: TIDAK memiliki Pratinjau surat dan tombol Ekspor; memiliki Lampiran Dokumen Asli & kolom Info
      await page.goto('/quotation/surat-penawaran?mode=new&direction=IN')
      await expect(page.getByRole('heading', { name: 'Lampiran Dokumen Asli' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Pratinjau surat' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /Unduh PDF/i })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /Unduh Excel/i })).toHaveCount(0)
      await expect(page.getByRole('button', { name: /Unduh Word/i })).toHaveCount(0)

      const infoField = page.getByLabel('Info')
      await expect(infoField).toBeVisible()

      await page.getByLabel(/Pemasok \/ pengirim penawaran/).fill(`Vendor ${tag}`)
      await page.getByLabel(/Nomor penawaran/).fill(`${tag}-QT-IN`)
      await infoField.fill(`Garansi resmi 12 bulan - ${tag}`)
      await page.getByLabel('Deskripsi produk 1').fill('Laptop Workstation')
      await page.getByLabel('Jumlah produk 1').fill('2')
      await page.getByLabel('Harga satuan produk 1').fill('10000000')
      await page.getByLabel('Diskon produk 1').fill('500000')
      await page.getByLabel('Lampiran Dokumen Asli Quotation In').setInputFiles({
        name: `${tag}-vendor.pdf`,
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF'),
      })

      await page.getByRole('button', { name: /Simpan Quotation In/i }).click()
      await expect(page.locator('.swal2-modal')).toContainText('tersimpan')
      await page.locator('.swal2-confirm').click()

      const savedUrl = new URL(page.url())
      const qtInId = savedUrl.searchParams.get('id')!
      expect(qtInId).toBeTruthy()
      quoteIds.push(qtInId)

      // Reopen Quotation In & verify Info persists, then edit Info
      await page.goto(`/quotation/surat-penawaran?id=${qtInId}&direction=IN`)
      await expect(page.getByLabel('Info')).toHaveValue(`Garansi resmi 12 bulan - ${tag}`)
      await page.getByLabel('Info').fill(`Garansi diperpanjang 24 bulan - ${tag}`)
      await page.getByRole('button', { name: /Simpan ke Quotation/i }).click()
      await expect(page.locator('.swal2-modal')).toContainText('berhasil diperbarui')
      await page.locator('.swal2-confirm').click()

      const qtCheck = await (await request.get(`${API_BASE}/quotations/${qtInId}`, { headers })).json()
      expect(qtCheck.info).toBe(`Garansi diperpanjang 24 bulan - ${tag}`)
      expect(qtCheck.attachments).toHaveLength(1)

      // Verify di daftar Quotation (/quotation): Quotation In tidak menampilkan menu Unduh resmi
      await page.goto('/quotation')
      await page.getByPlaceholder(/Cari nomor dokumen, penerima, atau perihal/i).fill(`${tag}-QT-IN`)
      await expect(page.getByRole('button', { name: `Detail ${tag}-QT-IN`, exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: `Unduh ${tag}-QT-IN` })).toHaveCount(0)

      // C. PO In vs PO Out export buttons
      const poInRes = await request.post(`${API_BASE}/purchase-orders`, {
        headers,
        data: { direction: 'IN', poNumber: `${tag}-PO-IN`, recipient: `Cust ${tag}`, date: '2026-12-01' },
      })
      expect(poInRes.status()).toBe(201)
      const poIn = await poInRes.json()
      poIds.push(poIn.id)

      const poOutRes = await request.post(`${API_BASE}/purchase-orders`, {
        headers,
        data: { direction: 'OUT', poNumber: `${tag}-PO-OUT`, recipient: `Vendor ${tag}`, date: '2026-12-01', quotationId: qtInId },
      })
      expect(poOutRes.status()).toBe(201)
      const poOut = await poOutRes.json()
      poIds.push(poOut.id)

      await page.goto('/po')
      await page.getByPlaceholder(/Cari nomor PO, customer, atau pemasok/i).fill(tag)
      // PO In retains the received document.
      await page.locator('tr', { hasText: `${tag}-PO-IN` }).getByRole('button', { name: 'Detail' }).click()
      await expect(page.getByRole('button', { name: /Unduh PO (PDF|DOCX|XLSX)/ })).toHaveCount(0)
      await page.getByRole('button', { name: 'Tutup', exact: true }).click()

      // PO Out detail -> HAS PDF/DOCX/XLSX export
      await page.locator('tr', { hasText: `${tag}-PO-OUT` }).getByRole('button', { name: 'Detail' }).click()
      await expect(page.getByRole('button', { name: 'Unduh PO PDF' })).toBeVisible()
      await page.getByRole('button', { name: 'Tutup', exact: true }).click()

      // D. Invoice In vs Invoice Out export buttons
      const invInRes = await request.post(`${API_BASE}/invoices`, {
        headers,
        data: { direction: 'IN', number: `${tag}-INV-IN`, purchaseOrderId: poOut.id, dueDate: '2026-12-31' },
      })
      expect(invInRes.status()).toBe(201)
      const invIn = await invInRes.json()
      invoiceIds.push(invIn.id)

      const invOutRes = await request.post(`${API_BASE}/invoices`, {
        headers,
        data: { direction: 'OUT', number: `${tag}-INV-OUT`, purchaseOrderId: poIn.id, dueDate: '2026-12-31', items: [{ description: 'Item Jual', quantity: 1, unit: 'pcs', unitPrice: 1000000, taxRate: 11 }] },
      })
      expect(invOutRes.status()).toBe(201)
      const invOut = await invOutRes.json()
      invoiceIds.push(invOut.id)

      await page.goto('/invoice')
      await page.getByPlaceholder(/Cari no\. invoice, pelanggan, PO, atau quotation/i).fill(tag)
      // Invoice In detail -> NO PDF/DOCX/XLSX export
      await page.locator('tr', { hasText: `${tag}-INV-IN` }).getByRole('button', { name: 'Detail' }).click()
      await expect(page.getByRole('button', { name: 'Unduh invoice PDF' })).toHaveCount(0)
      await page.getByRole('button', { name: 'Tutup', exact: true }).click()

      // Invoice Out detail -> HAS PDF/DOCX/XLSX export & Surat Jalan option in SupportingDocuments
      await page.locator('tr', { hasText: `${tag}-INV-OUT` }).getByRole('button', { name: 'Detail' }).click()
      await expect(page.getByRole('button', { name: 'Unduh invoice PDF' })).toBeVisible()
      await page.getByRole('button', { name: /Tambah Dokumen/i }).click()
      await expect(page.getByLabel('Jenis Dokumen Pendukung').locator('option[value="SURAT_JALAN"]')).toHaveCount(1)
      await expect(page.getByLabel('Jenis Dokumen Pendukung').locator('option[value="FAKTUR_PAJAK"]')).toHaveCount(1)

      await page.goto('/')
      const library = page.getByRole('region', { name: 'Library Dokumen Penjualan' })
      await library.getByPlaceholder('Cari nomor, pihak terkait, judul, atau kata kunci').fill(tag)
      await library.getByLabel('Filter arah library').selectOption('IN')
      for (const number of [`${tag}-QT-IN`, `${tag}-PO-IN`, `${tag}-INV-IN`]) {
        await expect(library.getByRole('row').filter({ hasText: number }).first()).toBeVisible()
      }
      await expect(library.getByRole('button', { name: 'Unduh' })).toHaveCount(0)
      await expect(library.getByRole('row').filter({ hasText: `${tag}-vendor.pdf` }).getByRole('link', { name: 'Unduh' })).toBeVisible()
    } finally {
      for (const id of invoiceIds) await request.delete(`${API_BASE}/invoices/${id}`, { headers })
      for (const id of poIds) await request.delete(`${API_BASE}/purchase-orders/${id}`, { headers })
      for (const id of quoteIds) await request.delete(`${API_BASE}/quotations/${id}`, { headers })
    }
  })

  test('2. Sinkronisasi perhitungan Quotation & penolakan nilai negatif (frontend + backend)', async ({ page, request }) => {
    test.setTimeout(90000)
    const headers = await loginApi(request)
    const tag = `CALC-${Date.now()}`
    const quoteIds: string[] = []

    try {
      // Backend negative validation checks
      const negQty = await request.post(`${API_BASE}/quotations`, {
        headers,
        data: { number: `${tag}-NQ`, recipient: tag, date: '2026-12-01', items: [{ description: 'Test', quantity: -1, unit: 'pcs', unitPrice: 1000 }] },
      })
      expect(negQty.status()).toBe(400)

      const negPrice = await request.post(`${API_BASE}/quotations`, {
        headers,
        data: { number: `${tag}-NP`, recipient: tag, date: '2026-12-01', items: [{ description: 'Test', quantity: 1, unit: 'pcs', unitPrice: -500 }] },
      })
      expect(negPrice.status()).toBe(400)

      const negDiscount = await request.post(`${API_BASE}/quotations`, {
        headers,
        data: { number: `${tag}-ND`, recipient: tag, date: '2026-12-01', items: [{ description: 'Test', quantity: 1, unit: 'pcs', unitPrice: 1000, discount: -100 }] },
      })
      expect(negDiscount.status()).toBe(400)

      const negTax = await request.post(`${API_BASE}/quotations`, {
        headers,
        data: { number: `${tag}-NT`, recipient: tag, date: '2026-12-01', taxRate: -5, items: [{ description: 'Test', quantity: 1, unit: 'pcs', unitPrice: 1000 }] },
      })
      expect(negTax.status()).toBe(400)

      // Frontend calculation sync & min=0 enforcement
      await loginUi(page)
      await page.goto('/quotation/surat-penawaran?mode=new&direction=OUT')
      await page.getByLabel(/Nama atau perusahaan tujuan/).fill(`Customer ${tag}`)
      await page.getByLabel(/Nomor penawaran/).fill(`${tag}-QT`)

      const qtyInput = page.getByLabel('Jumlah produk 1')
      const priceInput = page.getByLabel('Harga satuan produk 1')
      const discInput = page.getByLabel('Diskon produk 1')

      await expect(qtyInput).toHaveAttribute('min', '0')
      await expect(priceInput).toHaveAttribute('min', '0')
      await expect(discInput).toHaveAttribute('min', '0')

      await page.getByLabel('Deskripsi produk 1').fill('Jasa Konsultasi')
      await qtyInput.fill('3')
      await priceInput.fill('1000000')
      await discInput.fill('500000')
      // Subtotal = 3 * 1.000.000 - 500.000 = 2.500.000
      await expect(page.getByText(/Subtotal: Rp\s*2\.500\.000/)).toBeVisible()

      // Switch taxMode to percent 11% -> PPN = 275.000, Grand total = 2.775.000
      await page.getByLabel(/Metode PPN/).selectOption('percent')
      await page.getByLabel('Persentase PPN').fill('11')
      await expect(page.getByText(/PPN: Rp\s*275\.000/)).toBeVisible()
      await expect(page.getByText(/Grand total: Rp\s*2\.775\.000/)).toBeVisible()

      await page.getByRole('button', { name: /Simpan sebagai Draft/i }).click()
      await expect(page.locator('.swal2-modal')).toContainText('Draft tersimpan')
      await page.locator('.swal2-confirm').click()

      const savedUrl = new URL(page.url())
      const qtId = savedUrl.searchParams.get('id')!
      quoteIds.push(qtId)

      // Verify PO In created from this Quotation Out pulls exact 2.775.000 total!
      const poRes = await request.post(`${API_BASE}/purchase-orders`, {
        headers,
        data: { direction: 'IN', poNumber: `${tag}-PO-IN`, recipient: `Customer ${tag}`, date: '2026-12-01', quotationId: qtId },
      })
      expect(poRes.status()).toBe(201)
      const po = await poRes.json()
      expect(Number(po.amount)).toBe(2775000)
      await request.delete(`${API_BASE}/purchase-orders/${po.id}`, { headers })
    } finally {
      for (const id of quoteIds) await request.delete(`${API_BASE}/quotations/${id}`, { headers })
    }
  })
})
