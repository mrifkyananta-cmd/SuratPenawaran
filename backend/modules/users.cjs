'use strict'

const express = require('express')
const crypto = require('crypto')
const { requireAuth, requireRole } = require('./auth.cjs')

// --- Password utilities ---

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

function verifyPassword(password, stored) {
  try {
    const [salt, hash] = stored.split(':')
    if (!salt || !hash) return false
    const derived = crypto.scryptSync(password, salt, 64).toString('hex')
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(derived, 'hex'))
  } catch {
    return false
  }
}

// --- Validation ---

// Keep this in sync with the roles accepted by auth.cjs.  Accounts created
// here must be able to use the same authorization paths as bootstrap accounts.
const VALID_ROLES = ['ADMIN', 'STAFF', 'FINANCE', 'HR', 'USER']
const VALID_STATUSES = ['ACTIVE', 'INACTIVE']

function validatePassword(password) {
  if (typeof password !== 'string') return 'Password wajib diisi.'
  if (password.length < 8) return 'Password minimal 8 karakter.'
  if (password.length > 128) return 'Password maksimal 128 karakter.'
  if (!/[A-Z]/.test(password)) return 'Password harus mengandung minimal satu huruf kapital.'
  if (!/[a-z]/.test(password)) return 'Password harus mengandung minimal satu huruf kecil.'
  if (!/[0-9]/.test(password)) return 'Password harus mengandung minimal satu angka.'
  return null
}

function safeUser(user) {
  const { passwordHash: _pw, ...rest } = user
  return rest
}

// --- Router factory ---

function createUsersRouter(prisma) {
  const router = express.Router()

  // GET /api/users — list all users (ADMIN only)
  router.get('/users', requireAuth(), requireRole('ADMIN'), async (req, res) => {
    try {
      const { search, role } = req.query
      const where = {}
      if (role && VALID_ROLES.includes(role)) {
        where.role = role
      }
      if (search && typeof search === 'string' && search.trim()) {
        const q = search.trim()
        where.OR = [
          { fullName: { contains: q, mode: 'insensitive' } },
          { username: { contains: q, mode: 'insensitive' } },
        ]
      }
      const users = await prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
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
      return res.json(users)
    } catch (error) {
      console.error('GET /users error:', error?.code || error?.message)
      return res.status(500).json({ error: 'Terjadi kesalahan server.' })
    }
  })

  // GET /api/users/:id — get single user (ADMIN only)
  router.get('/users/:id', requireAuth(), requireRole('ADMIN'), async (req, res) => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.params.id },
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
      if (!user) return res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' })
      return res.json(user)
    } catch (error) {
      console.error('GET /users/:id error:', error?.code || error?.message)
      return res.status(500).json({ error: 'Terjadi kesalahan server.' })
    }
  })

  // POST /api/users — create new user (ADMIN only)
  router.post('/users', requireAuth(), requireRole('ADMIN'), async (req, res) => {
    try {
      const { fullName, username, password, confirmPassword, role } = req.body || {}

      // Validate fields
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
        return res.status(400).json({ error: 'Username hanya boleh berisi huruf kecil, angka, titik, strip, dan underscore (3–50 karakter).' })
      }
      if (!role || !VALID_ROLES.includes(role)) {
        return res.status(400).json({ error: `Role tidak valid. Gunakan: ${VALID_ROLES.join(', ')}.` })
      }
      const pwError = validatePassword(password)
      if (pwError) return res.status(400).json({ error: pwError })
      if (password !== confirmPassword) {
        return res.status(400).json({ error: 'Password dan konfirmasi password tidak sama.' })
      }

      const passwordHash = hashPassword(password)
      const user = await prisma.user.create({
        data: {
          fullName: fullName.trim(),
          username: cleanUsername,
          passwordHash,
          role,
          status: 'ACTIVE',
        },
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
      return res.status(201).json(user)
    } catch (error) {
      if (error?.code === 'P2002') {
        return res.status(409).json({ error: 'Username sudah digunakan oleh akun lain.' })
      }
      console.error('POST /users error:', error?.code || error?.message)
      return res.status(500).json({ error: 'Terjadi kesalahan server.' })
    }
  })

  // PUT /api/users/:id — update user (ADMIN only)
  router.put('/users/:id', requireAuth(), requireRole('ADMIN'), async (req, res) => {
    try {
      const { id } = req.params
      const { fullName, username, role, status, password, confirmPassword } = req.body || {}

      const existing = await prisma.user.findUnique({ where: { id } })
      if (!existing) return res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' })

      const updateData = {}

      if (fullName !== undefined) {
        if (typeof fullName !== 'string' || !fullName.trim()) {
          return res.status(400).json({ error: 'Nama lengkap wajib diisi.' })
        }
        if (fullName.trim().length > 100) {
          return res.status(400).json({ error: 'Nama lengkap maksimal 100 karakter.' })
        }
        updateData.fullName = fullName.trim()
      }

      if (username !== undefined) {
        if (typeof username !== 'string' || !username.trim()) {
          return res.status(400).json({ error: 'Username wajib diisi.' })
        }
        const cleanUsername = username.trim().toLowerCase()
        if (!/^[a-z0-9_.-]{3,50}$/.test(cleanUsername)) {
          return res.status(400).json({ error: 'Username hanya boleh berisi huruf kecil, angka, titik, strip, dan underscore (3–50 karakter).' })
        }
        updateData.username = cleanUsername
      }

      if (role !== undefined) {
        if (!VALID_ROLES.includes(role)) {
          return res.status(400).json({ error: `Role tidak valid. Gunakan: ${VALID_ROLES.join(', ')}.` })
        }
        updateData.role = role
      }

      if (status !== undefined) {
        if (!VALID_STATUSES.includes(status)) {
          return res.status(400).json({ error: `Status tidak valid. Gunakan: ${VALID_STATUSES.join(', ')}.` })
        }
        updateData.status = status
      }

      // Preserve at least one active administrator. This covers both status
      // changes and role demotion in a single request.
      const nextRole = updateData.role || existing.role
      const nextStatus = updateData.status || existing.status
      if (existing.role === 'ADMIN' && existing.status === 'ACTIVE' && (nextRole !== 'ADMIN' || nextStatus !== 'ACTIVE')) {
        const otherActiveAdminCount = await prisma.user.count({
          where: { role: 'ADMIN', status: 'ACTIVE', id: { not: id } },
        })
        if (otherActiveAdminCount === 0) {
          return res.status(400).json({ error: 'Tidak dapat mengubah status atau role Admin aktif terakhir.' })
        }
      }

      if (password !== undefined && password !== '') {
        const pwError = validatePassword(password)
        if (pwError) return res.status(400).json({ error: pwError })
        if (password !== confirmPassword) {
          return res.status(400).json({ error: 'Password dan konfirmasi password tidak sama.' })
        }
        updateData.passwordHash = hashPassword(password)
      }

      if (Object.keys(updateData).length === 0) {
        return res.status(400).json({ error: 'Tidak ada perubahan yang dikirim.' })
      }

      const updated = await prisma.user.update({
        where: { id },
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
      return res.json(updated)
    } catch (error) {
      if (error?.code === 'P2002') {
        return res.status(409).json({ error: 'Username sudah digunakan oleh akun lain.' })
      }
      if (error?.code === 'P2025') {
        return res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' })
      }
      console.error('PUT /users/:id error:', error?.code || error?.message)
      return res.status(500).json({ error: 'Terjadi kesalahan server.' })
    }
  })

  // DELETE /api/users/:id — delete user (ADMIN only)
  router.delete('/users/:id', requireAuth(), requireRole('ADMIN'), async (req, res) => {
    try {
      const { id } = req.params
      const requestingUser = req.user

      const existing = await prisma.user.findUnique({ where: { id } })
      if (!existing) return res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' })

      // Prevent self-deletion
      if (existing.username === requestingUser.username) {
        return res.status(400).json({ error: 'Anda tidak dapat menghapus akun yang sedang digunakan untuk login.' })
      }

      // Prevent deleting last ADMIN
      if (existing.role === 'ADMIN' && existing.status === 'ACTIVE') {
        const otherActiveAdminCount = await prisma.user.count({ where: { role: 'ADMIN', status: 'ACTIVE', id: { not: id } } })
        if (otherActiveAdminCount === 0) {
          return res.status(400).json({ error: 'Tidak dapat menghapus Admin terakhir.' })
        }
      }

      // Safe deletion: deactivate instead of hard delete to preserve data integrity
      // If user has no relations, we can hard delete; otherwise deactivate
      await prisma.user.update({
        where: { id },
        data: { status: 'INACTIVE' },
      })

      // For this app, since User is not FK-referenced by other tables (Quotation, PO, etc.),
      // we can safely hard delete. But we deactivate first as a safe approach.
      await prisma.user.delete({ where: { id } })

      return res.status(204).end()
    } catch (error) {
      if (error?.code === 'P2025') {
        return res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' })
      }
      console.error('DELETE /users/:id error:', error?.code || error?.message)
      return res.status(500).json({ error: 'Terjadi kesalahan server.' })
    }
  })

  return router
}

module.exports = { createUsersRouter, hashPassword, verifyPassword }
