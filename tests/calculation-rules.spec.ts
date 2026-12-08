import { uat } from './uat-credentials'
import { test, expect } from '@playwright/test'

test('Pengaturan admin diterapkan pada quotation dan invoice baru', async ({ page, request }) => {
  test.setTimeout(90000)
  const api = (process.env.E2E_API_BASE_URL || 'http://localhost:3001') + '/api'
  const login = await request.post(`${api}/auth/login`, { data: { username: uat.adminUsername, password: uat.adminPassword } })
  expect(login.ok()).toBeTruthy()
  const { token } = await login.json()
  const headers = { Authorization: `Bearer ${token}` }
  const original = await (await request.get(`${api}/calculation-rules`, { headers })).json()
  try {
    expect((await request.put(`${api}/calculation-rules`, { headers, data: { ...original, defaultTaxRate: 9, defaultValidityDays: 45 } })).ok()).toBeTruthy()
    await page.goto('/')
    await page.getByLabel('Username').fill(uat.adminUsername)
    await page.getByLabel('Password').fill(uat.adminPassword)
    await page.getByRole('form', { name: 'Formulir login' }).getByRole('button', { name: 'Masuk' }).click()
    await expect(page.locator('.swal2-modal')).toContainText('Berhasil masuk')
    await page.locator('.swal2-confirm').click()
    await page.goto('/quotation/surat-penawaran?mode=new')
    await expect(page.getByLabel('Masa berlaku (hari)')).toHaveValue('45')
    await page.goto('/invoice')
    await page.getByRole('button', { name: 'Buat Invoice' }).click()
    await expect(page.getByLabel('Pajak (%)').first()).toHaveValue('9')
    await page.getByRole('button', { name: 'Tambah Item', exact: true }).click()
    await expect(page.getByLabel('Pajak (%)').last()).toHaveValue('9')
  } finally {
    expect((await fetch(`${api}/calculation-rules`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(original) })).ok).toBeTruthy()
  }
})
