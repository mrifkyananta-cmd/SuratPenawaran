import { uat } from './uat-credentials'
import { test, expect } from '@playwright/test'

const TEST_USERNAME = uat.adminUsername
const TEST_PASSWORD = uat.adminPassword

test('Arah relasi ditolak bila salah; PPN manual terbawa ke invoice dan tetap setelah edit', async ({ page, request }) => {
  test.setTimeout(90000)
  const api = `${process.env.E2E_API_BASE_URL || 'http://localhost:3001'}/api`
  const { token } = await (await request.post(`${api}/auth/login`, { data: { username: TEST_USERNAME, password: TEST_PASSWORD } })).json()
  const headers = { Authorization: `Bearer ${token}` }
  const tag = `RULE-${Date.now()}`
  const invoiceIds: string[] = [], poIds: string[] = [], quoteIds: string[] = []
  try {
    const result = await request.post(`${api}/quotations`, { headers, data: { number: tag, recipient: tag, direction: 'OUT', date: '2026-11-17', taxEnabled: true, taxMode: 'manual', taxManualAmount: 12345.67, items: [{ description: 'Paket', quantity: 2, unit: 'pcs', unitPrice: 2500000, taxRate: 0 }] } })
    expect(result.status()).toBe(201)
    const quote = await result.json(); quoteIds.push(quote.id)
    const poData = { poNumber: `${tag}-PO`, recipient: tag, date: '2026-11-17', quotationId: quote.id }
    expect((await request.post(`${api}/purchase-orders`, { headers, data: { ...poData, direction: 'OUT' } })).status()).toBe(400)
    const poResponse = await request.post(`${api}/purchase-orders`, { headers, data: { ...poData, direction: 'IN' } })
    expect(poResponse.status()).toBe(201)
    const po = await poResponse.json(); poIds.push(po.id)
    expect((await request.patch(`${api}/purchase-orders/${po.id}`, { headers, data: { ...poData, direction: 'OUT' } })).status()).toBe(400)
    expect((await request.put(`${api}/quotations/${quote.id}`, { headers, data: { ...quote, direction: 'IN' } })).status()).toBe(409)
    const invoiceData = { number: `${tag}-API`, purchaseOrderId: po.id, dueDate: '2026-12-31', issueDate: '2026-11-17' }
    expect((await request.post(`${api}/invoices`, { headers, data: { ...invoiceData, direction: 'IN' } })).status()).toBe(400)
    const apiInvoice = await request.post(`${api}/invoices`, { headers, data: { ...invoiceData, direction: 'OUT' } })
    expect(apiInvoice.status()).toBe(201)
    const saved = await apiInvoice.json(); invoiceIds.push(saved.id)
    expect(Number(saved.total)).toBe(5012345.67)
    expect(Number(saved.taxAmount)).toBe(12345.67)
    await page.goto('/')
    await page.getByLabel('Username').fill(TEST_USERNAME); await page.getByLabel('Password').fill(TEST_PASSWORD)
    await page.getByRole('form', { name: 'Formulir login' }).getByRole('button', { name: 'Masuk' }).click()
    await expect(page.locator('.swal2-modal')).toContainText('Berhasil masuk'); await page.locator('.swal2-confirm').click()
    await page.goto('/invoice'); await page.getByRole('button', { name: 'Buat Invoice', exact: true }).click()
    await page.getByLabel(/PO.*Asal \(opsional\)/).selectOption(po.id)
    await page.getByLabel(/Nomor Invoice/).fill(`${tag}-UI`)
    await expect(page.getByLabel('Pajak nominal (Rp)').first()).toHaveValue('12345.67')
    await expect(page.locator('form').getByText(/5\.012\.345,67/)).toBeVisible()
    await page.getByRole('button', { name: /Simpan Draft/ }).click()
    await expect(page.locator('.swal2-modal')).toContainText('Draft invoice berhasil dibuat'); await page.locator('.swal2-confirm').click()
    const rows = await (await request.get(`${api}/invoices?search=${tag}-UI`, { headers })).json()
    const uiInvoice = rows.find((row: { number: string }) => row.number === `${tag}-UI`); invoiceIds.push(uiInvoice.id)
    expect(Number(uiInvoice.total)).toBe(5012345.67)
    const detail = await (await request.get(`${api}/invoices/${uiInvoice.id}`, { headers })).json()
    const edited = await request.put(`${api}/invoices/${uiInvoice.id}`, { headers, data: { ...detail, issueDate: '2026-11-17', dueDate: '2026-12-31', notes: 'Edit tanpa kehilangan pajak' } })
    expect(edited.status()).toBe(200)
    expect(Number((await edited.json()).total)).toBe(5012345.67)
  } finally {
    for (const id of invoiceIds) await request.delete(`${api}/invoices/${id}`, { headers })
    for (const id of poIds) await request.delete(`${api}/purchase-orders/${id}`, { headers })
    for (const id of quoteIds) await request.delete(`${api}/quotations/${id}`, { headers })
  }
})

test('Nomor PO otomatis tetap unik; PO In menerima nomor dari customer dan PO Out menampilkan nomor otomatis', async ({ page, request }) => {
  test.setTimeout(60000)
  const api = `${process.env.E2E_API_BASE_URL || 'http://localhost:3001'}/api`
  const { token } = await (await request.post(`${api}/auth/login`, { data: { username: TEST_USERNAME, password: TEST_PASSWORD } })).json()
  const headers = { Authorization: `Bearer ${token}` }
  const createdPoIds: string[] = []
  try {
    const firstRes = await request.post(`${api}/purchase-orders`, {
      headers,
      data: { direction: 'IN', recipient: 'PT Pelanggan AutoPO', date: '2026-11-18' },
    })
    expect(firstRes.status()).toBe(201)
    const firstPo = await firstRes.json()
    createdPoIds.push(firstPo.id)
    expect(firstPo.poNumber).toMatch(/^PO-IN-\d{6}-\d{4}$/)

    // Kirim ulang nomor auto yang sama -> sistem harus otomatis mengganti ke nomor baru yang belum terpakai
    const dupRes = await request.post(`${api}/purchase-orders`, {
      headers,
      data: { poNumber: firstPo.poNumber, direction: 'IN', recipient: 'PT Pelanggan AutoPO 2', date: '2026-11-18' },
    })
    expect(dupRes.status()).toBe(201)
    const secondPo = await dupRes.json()
    createdPoIds.push(secondPo.id)
    expect(secondPo.poNumber).toMatch(/^PO-IN-\d{6}-\d{4}$/)
    expect(secondPo.poNumber).not.toBe(firstPo.poNumber)

    await page.goto('/')
    await page.getByLabel('Username').fill(TEST_USERNAME)
    await page.getByLabel('Password').fill(TEST_PASSWORD)
    await page.getByRole('form', { name: 'Formulir login' }).getByRole('button', { name: 'Masuk' }).click()
    await expect(page.locator('.swal2-modal')).toContainText('Berhasil masuk')
    await page.locator('.swal2-confirm').click()

    await page.goto('/po')
    await page.getByRole('button', { name: 'PO In / Quick In', exact: true }).click()
    await expect(page.getByLabel(/Nomor PO/i)).toBeEmpty()
    await expect(page.getByLabel(/Nomor PO/i)).toHaveAttribute('placeholder', 'Masukkan nomor PO atau SPK dari pelanggan')
    await page.getByRole('button', { name: 'Batal', exact: true }).click()

    await page.getByRole('button', { name: 'PO Out', exact: true }).click()
    await expect(page.getByLabel(/Nomor PO/i)).toHaveValue(/^PO-OUT-\d{6}-\d{4}$/)
  } finally {
    for (const id of createdPoIds) await request.delete(`${api}/purchase-orders/${id}`, { headers })
  }
})
