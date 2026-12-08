import { uat } from './uat-credentials'
import { test, expect } from '@playwright/test'

for (const [name, width, height] of [['desktop', 1440, 900], ['laptop', 1280, 720], ['mobile', 390, 844]] as const) {
  test(`Quotation dan katalog template pada ${name}`, async ({ page }) => {
    test.setTimeout(90000)
    await page.setViewportSize({ width, height })
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await page.getByLabel('Username').fill(uat.adminUsername); await page.getByLabel('Password').fill(uat.adminPassword)
    await page.getByRole('form', { name: 'Formulir login' }).getByRole('button', { name: 'Masuk' }).click()
    await expect(page.locator('.swal2-modal')).toContainText('Berhasil masuk'); await page.locator('.swal2-confirm').click()
    await page.goto('/surat', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/quotation$/)
    await expect(page.getByRole('heading', { name: 'Quotation', exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.locator('#btn-create-new-quotation').click()
    const catalog = page.locator('#modal-pilih-template')
    await expect(catalog).toBeVisible()
    for (const type of ['surat-penawaran', 'surat-permintaan-barang', 'surat-pesanan', 'surat-perjanjian-jual-beli']) {
      await expect(catalog.locator(`#btn-use-template-tpl-${type}`)).toBeVisible()
    }
    await catalog.getByLabel('Tutup modal pemilihan template').click()
    const search = page.getByPlaceholder(/Cari nomor dokumen/)
    await search.fill('TIDAK-ADA-UAT-999999')
    await expect(page.getByText(/Tidak ada dokumen/i).first()).toBeVisible()
    await search.fill('')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading', { name: 'Quotation', exact: true })).toBeVisible()
  })
}
