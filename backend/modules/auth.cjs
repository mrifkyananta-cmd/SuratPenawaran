const express = require('express')
const crypto = require('crypto')

const COOKIE_NAME = 'luma_session'
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000 // 12 hours
// Single-process sessions: restarting the backend invalidates older sessions.
const bootId = crypto.randomUUID()
const revoked = new Map()
const loginAttempts = new Map()
const cleanup = setInterval(() => {
  const now = Date.now()
  for (const [key, expiry] of revoked) if (expiry <= now) revoked.delete(key)
  for (const [key, value] of loginAttempts) if (value.until <= now) loginAttempts.delete(key)
}, 60_000)
cleanup.unref()

// Prisma client reference — injected via setPrismaClient() from server.cjs after DB init
let _prisma = null
function setPrismaClient(prisma) {
  _prisma = prisma
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

function validatePassword(password) {
  if (typeof password !== 'string') return 'Password wajib diisi.'
  if (password.length < 8) return 'Password minimal 8 karakter.'
  if (password.length > 128) return 'Password maksimal 128 karakter.'
  if (!/[A-Z]/.test(password)) return 'Password harus mengandung minimal satu huruf kapital.'
  if (!/[a-z]/.test(password)) return 'Password harus mengandung minimal satu huruf kecil.'
  if (!/[0-9]/.test(password)) return 'Password harus mengandung minimal satu angka.'
  return null
}

async function seedDefaultAdmin(prisma) {
  try {
    const adminUser = (process.env.AUTH_ADMIN_USERNAME || 'admin').trim().toLowerCase()
    const adminPass = process.env.AUTH_ADMIN_PASSWORD
    if (!adminPass || !prisma?.user?.findFirst) return
    const exists = await prisma.user.findFirst({
      where: { username: { equals: adminUser, mode: 'insensitive' } },
    })
    if (!exists) {
      await prisma.user.create({
        data: {
          fullName: 'Administrator',
          username: adminUser,
          passwordHash: hashPassword(adminPass),
          role: 'ADMIN',
          status: 'ACTIVE',
        },
      })
    }
  } catch {
    // Ignore seed errors (e.g. mock DB or table not ready yet)
  }
}

// Verify scrypt-hashed password (from users.cjs)
function verifyPasswordHash(password, stored) {
  try {
    const [salt, hash] = stored.split(':')
    if (!salt || !hash) return false
    const derived = crypto.scryptSync(password, salt, 64).toString('hex')
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(derived, 'hex'))
  } catch {
    return false
  }
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest()
}

function safeEqual(a, b) {
  return crypto.timingSafeEqual(sha256(a), sha256(b))
}

function getAuthSecret() {
  const configured = (process.env.AUTH_SECRET || '').trim()
  if (process.env.NODE_ENV === 'production') {
    if (configured.length < 32) {
      throw new Error('AUTH_SECRET wajib dikonfigurasi (minimal 32 karakter) pada mode production.')
    }
    return configured
  }
  return configured || 'dev-only-luma-auth-secret-do-not-use-in-prod'
}

function getConfiguredUsers() {
  const adminUser = (process.env.AUTH_ADMIN_USERNAME || '').trim()
  const adminPass = process.env.AUTH_ADMIN_PASSWORD || ''
  const staffUser = (process.env.AUTH_STAFF_USERNAME || '').trim()
  const staffPass = process.env.AUTH_STAFF_PASSWORD || ''

  if (process.env.NODE_ENV === 'production') {
    if (!adminUser || adminPass.length < 8) {
      throw new Error('AUTH_ADMIN_USERNAME dan AUTH_ADMIN_PASSWORD (minimal 8 karakter) wajib dikonfigurasi pada mode production.')
    }
    if (!process.env.PAYMENT_VERIFICATION_TOKEN || process.env.PAYMENT_VERIFICATION_TOKEN.trim().length < 8) {
      throw new Error('PAYMENT_VERIFICATION_TOKEN (minimal 8 karakter) wajib dikonfigurasi pada mode production.')
    }
  }

  const users = []
  if (adminUser && adminPass) {
    users.push({ username: adminUser, password: adminPass, role: 'ADMIN' })
  }
  if (staffUser && staffPass && staffUser.toLowerCase() !== adminUser.toLowerCase()) {
    users.push({ username: staffUser, password: staffPass, role: 'STAFF' })
  }
  const financeUser = (process.env.AUTH_FINANCE_USERNAME || '').trim()
  const financePass = process.env.AUTH_FINANCE_PASSWORD || ''
  if (
    financeUser && financePass &&
    !users.some((candidate) => candidate.username.toLowerCase() === financeUser.toLowerCase())
  ) {
    users.push({ username: financeUser, password: financePass, role: 'FINANCE' })
  }
  const hrUser = (process.env.AUTH_HR_USERNAME || '').trim()
  const hrPass = process.env.AUTH_HR_PASSWORD || ''
  if (
    hrUser && hrPass &&
    !users.some((candidate) => candidate.username.toLowerCase() === hrUser.toLowerCase())
  ) {
    users.push({ username: hrUser, password: hrPass, role: 'HR' })
  }
  return users
}

function validateProductionAuthConfig() {
  getAuthSecret()
  getConfiguredUsers()
}

function signToken(user) {
  const secret = getAuthSecret()
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.username,
      role: user.role,
      exp: Date.now() + TOKEN_TTL_MS,
      jti: crypto.randomUUID(),
      bootId,
    }),
    'utf8',
  ).toString('base64url')
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('base64url')
  return `${payload}.${signature}`
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || token.split('.').length !== 2 || revoked.has(token)) return null
  const [payloadB64, sigB64] = token.split('.')
  if (!payloadB64 || !sigB64) return null
  const secret = getAuthSecret()
  const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url')
  if (!safeEqual(sigB64, expectedSig)) return null
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'))
    if (parsed.bootId !== bootId) return null
    if (!parsed || typeof parsed.sub !== 'string' || !['ADMIN', 'STAFF', 'FINANCE', 'HR', 'USER'].includes(parsed.role)) return null
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null
    return { username: parsed.sub, role: parsed.role }
  } catch {
    return null
  }
}

function parseCookies(cookieHeader) {
  const out = {}
  if (!cookieHeader || typeof cookieHeader !== 'string') return out
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx > 0) {
      const key = part.slice(0, idx).trim()
      const val = part.slice(idx + 1).trim()
      try { out[key] = decodeURIComponent(val) } catch { /* Ignore malformed cookies. */ }
    }
  }
  return out
}

function extractToken(req, allowQueryToken = false) {
  const authHeader = req.get('authorization') || ''
  if (/^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim()
  }
  const cookies = parseCookies(req.get('cookie'))
  if (cookies[COOKIE_NAME]) return cookies[COOKIE_NAME]
  if (allowQueryToken && typeof req.query?.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim()
  }
  return null
}

function requireAuth(options = {}) {
  const { allowQueryToken = false } = options
  return (req, res, next) => {
    const token = extractToken(req, allowQueryToken)
    const user = verifyToken(token)
    if (!user) {
      return res.status(401).json({ error: 'Autentikasi diperlukan. Silakan login terlebih dahulu.' })
    }
    req.user = user
    return next()
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Autentikasi diperlukan. Silakan login terlebih dahulu.' })
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Akses ditolak: tindakan ini memerlukan hak akses ${allowedRoles.join(' atau ')}.`,
      })
    }
    return next()
  }
}

function createAuthRouter() {
  const router = express.Router()

  router.post('/login', async (req, res) => {
    const ip = req.ip
    const now = Date.now()
    const attempts = loginAttempts.get(ip)
    if (attempts && attempts.until > now && attempts.count >= 10) {
      res.setHeader('Retry-After', Math.ceil((attempts.until - now) / 1000))
      return res.status(429).json({ error: 'Terlalu banyak percobaan login. Coba kembali dalam 15 menit.' })
    }
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : ''
    const password = typeof req.body?.password === 'string' ? req.body.password : ''
    if (!username || !password) {
      return res.status(400).json({ error: 'Username dan password wajib diisi.' })
    }

    // --- 1. Try DB-managed users first ---
    if (_prisma) {
      try {
        const dbUser = await _prisma.user.findFirst({
          where: { username: { equals: username.toLowerCase(), mode: 'insensitive' } },
        })
        if (dbUser) {
          // User found in DB
          if (dbUser.status === 'INACTIVE') {
            const current = attempts && attempts.until > now ? attempts : { count: 0, until: now + 15 * 60_000 }
            current.count += 1
            loginAttempts.set(ip, current)
            return res.status(401).json({ error: 'Akun ini telah dinonaktifkan. Hubungi Administrator.' })
          }
          const passwordOk = verifyPasswordHash(password, dbUser.passwordHash)
          if (!passwordOk) {
            const current = attempts && attempts.until > now ? attempts : { count: 0, until: now + 15 * 60_000 }
            current.count += 1
            loginAttempts.set(ip, current)
            return res.status(401).json({ error: 'Username atau password tidak valid.' })
          }
          loginAttempts.delete(ip)
          const matched = { username: dbUser.username, role: dbUser.role, fullName: dbUser.fullName }
          const token = signToken(matched)
          const isSecure = process.env.NODE_ENV === 'production'
          res.setHeader(
            'Set-Cookie',
            `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${Math.floor(TOKEN_TTL_MS / 1000)}; SameSite=Lax${isSecure ? '; Secure' : ''}`,
          )
          return res.json({ user: { username: matched.username, role: matched.role, fullName: matched.fullName }, token })
        }
      } catch (dbErr) {
        // DB unavailable — fall through to env-var auth
        console.error('DB auth lookup failed, falling back to env-var auth:', dbErr?.code || dbErr?.message)
      }
    }

    // --- 2. Fall back to env-var configured users ---
    const users = getConfiguredUsers()
    if (!users.length) {
      return res.status(503).json({ error: 'Akun autentikasi belum dikonfigurasi pada backend (AUTH_ADMIN_USERNAME / AUTH_ADMIN_PASSWORD).' })
    }
    const matched = users.find(
      (candidate) => safeEqual(candidate.username.toLowerCase(), username.toLowerCase()) && safeEqual(candidate.password, password),
    )
    if (!matched) {
      const current = attempts && attempts.until > now ? attempts : { count: 0, until: now + 15 * 60_000 }
      current.count += 1
      loginAttempts.set(ip, current)
      return res.status(401).json({ error: 'Username atau password tidak valid.' })
    }
    loginAttempts.delete(ip)
    const token = signToken(matched)
    const isSecure = process.env.NODE_ENV === 'production'
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${Math.floor(TOKEN_TTL_MS / 1000)}; SameSite=Lax${isSecure ? '; Secure' : ''}`,
    )
    return res.json({
      user: { username: matched.username, role: matched.role, fullName: matched.role === 'ADMIN' ? 'Administrator' : matched.username },
      token,
    })
  })

  // POST /api/auth/register — Public self-registration
  router.post('/register', async (req, res) => {
    try {
      if (!_prisma) {
        return res.status(503).json({ error: 'Database belum siap. Coba beberapa saat lagi.' })
      }
      const { fullName, username, password, confirmPassword } = req.body || {}

      if (typeof fullName !== 'string' || !fullName.trim()) {
        return res.status(400).json({ error: 'Nama lengkap wajib diisi.' })
      }
      if (fullName.trim().length > 100) {
        return res.status(400).json({ error: 'Nama lengkap maksimal 100 karakter.' })
      }
      if (typeof username !== 'string' || !username.trim()) {
        return res.status(400).json({ error: 'Username wajib diisi.' })
      }
      const cleanUsername = username.trim().toLowerCase()
      if (!/^[a-z0-9_.-]{3,50}$/.test(cleanUsername)) {
        return res.status(400).json({
          error: 'Username hanya boleh berisi huruf kecil, angka, titik, strip, dan underscore (3–50 karakter).',
        })
      }
      const pwError = validatePassword(password)
      if (pwError) return res.status(400).json({ error: pwError })
      if (password !== confirmPassword) {
        return res.status(400).json({ error: 'Password dan konfirmasi password tidak sama.' })
      }

      // Check unique username
      const existing = await _prisma.user.findFirst({
        where: { username: { equals: cleanUsername, mode: 'insensitive' } },
      })
      if (existing) {
        return res.status(409).json({ error: 'Username sudah digunakan oleh akun lain.' })
      }

      const passwordHash = hashPassword(password)
      const newUser = await _prisma.user.create({
        data: {
          fullName: fullName.trim(),
          username: cleanUsername,
          passwordHash,
          role: 'USER',
          status: 'ACTIVE',
        },
        select: {
          id: true,
          fullName: true,
          username: true,
          role: true,
          status: true,
          createdAt: true,
        },
      })

      const token = signToken({ username: newUser.username, role: newUser.role })
      const isSecure = process.env.NODE_ENV === 'production'
      res.setHeader(
        'Set-Cookie',
        `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${Math.floor(TOKEN_TTL_MS / 1000)}; SameSite=Lax${isSecure ? '; Secure' : ''}`,
      )
      return res.status(201).json({
        message: 'Pendaftaran berhasil.',
        user: { username: newUser.username, role: newUser.role, fullName: newUser.fullName },
        token,
      })
    } catch (error) {
      if (error?.code === 'P2002') {
        return res.status(409).json({ error: 'Username sudah digunakan oleh akun lain.' })
      }
      console.error('POST /register error:', error?.code || error?.message)
      return res.status(500).json({ error: 'Terjadi kesalahan server saat mendaftar.' })
    }
  })

  // GET /api/auth/profile — Get logged in user's profile
  router.get('/profile', requireAuth(), async (req, res) => {
    try {
      const { username, role } = req.user
      let dbUser = null
      if (_prisma) {
        dbUser = await _prisma.user.findFirst({
          where: { username: { equals: username.toLowerCase(), mode: 'insensitive' } },
          select: {
            id: true,
            fullName: true,
            username: true,
            role: true,
            status: true,
            createdAt: true,
            updatedAt: true,
          },
        })
      }
      if (dbUser) {
        return res.json(dbUser)
      }
      // If user came from env vars (e.g. initial admin)
      return res.json({
        id: null,
        fullName: role === 'ADMIN' ? 'Administrator' : username,
        username,
        role,
        status: 'ACTIVE',
        createdAt: new Date().toISOString(),
      })
    } catch (error) {
      console.error('GET /profile error:', error?.code || error?.message)
      return res.status(500).json({ error: 'Gagal mengambil data profil.' })
    }
  })

  // PUT /api/auth/profile — Update logged in user's own profile (password, username, full name)
  router.put('/profile', requireAuth(), async (req, res) => {
    try {
      if (!_prisma) {
        return res.status(503).json({ error: 'Database belum siap. Coba beberapa saat lagi.' })
      }
      const { username: currentUsername, role: currentRole } = req.user
      const { fullName, username: newUsernameInput, currentPassword, newPassword, confirmPassword } = req.body || {}

      let dbUser = await _prisma.user.findFirst({
        where: { username: { equals: currentUsername.toLowerCase(), mode: 'insensitive' } },
      })

      // If user is from env vars but not in DB yet, create user in DB now
      if (!dbUser) {
        const configuredUsers = getConfiguredUsers()
        const envUser = configuredUsers.find((u) => u.username.toLowerCase() === currentUsername.toLowerCase())
        if (!envUser) {
          return res.status(404).json({ error: 'Data pengguna tidak ditemukan.' })
        }
        dbUser = await _prisma.user.create({
          data: {
            fullName: currentRole === 'ADMIN' ? 'Administrator' : currentUsername,
            username: envUser.username.toLowerCase(),
            passwordHash: hashPassword(envUser.password),
            role: currentRole,
            status: 'ACTIVE',
          },
        })
      }

      const updateData = {}

      // 1. Update Full Name
      if (fullName !== undefined) {
        if (typeof fullName !== 'string' || !fullName.trim()) {
          return res.status(400).json({ error: 'Nama lengkap wajib diisi.' })
        }
        if (fullName.trim().length > 100) {
          return res.status(400).json({ error: 'Nama lengkap maksimal 100 karakter.' })
        }
        updateData.fullName = fullName.trim()
      }

      // 2. Update Username
      let finalUsername = dbUser.username
      if (newUsernameInput !== undefined && newUsernameInput.trim().toLowerCase() !== dbUser.username.toLowerCase()) {
        const cleanNewUsername = newUsernameInput.trim().toLowerCase()
        if (!/^[a-z0-9_.-]{3,50}$/.test(cleanNewUsername)) {
          return res.status(400).json({
            error: 'Username hanya boleh berisi huruf kecil, angka, titik, strip, dan underscore (3–50 karakter).',
          })
        }
        const conflict = await _prisma.user.findFirst({
          where: {
            username: { equals: cleanNewUsername, mode: 'insensitive' },
            id: { not: dbUser.id },
          },
        })
        if (conflict) {
          return res.status(409).json({ error: 'Username baru sudah digunakan oleh akun lain.' })
        }
        updateData.username = cleanNewUsername
        finalUsername = cleanNewUsername
      }

      // 3. Update Password
      if (newPassword !== undefined && newPassword !== '') {
        if (!currentPassword) {
          return res.status(400).json({ error: 'Password saat ini wajib diisi untuk mengubah password.' })
        }
        const currentOk = verifyPasswordHash(currentPassword, dbUser.passwordHash)
        if (!currentOk) {
          return res.status(400).json({ error: 'Password saat ini tidak sesuai.' })
        }
        const pwError = validatePassword(newPassword)
        if (pwError) return res.status(400).json({ error: pwError })
        if (newPassword !== confirmPassword) {
          return res.status(400).json({ error: 'Password baru dan konfirmasi password tidak sama.' })
        }
        updateData.passwordHash = hashPassword(newPassword)
      }

      if (Object.keys(updateData).length === 0) {
        return res.status(400).json({ error: 'Tidak ada data yang diubah.' })
      }

      const updated = await _prisma.user.update({
        where: { id: dbUser.id },
        data: updateData,
        select: {
          id: true,
          fullName: true,
          username: true,
          role: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      })

      // If username changed, issue a new token with updated username
      let token = extractToken(req)
      if (finalUsername !== currentUsername) {
        token = signToken({ username: updated.username, role: updated.role })
        const isSecure = process.env.NODE_ENV === 'production'
        res.setHeader(
          'Set-Cookie',
          `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${Math.floor(TOKEN_TTL_MS / 1000)}; SameSite=Lax${isSecure ? '; Secure' : ''}`,
        )
      }

      return res.json({
        message: 'Profil berhasil diperbarui.',
        user: { username: updated.username, role: updated.role, fullName: updated.fullName },
        token,
      })
    } catch (error) {
      if (error?.code === 'P2002') {
        return res.status(409).json({ error: 'Username sudah digunakan oleh akun lain.' })
      }
      console.error('PUT /profile error:', error?.code || error?.message)
      return res.status(500).json({ error: 'Gagal memperbarui profil.' })
    }
  })

  router.post('/logout', (req, res) => {
    const token = extractToken(req)
    if (verifyToken(token)) revoked.set(token, Date.now() + TOKEN_TTL_MS)
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`)
    return res.status(204).end()
  })

  router.get('/me', async (req, res) => {
    const token = extractToken(req, false)
    const user = verifyToken(token)
    if (!user) {
      return res.status(401).json({ authenticated: false, user: null })
    }
    let fullName = user.role === 'ADMIN' ? 'Administrator' : user.username
    if (_prisma) {
      try {
        const dbUser = await _prisma.user.findFirst({
          where: { username: { equals: user.username.toLowerCase(), mode: 'insensitive' } },
          select: { fullName: true },
        })
        if (dbUser?.fullName) fullName = dbUser.fullName
      } catch {}
    }
    return res.json({ authenticated: true, user: { ...user, fullName } })
  })

  return router
}

module.exports = {
  createAuthRouter,
  requireAuth,
  requireRole,
  signToken,
  verifyToken,
  validateProductionAuthConfig,
  setPrismaClient,
}
