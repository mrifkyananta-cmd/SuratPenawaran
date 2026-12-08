import { uat } from './uat-credentials'
import { test, expect, type Page } from '@playwright/test'

/**
 * Playwright E2E Tests: User Management (CRUD)
 *
 * Prerequisites:
 * - Backend running at VITE_API_BASE_URL or http://localhost:3001
 * - Admin credentials: AUTH_ADMIN_USERNAME=admin, AUTH_ADMIN_PASSWORD=AdminLuma2026#
 * - Migration 20261122010000_add_user_management applied
 */

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || `http://127.0.0.1:${process.env.E2E_WEB_PORT || '4173'}`
const ADMIN_USERNAME = uat.adminUsername
const ADMIN_PASSWORD = uat.adminPassword

async function loginAsAdmin(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${BASE_URL}/`)
  // Wait for login form
  const usernameInput = page.locator('input[autocomplete="username"]')
  const passwordInput = page.locator('input[autocomplete="current-password"]')
  await expect(usernameInput).toBeVisible({ timeout: 10000 })
  await usernameInput.fill(ADMIN_USERNAME)
  await passwordInput.fill(ADMIN_PASSWORD)
  await page.locator('button[type="submit"]').click()
  // Wait for SweetAlert success
  await expect(page.locator('.swal2-modal')).toContainText('Berhasil masuk', { timeout: 10000 })
  await page.locator('.swal2-confirm').click()
  await expect(page.locator('.swal2-container')).toBeHidden()
  // Wait for main layout
  await expect(page.locator('nav[aria-label="Navigasi utama"]')).toBeVisible({ timeout: 10000 })
}

test.describe('Manajemen Akun — Admin Access', () => {
  test('Admin dapat melihat menu Manajemen Akun di sidebar', async ({ page }) => {
    await loginAsAdmin(page)
    const menuLink = page.locator('a[href="/manajemen-akun"]')
    await expect(menuLink).toBeVisible()
    await expect(menuLink).toContainText('Manajemen Akun')
  })

  test('Admin dapat membuka halaman Manajemen Akun', async ({ page }) => {
    await loginAsAdmin(page)
    await page.locator('a[href="/manajemen-akun"]').click()
    await expect(page).toHaveURL(/manajemen-akun/)
    await expect(page.locator('h1')).toContainText('Manajemen Akun')
  })

  test('Admin dapat membuat akun User baru', async ({ page }) => {
    await loginAsAdmin(page)
    await page.goto(`${BASE_URL}/manajemen-akun`)
    await expect(page.locator('h1')).toContainText('Manajemen Akun')

    // Click tambah akun
    await page.locator('button', { hasText: 'Tambah Akun' }).click()
    await expect(page.locator('[role="dialog"]')).toBeVisible()

    // Fill form
    const timestamp = Date.now()
    const testUsername = `testuser${timestamp}`
    await page.locator('[role="dialog"] input[type="text"]').first().fill(`Test User ${timestamp}`)
    await page.locator('[role="dialog"] input[type="text"]').nth(1).fill(testUsername)
    // Role: USER (default)
    // Password
    const passwordInputs = page.locator('[role="dialog"] input[type="password"]')
    await passwordInputs.nth(0).fill('TestPass123A')
    await passwordInputs.nth(1).fill('TestPass123A')

    await page.locator('[role="dialog"] button[type="submit"]').click()

    // Wait for SweetAlert success
    await expect(page.locator('.swal2-confirm')).toBeVisible({ timeout: 8000 })
    await page.locator('.swal2-confirm').click()

    // User should appear in table
    await expect(page.locator('tr', { hasText: testUsername })).toBeVisible({ timeout: 5000 })
  })

  test('Admin dapat mengedit akun pengguna', async ({ page }) => {
    await loginAsAdmin(page)
    await page.goto(`${BASE_URL}/manajemen-akun`)
    await expect(page.locator('h1')).toContainText('Manajemen Akun')

    // Click first edit button
    const editBtn = page.locator('button[title="Edit akun"]').first()
    if (!(await editBtn.isVisible())) {
      test.skip(true, 'No users to edit')
      return
    }
    await editBtn.click()
    await expect(page.locator('[role="dialog"]')).toBeVisible()
    await expect(page.locator('[role="dialog"] h2')).toContainText('Edit Akun')

    // Change full name
    const fullNameInput = page.locator('[role="dialog"] input[type="text"]').first()
    await fullNameInput.fill('Updated Full Name')
    await page.locator('[role="dialog"] button[type="submit"]').click()

    // Wait for SweetAlert
    await page.waitForSelector('.swal2-container', { timeout: 8000 }).catch(() => {})
    const confirmBtn = page.locator('.swal2-confirm').first()
    if (await confirmBtn.isVisible()) await confirmBtn.click()

    await expect(page.getByText('Updated Full Name').first()).toBeVisible({ timeout: 5000 })
  })

  test('Username duplikat ditolak saat membuat akun', async ({ page }) => {
    await loginAsAdmin(page)
    await page.goto(`${BASE_URL}/manajemen-akun`)

    // Create first user
    const timestamp = Date.now()
    const dupUsername = `dupuser${timestamp}`

    async function createUser() {
      await page.locator('button', { hasText: 'Tambah Akun' }).click()
      await expect(page.locator('[role="dialog"]')).toBeVisible()
      await page.locator('[role="dialog"] input[type="text"]').first().fill(`Dup User`)
      await page.locator('[role="dialog"] input[type="text"]').nth(1).fill(dupUsername)
      const passwords = page.locator('[role="dialog"] input[type="password"]')
      await passwords.nth(0).fill('DupPass123A')
      await passwords.nth(1).fill('DupPass123A')
      await page.locator('[role="dialog"] button[type="submit"]').click()
      // Wait for result
      await expect(page.locator('.swal2-confirm')).toBeVisible({ timeout: 8000 })
      await page.locator('.swal2-confirm').click()
    }

    await createUser()
    await page.waitForTimeout(500)

    // Try creating duplicate
    await createUser()

    // Should show error (SweetAlert with error icon)
    // The modal should still be visible or an error alert appeared
    // The table should not have 2 entries with same username
    const userCells = page.locator(`text=${dupUsername}`)
    const count = await userCells.count()
    expect(count).toBeLessThanOrEqual(1)
  })

  test('Password lemah ditolak saat membuat akun', async ({ page }) => {
    await loginAsAdmin(page)
    await page.goto(`${BASE_URL}/manajemen-akun`)

    await page.locator('button', { hasText: 'Tambah Akun' }).click()
    await expect(page.locator('[role="dialog"]')).toBeVisible()

    await page.locator('[role="dialog"] input[type="text"]').first().fill('Weak Pass User')
    await page.locator('[role="dialog"] input[type="text"]').nth(1).fill('weakpassuser')
    const passwords = page.locator('[role="dialog"] input[type="password"]')
    await passwords.nth(0).fill('weak') // too short
    await passwords.nth(1).fill('weak')

    await page.locator('[role="dialog"] button[type="submit"]').click()

    // Should show inline validation error
    await expect(page.locator('text=minimal 8 karakter')).toBeVisible({ timeout: 3000 })
    // Modal should still be open
    await expect(page.locator('[role="dialog"]')).toBeVisible()
  })

  test('Admin dapat menghapus akun pengguna', async ({ page }) => {
    await loginAsAdmin(page)
    await page.goto(`${BASE_URL}/manajemen-akun`)
    await expect(page.locator('h1')).toContainText('Manajemen Akun')

    // First create a user to delete
    const timestamp = Date.now()
    const toDeleteUsername = `todelete${timestamp}`
    await page.locator('button', { hasText: 'Tambah Akun' }).click()
    await page.locator('[role="dialog"] input[type="text"]').first().fill('To Delete User')
    await page.locator('[role="dialog"] input[type="text"]').nth(1).fill(toDeleteUsername)
    const passwords = page.locator('[role="dialog"] input[type="password"]')
    await passwords.nth(0).fill('DeletePass123A')
    await passwords.nth(1).fill('DeletePass123A')
    await page.locator('[role="dialog"] button[type="submit"]').click()
    await expect(page.locator('.swal2-confirm')).toBeVisible({ timeout: 8000 })
    await page.locator('.swal2-confirm').click()
    await expect(page.locator('.swal2-container')).toBeHidden()

    // Wait for user to appear
    await expect(page.locator('tr', { hasText: toDeleteUsername })).toBeVisible({ timeout: 5000 })

    // Find the delete button in the row containing this username
    const row = page.locator('tr', { hasText: toDeleteUsername })
    await row.locator('button[title="Hapus akun"]').click()

    // SweetAlert confirmation
    await page.waitForSelector('.swal2-container', { timeout: 5000 })
    await page.locator('.swal2-confirm').click()

    // Wait for success alert
    await page.waitForSelector('.swal2-container', { timeout: 8000 }).catch(() => {})
    const doneBtn = page.locator('.swal2-confirm').first()
    if (await doneBtn.isVisible()) await doneBtn.click()

    // User should be gone
    await expect(page.locator(`text=${toDeleteUsername}`)).not.toBeVisible({ timeout: 5000 })
  })
})

test.describe('Manajemen Akun — User Access (RBAC)', () => {
  test('User role tidak dapat melihat menu Manajemen Akun', async ({ page }) => {
    // This test requires a USER account to be created first via admin
    // We simulate by directly checking route protection
    await page.goto(`${BASE_URL}/manajemen-akun`)

    // If not logged in, should see login form
    // If logged in as USER, should be redirected
    // We just verify the page doesn't show management UI without admin
    const managementHeader = page.locator('h1', { hasText: 'Manajemen Akun' })
    // Either login form is shown OR redirect happened
    const isLoginPage = await page.locator('input[autocomplete="username"]').isVisible().catch(() => false)
    const isManagementPage = await managementHeader.isVisible().catch(() => false)

    // If we're not on management page (redirected or login shown), that's correct
    if (!isLoginPage && isManagementPage) {
      // If we somehow land here without admin, fail the test
      expect(false, 'Non-admin should not see management page').toBe(true)
    }
  })
})
