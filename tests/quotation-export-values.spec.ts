import { uat } from './uat-credentials'
import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
const require = createRequire(import.meta.url)
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js')

test('PDF quotation mempertahankan diskon dan pajak persen', async ({ page, request }) => {
  test.setTimeout(90000)
  const api = (process.env.E2E_API_BASE_URL || 'http://localhost:3001') + '/api'
  const login = await request.post(`${api}/auth/login`, { data: { username: uat.adminUsername, password: uat.adminPassword } })
  const { token } = await login.json()
  const headers = { Authorization: `Bearer ${token}` }
  const number = `AUDIT-EXPORT-${Date.now()}`
  const created = await request.post(`${api}/quotations`, { headers, data: {
    number, recipient: 'Audit PDF', date: '2026-11-16', taxEnabled: true, taxMode: 'percent', taxRate: 11,
    items: [{ description: 'Produk uji', quantity: 2, unit: 'pcs', unitPrice: 2500000, discount: 100000, taxRate: 11 }],
  } })
  expect(created.status()).toBe(201)
  const { id } = await created.json()
  try {
    await page.goto('/')
    await page.getByLabel('Username').fill(uat.adminUsername)
    await page.getByLabel('Password').fill(uat.adminPassword)
    await page.getByRole('form', { name: 'Formulir login' }).getByRole('button', { name: 'Masuk' }).click()
    await expect(page.locator('.swal2-modal')).toContainText('Berhasil masuk')
    await page.locator('.swal2-confirm').click()
    await page.goto('/quotation')
    await page.getByRole('button', { name: `Unduh ${number}` }).click()
    const downloading = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: 'Unduh PDF' }).click()
    const download = await downloading
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await readFile((await download.path())!)), disableFontFace: true }).promise
    let text = ''
    for (let i = 1; i <= pdf.numPages; i++) {
      const content = await (await pdf.getPage(i)).getTextContent()
      text += content.items.map((item: { str: string }) => item.str).join(' ')
    }
    expect(text).toContain('5.439.000')
    expect(text).toContain('539.000')
    await pdf.destroy()
  } finally {
    await fetch(`${api}/quotations/${id}`, { method: 'DELETE', headers })
  }
})
