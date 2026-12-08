import { uat } from './uat-credentials'
import { test, expect, type Page, type APIRequestContext } from '@playwright/test'

const api = `${process.env.E2E_API_BASE_URL || 'http://127.0.0.1:3001'}/api`
const nonce = `FINAL-${Date.now()}`

async function login(page: Page) {
  await page.goto('/')
  await page.getByLabel('Username').fill(uat.adminUsername)
  await page.getByLabel('Password').fill(uat.adminPassword)
  await page.getByRole('form', { name: 'Formulir login' }).getByRole('button', { name: 'Masuk' }).click()
  await expect(page.locator('.swal2-modal')).toContainText('Berhasil masuk')
  await page.locator('.swal2-confirm').click()
}

async function apiLogin(request: APIRequestContext) {
  const response = await request.post(`${api}/auth/login`, { data: { username: uat.adminUsername, password: uat.adminPassword } })
  expect(response.ok()).toBeTruthy()
  const { token } = await response.json()
  return { Authorization: `Bearer ${token}` }
}

test('Invoice, PO snapshots and item editing, negative guards, Dashboard and follow-up', async ({ page, request }) => {
  test.setTimeout(180000)
  const headers = await apiLogin(request)
  const quotationIds: string[] = []
  const poIds: string[] = []
  const invoiceIds: string[] = []
  const invoiceNumbers = [`${nonce}-IO`, `${nonce}-II`, `${nonce}-IO-PO`, `${nonce}-II-PO`]
  const poNumbers = [`${nonce}-PIN`, `${nonce}-POUT`, `${nonce}-ZERO`, `${nonce}-PIN-UI`, `${nonce}-POUT-UI`]
  try {
    const quoteResponse = await request.post(`${api}/quotations`, { headers, data: {
      number: `${nonce}-QOUT`, recipient: `${nonce} Customer`, direction: 'OUT', date: '2026-11-21',
      followUpStatus: 'Terjadwal', followUpDate: '2026-11-25', followUpNotes: `${nonce} follow-up`,
      taxEnabled: true, taxMode: 'percent',
      items: [
        { description: 'Snapshot A', quantity: 2, unit: 'box', unitPrice: 100000, discount: 10000, taxRate: 10 },
        { description: 'Snapshot B', quantity: 1, unit: 'pcs', unitPrice: 50000, discount: 0, taxRate: 10 },
      ],
    } })
    expect(quoteResponse.status()).toBe(201)
    const quotation = await quoteResponse.json(); quotationIds.push(quotation.id)

    const poInResponse = await request.post(`${api}/purchase-orders`, { headers, data: {
      poNumber: poNumbers[0], direction: 'IN', recipient: quotation.recipient, date: '2026-11-21', quotationId: quotation.id,
    } })
    expect(poInResponse.status()).toBe(201)
    const poIn = await poInResponse.json(); poIds.push(poIn.id)
    expect(poIn.items).toHaveLength(2)
    expect(Number(poIn.amount)).toBe(264000)
    expect(poIn.items[0]).toMatchObject({ description: 'Snapshot A', quantity: 2, unit: 'box' })

    const editedItems = [
      { description: 'Snapshot A revised', quantity: 3, unit: 'crate', unitPrice: 120000, discount: 20000, taxRate: 11 },
      { description: 'Snapshot B', quantity: 1, unit: 'pcs', unitPrice: 50000, discount: 0, taxRate: 10 },
    ]
    const patchedPo = await request.patch(`${api}/purchase-orders/${poIn.id}`, { headers, data: {
      poNumber: poIn.poNumber, direction: 'IN', recipient: poIn.recipient, date: '2026-11-21',
      quotationId: quotation.id, items: editedItems,
    } })
    expect(patchedPo.ok()).toBeTruthy()
    expect(Number((await patchedPo.json()).amount)).toBe(432400)

    const sourceEdit = await request.put(`${api}/quotations/${quotation.id}`, { headers, data: {
      ...quotation,
      items: [{ description: 'Source changed', quantity: 99, unit: 'pcs', unitPrice: 1, discount: 0, taxRate: 0 }],
    } })
    expect(sourceEdit.ok()).toBeTruthy()
    const reopenedPoResponse = await request.get(`${api}/purchase-orders/${poIn.id}`, { headers })
    const reopenedPo = await reopenedPoResponse.json()
    expect(reopenedPo.items).toHaveLength(2)
    expect(reopenedPo.items[0]).toMatchObject({ description: 'Snapshot A revised', quantity: 3, unit: 'crate' })
    expect(Number(reopenedPo.amount)).toBe(432400)

    const poOutResponse = await request.post(`${api}/purchase-orders`, { headers, data: {
      poNumber: poNumbers[1], direction: 'OUT', recipient: `${nonce} Supplier`, date: '2026-11-21',
      items: [{ description: 'Parts', quantity: 2, unit: 'set', unitPrice: 10000, discount: 1000, taxRate: 11 }],
    } })
    expect(poOutResponse.status()).toBe(201)
    const poOut = await poOutResponse.json(); poIds.push(poOut.id)
    expect(Number(poOut.amount)).toBe(21090)
    const poOutEditResponse = await request.patch(`${api}/purchase-orders/${poOut.id}`, { headers, data: {
      poNumber: poOut.poNumber, direction: 'OUT', recipient: poOut.recipient, date: '2026-11-21',
      items: [{ description: 'Parts revised', quantity: 3, unit: 'case', unitPrice: 20000, discount: 2000, taxRate: 10 }],
    } })
    expect(poOutEditResponse.ok()).toBeTruthy()
    expect(Number((await poOutEditResponse.json()).amount)).toBe(63800)
    const poOutReopened = await (await request.get(`${api}/purchase-orders/${poOut.id}`, { headers })).json()
    expect(poOutReopened.items[0]).toMatchObject({ description: 'Parts revised', quantity: 3, unit: 'case' })
    const negativePo = await request.patch(`${api}/purchase-orders/${poOut.id}`, { headers, data: {
      poNumber: poOut.poNumber, direction: 'OUT', recipient: poOut.recipient, date: '2026-11-21',
      items: [{ description: 'Bad', quantity: -1, unit: 'set', unitPrice: 0, discount: 0, taxRate: 0 }],
    } })
    expect(negativePo.status()).toBe(400)
    for (const negativeField of ['unitPrice', 'discount', 'taxRate']) {
      const response = await request.patch(`${api}/purchase-orders/${poOut.id}`, { headers, data: {
        poNumber: poOut.poNumber, direction: 'OUT', recipient: poOut.recipient, date: '2026-11-21',
        items: [{ description: 'Bad', quantity: 1, unit: 'set', unitPrice: 0, discount: 0, taxRate: 0, [negativeField]: -1 }],
      } })
      expect(response.status()).toBe(400)
    }
    const negativeAmount = await request.patch(`${api}/purchase-orders/${poOut.id}`, { headers, data: {
      poNumber: poOut.poNumber, direction: 'OUT', recipient: poOut.recipient, date: '2026-11-21', amount: -1,
    } })
    expect(negativeAmount.status()).toBe(400)
    const zeroPoResponse = await request.post(`${api}/purchase-orders`, { headers, data: {
      poNumber: poNumbers[2], direction: 'OUT', recipient: `${nonce} Zero`, date: '2026-11-21',
      items: [{ description: 'Zero item', quantity: 0, unit: 'pcs', unitPrice: 0, discount: 0, taxRate: 0 }],
    } })
    expect(zeroPoResponse.status()).toBe(201)
    const zeroPo = await zeroPoResponse.json(); poIds.push(zeroPo.id)
    expect(Number(zeroPo.amount)).toBe(0)
    const poInUiResponse = await request.post(`${api}/purchase-orders`, { headers, data: {
      poNumber: poNumbers[3], direction: 'IN', recipient: `${nonce} UI Customer`, date: '2026-11-21',
      items: [
        { description: 'UI Item A', quantity: 2, unit: 'pcs', unitPrice: 1000, discount: 0, taxRate: 0 },
        { description: 'UI Item B', quantity: 1, unit: 'pcs', unitPrice: 2000, discount: 0, taxRate: 0 },
      ],
    } })
    expect(poInUiResponse.status()).toBe(201)
    const poInUi = await poInUiResponse.json(); poIds.push(poInUi.id)
    const poOutUiResponse = await request.post(`${api}/purchase-orders`, { headers, data: {
      poNumber: poNumbers[4], direction: 'OUT', recipient: `${nonce} UI Supplier`, date: '2026-11-21',
      items: [{ description: 'UI Out Item', quantity: 2, unit: 'set', unitPrice: 5000, discount: 0, taxRate: 0 }],
    } })
    expect(poOutUiResponse.status()).toBe(201)
    const poOutUi = await poOutUiResponse.json(); poIds.push(poOutUi.id)

    const makeInvoice = async (number: string, direction: 'IN' | 'OUT', purchaseOrderId?: string, customerName = `${nonce} Party`) => {
      const response = await request.post(`${api}/invoices`, { headers, data: {
        number, direction, customerName, purchaseOrderId, issueDate: '2026-11-21', dueDate: '2026-12-21',
        ...(purchaseOrderId ? {} : { items: [{ description: 'Calc', quantity: 2, unit: 'pcs', unitPrice: 100000, discount: 10000, taxRate: 10 }] }),
      } })
      return response
    }
    for (const badQuantity of ['1.5', '0', '-1']) {
      const bad = await request.post(`${api}/invoices`, { headers, data: {
        number: `${nonce}-BAD-${badQuantity.replace('.', '_')}`, direction: 'OUT', customerName: `${nonce} Party`,
        dueDate: '2026-12-21', items: [{ description: 'Bad quantity', quantity: badQuantity, unit: 'pcs', unitPrice: 100, discount: 0, taxRate: 0 }],
      } })
      expect(bad.status()).toBe(400)
    }
    const invoiceOut = await makeInvoice(invoiceNumbers[0], 'OUT')
    expect(invoiceOut.status()).toBe(201)
    const invoiceOutBody = await invoiceOut.json(); invoiceIds.push(invoiceOutBody.id)
    expect(Number(invoiceOutBody.subtotal)).toBe(190000)
    expect(Number(invoiceOutBody.taxAmount)).toBe(19000)
    expect(Number(invoiceOutBody.total)).toBe(209000)
    const invoiceIn = await makeInvoice(invoiceNumbers[1], 'IN')
    expect(invoiceIn.status()).toBe(201)
    const invoiceInBody = await invoiceIn.json(); invoiceIds.push(invoiceInBody.id)
    expect(invoiceInBody.direction).toBe('IN')

    const invFromInPo = await makeInvoice(invoiceNumbers[2], 'OUT', poIn.id, poIn.recipient)
    expect(invFromInPo.status()).toBe(201)
    const invFromInPoBody = await invFromInPo.json()
    invoiceIds.push(invFromInPoBody.id)
    expect(invFromInPoBody.items).toHaveLength(2)
    expect(invFromInPoBody.items.find((item: { description: string }) => item.description === 'Snapshot A revised')).toMatchObject({ quantity: '3', unit: 'crate' })
    const invEditResponse = await request.put(`${api}/invoices/${invFromInPoBody.id}`, { headers, data: {
      ...invFromInPoBody,
      issueDate: '2026-11-21',
      dueDate: '2026-12-21',
      items: [{ description: 'Invoice-only change', quantity: 4, unit: 'crate', unitPrice: 120000, discount: 20000, taxRate: 11 }],
    } })
    expect(invEditResponse.status()).toBe(200)
    const invoiceEditResult = await invEditResponse.json()
    expect(Number(invoiceEditResult.subtotal)).toBe(460000)
    expect(Number(invoiceEditResult.taxAmount)).toBe(50600)
    expect(Number(invoiceEditResult.total)).toBe(510600)
    const invoiceReopened = await (await request.get(`${api}/invoices/${invFromInPoBody.id}`, { headers })).json()
    expect(invoiceReopened.direction).toBe('OUT')
    expect(invoiceReopened.items[0].description).toBe('Invoice-only change')
    expect(Number(invoiceReopened.total)).toBe(510600)
    const poStillIndependent = await (await request.get(`${api}/purchase-orders/${poIn.id}`, { headers })).json()
    expect(poStillIndependent.items[0].description).toBe('Snapshot A revised')

    const invoiceFromOutPo = await makeInvoice(invoiceNumbers[3], 'IN', poOut.id, poOut.recipient)
    expect(invoiceFromOutPo.status()).toBe(201)
    const invFromOutPo = await invoiceFromOutPo.json(); invoiceIds.push(invFromOutPo.id)
    expect(invFromOutPo.direction).toBe('IN')
    expect(invFromOutPo.items[0]).toMatchObject({ description: 'Parts revised', quantity: '3', unit: 'case' })

    const followUpSaved = await (await request.get(`${api}/quotations/${quotation.id}`, { headers })).json()
    expect(followUpSaved).toMatchObject({ followUpStatus: 'Terjadwal', followUpDate: '2026-11-25', followUpNotes: `${nonce} follow-up` })
    const dashboardApi = await (await request.get(`${api}/dashboard/summary`, { headers })).json()
    await login(page)
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
    const quotationCard = page.getByText('Total Quotation').locator('..').locator('..')
    await expect(quotationCard).not.toContainText('Perlu Follow Up')
    await expect(quotationCard).toContainText(String(dashboardApi.quotations.total))
    await page.goto('/invoice')
    await page.getByRole('button', { name: 'Buat Invoice', exact: true }).click()
    const invoiceQuantity = page.getByLabel('Jumlah').first()
    await invoiceQuantity.fill('1.5')
    expect(await invoiceQuantity.evaluate((input: HTMLInputElement) => input.checkValidity())).toBeFalsy()
    await invoiceQuantity.fill('0')
    expect(await invoiceQuantity.evaluate((input: HTMLInputElement) => input.checkValidity())).toBeFalsy()
    await invoiceQuantity.fill('-1')
    expect(await invoiceQuantity.evaluate((input: HTMLInputElement) => input.checkValidity())).toBeFalsy()
    await invoiceQuantity.fill('1')
    expect(await invoiceQuantity.evaluate((input: HTMLInputElement) => input.checkValidity())).toBeTruthy()
    await page.getByRole('button', { name: 'Tutup form invoice' }).click()
    await page.goto('/quotation')
    await expect(page.getByText(quotation.number, { exact: true })).toBeVisible()

    await page.goto('/po')
    await page.getByLabel('Filter jenis PO').selectOption('IN')
    let poRow = page.locator('tbody tr', { hasText: poInUi.poNumber })
    await poRow.getByRole('button', { name: /Edit/i }).click()
    await page.getByLabel('Nama produk').nth(0).fill('Snapshot A UI edited')
    await page.getByLabel('Quantity').nth(0).fill('4')
    await page.getByLabel('Satuan').nth(0).fill('box')
    await page.getByLabel('Harga satuan').nth(0).fill('110000')
    await page.getByLabel('Diskon').nth(0).fill('5000')
    await page.getByLabel('Pajak (%)').nth(0).fill('12')
    await page.getByRole('button', { name: 'Tambah Produk' }).click()
    await page.getByLabel('Nama produk').nth(2).fill('New UI item')
    await page.getByLabel('Harga satuan').nth(2).fill('25000')
    await page.getByRole('button', { name: 'Hapus', exact: true }).nth(1).click()
    await page.getByRole('button', { name: 'Simpan PO' }).click()
    await expect(page.locator('.swal2-modal')).toContainText('PO berhasil diperbarui')
    await page.locator('.swal2-confirm').click()
    const uiSavedPo = await (await request.get(`${api}/purchase-orders/${poInUi.id}`, { headers })).json()
    expect(uiSavedPo.items).toHaveLength(2)
    expect(uiSavedPo.items.some((item: { description: string }) => item.description === 'Snapshot A UI edited')).toBeTruthy()
    expect(uiSavedPo.items.some((item: { description: string }) => item.description === 'New UI item')).toBeTruthy()
    expect(Number(uiSavedPo.amount)).toBe(512200)

    await page.getByLabel('Filter jenis PO').selectOption('OUT')
    const poOutRow = page.locator('tbody tr', { hasText: poOutUi.poNumber })
    await poOutRow.getByRole('button', { name: /Edit/i }).click()
    const poOutQuantity = page.getByLabel('Quantity').first()
    await poOutQuantity.fill('-1')
    expect(await poOutQuantity.evaluate((input: HTMLInputElement) => input.checkValidity())).toBeFalsy()
    await poOutQuantity.fill('4')
    const poOutPrice = page.getByLabel('Harga satuan').first()
    await poOutPrice.fill('-1')
    expect(await poOutPrice.evaluate((input: HTMLInputElement) => input.checkValidity())).toBeFalsy()
    await poOutPrice.fill('25000')
    const poOutDiscount = page.getByLabel('Diskon').first()
    await poOutDiscount.fill('-1')
    expect(await poOutDiscount.evaluate((input: HTMLInputElement) => input.checkValidity())).toBeFalsy()
    await poOutDiscount.fill('2000')
    const poOutTax = page.getByLabel('Pajak (%)').first()
    await poOutTax.fill('-1')
    expect(await poOutTax.evaluate((input: HTMLInputElement) => input.checkValidity())).toBeFalsy()
    await poOutTax.fill('8')
    await page.getByRole('button', { name: 'Simpan PO' }).click()
    await expect(page.locator('.swal2-modal')).toContainText('PO berhasil diperbarui')
    await page.locator('.swal2-confirm').click()
    const uiSavedOutPo = await (await request.get(`${api}/purchase-orders/${poOutUi.id}`, { headers })).json()
    expect(Number(uiSavedOutPo.amount)).toBe(105840)

    await page.getByLabel('Filter jenis PO').selectOption('IN')
    poRow = page.locator('tbody tr', { hasText: poInUi.poNumber })
    await poRow.getByRole('button', { name: /Detail/i }).click()
    await expect(page.getByRole('cell', { name: 'Snapshot A UI edited', exact: true })).toBeVisible()
    await expect(page.getByRole('cell', { name: 'New UI item', exact: true })).toBeVisible()
  } finally {
    // Test rows intentionally remain in the isolated _test database; no production data is touched.
    void quotationIds.length
    void poIds.length
    void invoiceIds.length
  }
})
