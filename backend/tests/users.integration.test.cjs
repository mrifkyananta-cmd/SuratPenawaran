'use strict'

/**
 * Backend Integration Test: User Management (CRUD)
 * Run: node backend/tests/users.integration.test.cjs
 *
 * Uses an in-memory mock of Prisma's User model — no real DB needed.
 */

const { test } = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const { once } = require('node:events')
const { createAuthRouter, requireAuth, requireRole, setPrismaClient } = require('../modules/auth.cjs')
const { createUsersRouter, hashPassword } = require('../modules/users.cjs')

// --- In-memory Prisma mock ---
function createPrismaMock() {
  const store = new Map()

  return {
    user: {
      async findFirst({ where }) {
        for (const u of store.values()) {
          const usernameMatch = !where.username || (
            where.username.equals
              ? u.username.toLowerCase() === where.username.equals.toLowerCase()
              : u.username === where.username
          )
          if (usernameMatch) return { ...u }
        }
        return null
      },
      async findUnique({ where }) {
        if (where.id) return store.get(where.id) ? { ...store.get(where.id) } : null
        if (where.username) {
          for (const u of store.values()) {
            if (u.username === where.username) return { ...u }
          }
        }
        return null
      },
      async findMany({ where, orderBy } = {}) {
        let results = [...store.values()]
        if (where) {
          if (where.role) results = results.filter(u => u.role === where.role)
          if (where.id?.not) results = results.filter(u => u.id !== where.id.not)
          if (where.OR) {
            const q = where.OR[0]?.fullName?.contains?.toLowerCase()
            if (q) results = results.filter(u => u.fullName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q))
          }
        }
        return results.map(u => {
          const { passwordHash: _pw, ...rest } = u
          return rest
        })
      },
      async create({ data, select }) {
        // Check unique username
        for (const u of store.values()) {
          if (u.username === data.username) {
            const err = new Error('Unique constraint failed')
            err.code = 'P2002'
            throw err
          }
        }
        const id = data.id || `mock-${Date.now()}-${Math.random().toString(36).slice(2)}`
        const now = new Date().toISOString()
        const user = { ...data, id, createdAt: now, updatedAt: now }
        store.set(id, user)
        if (select) {
          return Object.fromEntries(Object.keys(select).map(k => [k, user[k]]))
        }
        const { passwordHash: _pw, ...rest } = user
        return rest
      },
      async update({ where, data, select }) {
        const user = store.get(where.id)
        if (!user) {
          const err = new Error('Not found')
          err.code = 'P2025'
          throw err
        }
        // Check unique username if changing
        if (data.username && data.username !== user.username) {
          for (const u of store.values()) {
            if (u.id !== where.id && u.username === data.username) {
              const err = new Error('Unique constraint failed')
              err.code = 'P2002'
              throw err
            }
          }
        }
        const updated = { ...user, ...data, updatedAt: new Date().toISOString() }
        store.set(where.id, updated)
        if (select) {
          return Object.fromEntries(Object.keys(select).map(k => [k, updated[k]]))
        }
        const { passwordHash: _pw, ...rest } = updated
        return rest
      },
      async delete({ where }) {
        if (!store.has(where.id)) {
          const err = new Error('Not found')
          err.code = 'P2025'
          throw err
        }
        store.delete(where.id)
        return {}
      },
      async count({ where }) {
        let results = [...store.values()]
        if (where.role) results = results.filter(u => u.role === where.role)
        if (where.status) results = results.filter(u => u.status === where.status)
        if (where.id?.not) results = results.filter(u => u.id !== where.id.not)
        return results.length
      },
    },
  }
}

async function setupServer(prisma) {
  setPrismaClient(prisma)
  const app = express()
  app.use(express.json())
  app.use('/auth', createAuthRouter())
  app.use('/api', createUsersRouter(prisma))

  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}`
  return { server, base }
}

async function loginAs(base, username, password) {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  const body = await res.json()
  return { status: res.status, token: body.token, user: body.user }
}

// === TESTS ===

test('User CRUD: Admin can create, list, edit, delete users', async () => {
  // Set up prisma mock with a pre-seeded ADMIN user (env-var based)
  process.env.AUTH_ADMIN_USERNAME = 'admin_test'
  process.env.AUTH_ADMIN_PASSWORD = 'AdminTest#2026'

  const prisma = createPrismaMock()
  const { server, base } = await setupServer(prisma)

  try {
    // 1. Admin logs in via env-var
    const login = await loginAs(base, 'admin_test', 'AdminTest#2026')
    assert.equal(login.status, 200, 'Admin should log in successfully')
    assert.equal(login.user.role, 'ADMIN')
    const adminToken = login.token
    const authHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }

    // 2. Create a new USER account
    const createRes = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        fullName: 'Budi Santoso',
        username: 'budi.santoso',
        password: 'BudiPass123',
        confirmPassword: 'BudiPass123',
        role: 'USER',
      }),
    })
    assert.equal(createRes.status, 201, 'Should create user with 201')
    const created = await createRes.json()
    assert.equal(created.username, 'budi.santoso')
    assert.equal(created.role, 'USER')
    assert.equal(created.status, 'ACTIVE')
    assert.ok(!created.passwordHash, 'Response must not contain passwordHash')

    // Read a single account by ID
    const detailRes = await fetch(`${base}/api/users/${created.id}`, { headers: authHeaders })
    assert.equal(detailRes.status, 200, 'Should return the created user by ID')
    const detail = await detailRes.json()
    assert.equal(detail.id, created.id)
    assert.equal(detail.username, 'budi.santoso')

    // 3. List users
    const listRes = await fetch(`${base}/api/users`, { headers: authHeaders })
    assert.equal(listRes.status, 200)
    const list = await listRes.json()
    assert.ok(Array.isArray(list))
    assert.ok(list.some(u => u.username === 'budi.santoso'))

    // 4. Created user can log in
    // First, seed the user with correct passwordHash in mock
    const dbUser = await prisma.user.findFirst({ where: { username: { equals: 'budi.santoso' } } })
    assert.ok(dbUser)
    const userLogin = await loginAs(base, 'budi.santoso', 'BudiPass123')
    assert.equal(userLogin.status, 200, 'Created user should be able to log in')
    assert.equal(userLogin.user.role, 'USER')

    // 5. Edit the user (change fullName and role to ADMIN)
    const editRes = await fetch(`${base}/api/users/${created.id}`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ fullName: 'Budi Santoso Updated', role: 'ADMIN' }),
    })
    assert.equal(editRes.status, 200)
    const edited = await editRes.json()
    assert.equal(edited.fullName, 'Budi Santoso Updated')
    assert.equal(edited.role, 'ADMIN')
    assert.ok(!edited.passwordHash, 'Response must not contain passwordHash')

    // 6. Create another USER to test deletion scenarios
    const createRes2 = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        fullName: 'Siti Rahma',
        username: 'siti.rahma',
        password: 'SitiPass456',
        confirmPassword: 'SitiPass456',
        role: 'USER',
      }),
    })
    assert.equal(createRes2.status, 201)
    const created2 = await createRes2.json()

    // 7. Delete the second user
    const deleteRes = await fetch(`${base}/api/users/${created2.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    })
    assert.equal(deleteRes.status, 204, 'Should delete user')

    // Confirm deleted
    const getDeleted = await fetch(`${base}/api/users/${created2.id}`, { headers: authHeaders })
    assert.equal(getDeleted.status, 404)

    console.log('✅ CRUD basic operations: PASSED')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('Security: Duplicate username rejected', async () => {
  process.env.AUTH_ADMIN_USERNAME = 'admin_dup'
  process.env.AUTH_ADMIN_PASSWORD = 'AdminDup#2026'
  const prisma = createPrismaMock()
  const { server, base } = await setupServer(prisma)
  try {
    const { token } = await loginAs(base, 'admin_dup', 'AdminDup#2026')
    const authHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    // Create first user
    const r1 = await fetch(`${base}/api/users`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({ fullName: 'User One', username: 'duplicate', password: 'UniquePass1A', confirmPassword: 'UniquePass1A', role: 'USER' }),
    })
    assert.equal(r1.status, 201)

    // Try creating with same username
    const r2 = await fetch(`${base}/api/users`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({ fullName: 'User Two', username: 'duplicate', password: 'UniquePass2B', confirmPassword: 'UniquePass2B', role: 'USER' }),
    })
    assert.equal(r2.status, 409, 'Duplicate username should return 409')
    const body = await r2.json()
    assert.ok(body.error.includes('Username sudah digunakan'))
    console.log('✅ Duplicate username rejected: PASSED')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('Security: User role cannot access admin endpoints', async () => {
  process.env.AUTH_ADMIN_USERNAME = 'admin_rbac'
  process.env.AUTH_ADMIN_PASSWORD = 'AdminRbac#2026'
  const prisma = createPrismaMock()
  const { server, base } = await setupServer(prisma)
  try {
    const { token: adminToken } = await loginAs(base, 'admin_rbac', 'AdminRbac#2026')
    const adminHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }

    // Admin creates a USER account
    const cr = await fetch(`${base}/api/users`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ fullName: 'Regular User', username: 'regularuser', password: 'RegularPass1A', confirmPassword: 'RegularPass1A', role: 'USER' }),
    })
    assert.equal(cr.status, 201)

    // Log in as the new USER (db user)
    const userLogin = await loginAs(base, 'regularuser', 'RegularPass1A')
    assert.equal(userLogin.status, 200)
    const userHeaders = { Authorization: `Bearer ${userLogin.token}`, 'Content-Type': 'application/json' }

    // Try to list users as USER — should be 403
    const listRes = await fetch(`${base}/api/users`, { headers: userHeaders })
    assert.equal(listRes.status, 403, 'USER role should get 403 on admin endpoints')

    // Try to create user as USER — should be 403
    const createRes = await fetch(`${base}/api/users`, {
      method: 'POST', headers: userHeaders,
      body: JSON.stringify({ fullName: 'Hack User', username: 'hackuser', password: 'HackPass1A', confirmPassword: 'HackPass1A', role: 'ADMIN' }),
    })
    assert.equal(createRes.status, 403, 'USER role should not be able to create users')
    console.log('✅ RBAC enforcement: PASSED')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('Security: Inactive account cannot login', async () => {
  process.env.AUTH_ADMIN_USERNAME = 'admin_inactive'
  process.env.AUTH_ADMIN_PASSWORD = 'AdminInactive#2026'
  const prisma = createPrismaMock()
  const { server, base } = await setupServer(prisma)
  try {
    const { token: adminToken } = await loginAs(base, 'admin_inactive', 'AdminInactive#2026')
    const adminHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }

    // Create user
    const cr = await fetch(`${base}/api/users`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ fullName: 'Inactive User', username: 'inactiveuser', password: 'InactivePass1A', confirmPassword: 'InactivePass1A', role: 'USER' }),
    })
    assert.equal(cr.status, 201)
    const created = await cr.json()

    // Deactivate
    const deactRes = await fetch(`${base}/api/users/${created.id}`, {
      method: 'PUT', headers: adminHeaders,
      body: JSON.stringify({ status: 'INACTIVE' }),
    })
    assert.equal(deactRes.status, 200)

    // Try to login as inactive user
    const loginRes = await loginAs(base, 'inactiveuser', 'InactivePass1A')
    assert.equal(loginRes.status, 401, 'Inactive user should not be able to login')
    console.log('✅ Inactive account blocked: PASSED')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('Security: Admin cannot delete themselves', async () => {
  process.env.AUTH_ADMIN_USERNAME = 'admin_selfdelete'
  process.env.AUTH_ADMIN_PASSWORD = 'AdminSelf#2026'
  const prisma = createPrismaMock()
  // Create the admin in DB mock too
  const adminId = 'admin-self-id'
  await prisma.user.create({
    data: {
      id: adminId,
      fullName: 'Self Admin',
      username: 'admin_selfdelete',
      passwordHash: hashPassword('AdminSelf#2026'),
      role: 'ADMIN',
      status: 'ACTIVE',
    },
  })
  const { server, base } = await setupServer(prisma)
  try {
    const { token: adminToken } = await loginAs(base, 'admin_selfdelete', 'AdminSelf#2026')
    const adminHeaders = { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' }

    // Try to delete self — should be blocked
    const delSelf = await fetch(`${base}/api/users/${adminId}`, {
      method: 'DELETE', headers: adminHeaders,
    })
    assert.equal(delSelf.status, 400, 'Admin should not be able to delete themselves')
    const body = await delSelf.json()
    assert.ok(body.error.includes('akun yang sedang digunakan'))
    console.log('✅ Self-deletion blocked: PASSED')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('Security: Last admin cannot be deleted', async () => {
  process.env.AUTH_ADMIN_USERNAME = 'admin_last'
  process.env.AUTH_ADMIN_PASSWORD = 'AdminLast#2026'
  const prisma = createPrismaMock()
  // Create the only admin in DB
  const adminId = 'admin-last-id'
  await prisma.user.create({
    data: {
      id: adminId,
      fullName: 'Last Admin',
      username: 'admin_last',
      passwordHash: hashPassword('AdminLast#2026'),
      role: 'ADMIN',
      status: 'ACTIVE',
    },
  })
  // Create another admin to log in with (env-var based, not in DB)
  process.env.AUTH_ADMIN_USERNAME = 'env_admin'
  process.env.AUTH_ADMIN_PASSWORD = 'EnvAdmin#2026'
  const { server, base } = await setupServer(prisma)
  try {
    const { token } = await loginAs(base, 'env_admin', 'EnvAdmin#2026')
    const authHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    // Try to delete the only DB admin
    const delRes = await fetch(`${base}/api/users/${adminId}`, {
      method: 'DELETE', headers: authHeaders,
    })
    assert.equal(delRes.status, 400, 'Last admin deletion should be blocked')
    const body = await delRes.json()
    assert.ok(body.error.includes('Admin terakhir'))
    console.log('✅ Last admin deletion blocked: PASSED')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('Security: Last active admin cannot be demoted or deactivated', async () => {
  process.env.AUTH_ADMIN_USERNAME = 'admin_guard'
  process.env.AUTH_ADMIN_PASSWORD = 'AdminGuard#2026'
  const prisma = createPrismaMock()
  const adminId = 'admin-guard-id'
  await prisma.user.create({
    data: {
      id: adminId,
      fullName: 'Guard Admin',
      username: 'admin_guard',
      passwordHash: hashPassword('AdminGuard#2026'),
      role: 'ADMIN',
      status: 'ACTIVE',
    },
  })
  const { server, base } = await setupServer(prisma)
  try {
    const { token } = await loginAs(base, 'admin_guard', 'AdminGuard#2026')
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    const demote = await fetch(`${base}/api/users/${adminId}`, {
      method: 'PUT', headers, body: JSON.stringify({ role: 'USER' }),
    })
    assert.equal(demote.status, 400)

    const deactivate = await fetch(`${base}/api/users/${adminId}`, {
      method: 'PUT', headers, body: JSON.stringify({ status: 'INACTIVE' }),
    })
    assert.equal(deactivate.status, 400)
    console.log('✅ Last active admin guard: PASSED')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('Validation: Weak password rejected', async () => {
  process.env.AUTH_ADMIN_USERNAME = 'admin_pwval'
  process.env.AUTH_ADMIN_PASSWORD = 'AdminPwVal#2026'
  const prisma = createPrismaMock()
  const { server, base } = await setupServer(prisma)
  try {
    const { token } = await loginAs(base, 'admin_pwval', 'AdminPwVal#2026')
    const authHeaders = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    // Too short
    const r1 = await fetch(`${base}/api/users`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({ fullName: 'Test', username: 'testuser', password: 'short', confirmPassword: 'short', role: 'USER' }),
    })
    assert.equal(r1.status, 400)

    // No uppercase
    const r2 = await fetch(`${base}/api/users`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({ fullName: 'Test', username: 'testuser2', password: 'alllowercase1', confirmPassword: 'alllowercase1', role: 'USER' }),
    })
    assert.equal(r2.status, 400)

    // Password mismatch
    const r3 = await fetch(`${base}/api/users`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({ fullName: 'Test', username: 'testuser3', password: 'ValidPass1A', confirmPassword: 'DifferentPass1B', role: 'USER' }),
    })
    assert.equal(r3.status, 400)
    const body3 = await r3.json()
    assert.ok(body3.error.includes('tidak sama'))
    console.log('✅ Weak password validation: PASSED')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('Validation: Unauthenticated request rejected', async () => {
  process.env.AUTH_ADMIN_USERNAME = 'admin_unauth'
  process.env.AUTH_ADMIN_PASSWORD = 'AdminUnauth#2026'
  const prisma = createPrismaMock()
  const { server, base } = await setupServer(prisma)
  try {
    const r = await fetch(`${base}/api/users`)
    assert.equal(r.status, 401, 'Unauthenticated request should return 401')
    console.log('✅ Unauthenticated request blocked: PASSED')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('Self-service: User can register, update profile & password, and admin sees the user', async () => {
  process.env.AUTH_ADMIN_USERNAME = 'admin_manager'
  process.env.AUTH_ADMIN_PASSWORD = 'AdminManager#2026'
  const prisma = createPrismaMock()
  const { server, base } = await setupServer(prisma)
  try {
    // 1. Register a new user
    const regRes = await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Dewi Lestari',
        username: 'dewi.lestari',
        password: 'DewiPassword#2026',
        confirmPassword: 'DewiPassword#2026',
      }),
    })
    assert.equal(regRes.status, 201, 'Registration should succeed')
    const regData = await regRes.json()
    assert.equal(regData.user.username, 'dewi.lestari')
    assert.equal(regData.user.role, 'USER')
    assert.ok(regData.token, 'Should return session token')

    // 2. Duplicate registration rejected
    const dupRes = await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Dewi Lain',
        username: 'dewi.lestari',
        password: 'DewiPassword#2026',
        confirmPassword: 'DewiPassword#2026',
      }),
    })
    assert.equal(dupRes.status, 409, 'Duplicate username should be rejected')

    // 3. Newly registered user can fetch own profile
    const userHeaders = { Authorization: `Bearer ${regData.token}`, 'Content-Type': 'application/json' }
    const profRes = await fetch(`${base}/auth/profile`, { headers: userHeaders })
    assert.equal(profRes.status, 200)
    const profile = await profRes.json()
    assert.equal(profile.fullName, 'Dewi Lestari')
    assert.equal(profile.username, 'dewi.lestari')

    // 4. User can update full name and username
    const updateProfRes = await fetch(`${base}/auth/profile`, {
      method: 'PUT',
      headers: userHeaders,
      body: JSON.stringify({
        fullName: 'Dewi Lestari S.Kom',
        username: 'dewi.baru',
      }),
    })
    assert.equal(updateProfRes.status, 200, 'Profile update should succeed')
    const updatedProfData = await updateProfRes.json()
    assert.equal(updatedProfData.user.fullName, 'Dewi Lestari S.Kom')
    assert.equal(updatedProfData.user.username, 'dewi.baru')
    const updatedToken = updatedProfData.token || regData.token
    const updatedUserHeaders = { Authorization: `Bearer ${updatedToken}`, 'Content-Type': 'application/json' }

    // 5. User can change password
    // Wrong current password should fail
    const wrongPwRes = await fetch(`${base}/auth/profile`, {
      method: 'PUT',
      headers: updatedUserHeaders,
      body: JSON.stringify({
        currentPassword: 'WrongPassword#999',
        newPassword: 'DewiNewPassword#2026',
        confirmPassword: 'DewiNewPassword#2026',
      }),
    })
    assert.equal(wrongPwRes.status, 400, 'Wrong current password should be rejected')

    // Correct current password succeeds
    const changePwRes = await fetch(`${base}/auth/profile`, {
      method: 'PUT',
      headers: updatedUserHeaders,
      body: JSON.stringify({
        currentPassword: 'DewiPassword#2026',
        newPassword: 'DewiNewPassword#2026',
        confirmPassword: 'DewiNewPassword#2026',
      }),
    })
    assert.equal(changePwRes.status, 200, 'Password update should succeed')

    // 6. User can login with new username and new password
    const newLoginRes = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'dewi.baru',
        password: 'DewiNewPassword#2026',
      }),
    })
    assert.equal(newLoginRes.status, 200, 'Login with new credentials should succeed')

    // 7. Admin sees the new registered user with their updated profile in /api/users
    const { token: adminToken } = await loginAs(base, 'admin_manager', 'AdminManager#2026')
    const adminHeaders = { Authorization: `Bearer ${adminToken}` }
    const listRes = await fetch(`${base}/api/users`, { headers: adminHeaders })
    assert.equal(listRes.status, 200)
    const allUsers = await listRes.json()
    const found = allUsers.find(u => u.username === 'dewi.baru')
    assert.ok(found, 'Admin user list should contain the registered & updated user')
    assert.equal(found.fullName, 'Dewi Lestari S.Kom')
    assert.equal(found.role, 'USER')
    assert.equal(found.status, 'ACTIVE')

    console.log('✅ Self-service registration & profile edit with admin connection: PASSED')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})
