import { uat } from './uat-credentials'
import { test, expect, Page } from '@playwright/test'
import fs from 'node:fs'

const api = process.env.E2E_API_BASE_URL
async function notice(page: Page, text: string | RegExp) {
  await expect(page.locator('.swal2-modal')).toContainText(text)
  await page.locator('.swal2-confirm').click()
}

test('UAT: satu kasus pengadaan, quotation OUT dan IN sampai pembayaran terverifikasi', async ({ page }, info) => {
  test.skip(!api?.includes(':3304'), 'Hanya untuk server database audit terpisah')
  test.setTimeout(240000)
  page.setDefaultTimeout(15000)
  const tag = `UAT-${Date.now()}`
  const evidence: object[] = []
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/')
  await page.getByLabel('Username').fill(uat.adminUsername)
  await page.getByLabel('Password').fill(uat.adminPassword)
  await page.getByRole('form', { name: 'Formulir login' }).getByRole('button', { name: 'Masuk' }).click()
  await notice(page, 'Berhasil masuk')
  const login = await page.request.post(`${api}/api/auth/login`, { data: { username: uat.adminUsername, password: uat.adminPassword } })
  const { token } = await login.json()
  const headers = { Authorization: `Bearer ${token}` }
  for (const direction of ['OUT', 'IN']) {
    const number = `${tag}-${direction}`
    const party = direction === 'OUT' ? `PT Pelanggan ${tag}` : `PT Pemasok ${tag}`
    await test.step(`Quotation ${direction}: buat melalui form surat`, async () => {
      await page.goto('/quotation/surat-penawaran')
      await page.getByLabel('Pilih Quotation tersimpan').selectOption('')
      await page.getByRole('combobox', { name: 'Jenis quotation', exact: true }).selectOption(direction)
      await page.getByLabel(/Nomor penawaran/).fill(number)
      await page.getByLabel(direction === 'OUT' ? 'Nama atau perusahaan tujuan *' : 'Pemasok / pengirim penawaran *').fill(party)
      await page.getByLabel('Deskripsi produk 1').fill(`Paket Pengadaan ${tag}`)
      await page.getByLabel('Jumlah produk 1').fill('2')
      await page.getByLabel('Harga satuan produk 1').fill(direction === 'OUT' ? '2500000' : '2000000')
      if (direction === 'IN') await page.getByLabel('Lampiran Dokumen Asli Quotation In').setInputFiles('tests/fixtures/template-penawaran.pdf')
      await page.locator('#btn-save-document').click()
      await notice(page, /tersimpan/i)
    })
    const qs = await (await page.request.get(`${api}/api/quotations`, { headers })).json()
    const quote = qs.find((q: { number: string }) => q.number === number)
    expect(quote.direction).toBe(direction)
    const expectedTotal = quote.items.reduce((sum: number, item: {quantity: number; unitPrice: number; discount?: number; taxRate?: number}) => {
      const net = item.quantity * item.unitPrice - (item.discount || 0)
      return sum + net + Math.round(net * (item.taxRate || 0)) / 100
    }, 0)
    const poDirection = direction === 'OUT' ? 'IN' : 'OUT'
    const poNumber = poDirection === 'IN' ? `SPK-${tag}` : `${tag}-PO-OUT`
    await test.step(`PO ${poDirection}: hubungkan quotation`, async () => {
      await page.goto('/po')
      await page.getByRole('button', { name: poDirection === 'IN' ? 'PO In / Quick In' : 'PO Out', exact: true }).click()
      await page.getByLabel(/Nomor PO/).fill(poNumber)
      await page.getByRole('combobox', { name: 'Quotation asal', exact: true }).selectOption(quote.id)
      await expect(page.locator('input[list="po-party-options"]')).toHaveValue(party)
      const poAmount = page.getByLabel('Nilai PO (opsional)')
      if (await poAmount.isEnabled()) await poAmount.fill(String(expectedTotal))
      else await expect(poAmount).toHaveValue(String(expectedTotal.toFixed(2)))
      await page.locator('input[type="file"]').setInputFiles('tests/fixtures/template-penawaran.pdf')
      await page.getByRole('button', { name: 'Simpan PO', exact: true }).click()
      await notice(page, 'PO berhasil dicatat')
    })
    const pos = await (await page.request.get(`${api}/api/purchase-orders?search=${poNumber}`, { headers })).json()
    const po = pos.find((p: { poNumber: string }) => p.poNumber === poNumber)
    expect(po.quotationId).toBe(quote.id)
    const invNumber = `${tag}-INV-${direction}`
    await test.step(`Invoice ${direction}: ambil item dari PO dan ${direction === 'OUT' ? 'terbitkan' : 'catat langsung'}`, async () => {
      await page.goto('/invoice')
      await page.getByRole('button', { name: 'Buat Invoice', exact: true }).click()
      await page.getByRole('combobox', { name: 'Jenis Invoice', exact: true }).selectOption(direction)
      if (direction === 'OUT') await expect(page.getByLabel(/Nomor Invoice/)).toHaveValue(/^INV-OUT-/)
      await page.getByLabel(/Nomor Invoice/).fill(invNumber)
      await page.getByLabel(/PO.*Asal \(opsional\)/).selectOption(po.id)
      await expect(page.locator('input[list="invoice-party-options"]')).toHaveValue(party)
      await page.getByLabel('Tanggal Jatuh Tempo').fill('2026-12-31')
      if (direction === 'IN') {
        await page.getByRole('button', { name: /Simpan Invoice In/i }).click()
        await notice(page, 'Invoice In berhasil dicatat')
        await expect(page.getByRole('button', { name: 'Terbitkan', exact: true })).toHaveCount(0)
      } else {
        await page.getByRole('button', { name: /Simpan Draft/i }).click()
        await notice(page, 'Draft invoice berhasil dibuat')
        await page.getByRole('button', { name: 'Terbitkan', exact: true }).click()
        await notice(page, 'Terbitkan invoice?')
        await notice(page, 'Invoice berhasil diterbitkan')
      }
    })
    const invs = await (await page.request.get(`${api}/api/invoices?search=${invNumber}`, { headers })).json()
    const inv = invs.find((i: { number: string }) => i.number === invNumber)
    expect(inv.purchaseOrderId).toBe(po.id)
    expect(inv.quotationId).toBe(quote.id)
    expect(Number(inv.total)).toBe(expectedTotal)
    await test.step(`Pembayaran ${direction}: pending belum mengurangi saldo, verifikasi menjadi lunas`, async () => {
      await page.getByRole('button', { name: 'Catat Pembayaran', exact: true }).last().click()
      await page.getByLabel('Nominal Pembayaran').fill(String(inv.total))
      await page.getByLabel('Referensi Transaksi (opsional)').fill(`${tag}-PAY-${direction}`)
      await page.getByLabel('Bukti Pembayaran (opsional)').setInputFiles('tests/fixtures/template-penawaran.pdf')
      await page.getByRole('button', { name: 'Simpan Pending' }).click()
      await notice(page, 'Pembayaran Pending berhasil dicatat')
      const pendingInv = await (await page.request.get(`${api}/api/invoices/${inv.id}`, { headers })).json()
      expect(Number(pendingInv.balance)).toBe(Number(inv.total))
      await page.locator('tbody tr', { hasText: `${tag}-PAY-${direction}` }).getByRole('button', { name: /Detail/i }).click()
      await page.getByRole('button', { name: 'Verifikasi', exact: true }).click()
      await notice(page, 'Verifikasi pembayaran?')
      await page.locator('.swal2-input').fill(uat.paymentToken)
      await page.locator('.swal2-confirm').click()
      await notice(page, 'Pembayaran berhasil diverifikasi')
      const paid = await (await page.request.get(`${api}/api/invoices/${inv.id}`, { headers })).json()
      expect(paid.status).toBe('PAID')
      expect(Number(paid.balance)).toBe(0)
      evidence.push({ direction, quotation: quote.number, quotationId: quote.id, po: poNumber, invoice: invNumber, total: inv.total, paid: paid.paidAmount, balance: paid.balance })
      await page.screenshot({ path: info.outputPath(`payment-${direction}.png`), fullPage: true })
    })
  }
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Library Dokumen Penjualan' })).toBeVisible()
  expect(errors).toEqual([])
  fs.mkdirSync('docs/uat', { recursive: true })
  fs.writeFileSync('docs/uat/demo-records.json', JSON.stringify({ tag, database: 'surat_proposal_audit_test', records: evidence }, null, 2))
})
