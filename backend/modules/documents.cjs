// Document system module (proposal: central document library, master data,
// automatic numbering, change history, role based access, retention).
// Everything here is additive: it does not change existing quotation/PO/invoice behaviour.
const express = require('express')
const multer = require('multer')
const crypto = require('crypto')
const fs = require('fs/promises')
const path = require('path')
const { Prisma } = require('../generated/prisma')
const { requireRole } = require('./auth.cjs')
const { extractText } = require('./document-content.cjs')

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads')

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------
class DocError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function fail(status, message) {
  throw new DocError(status, message)
}

function asyncRoute(handler) {
  return (req, res) =>
    Promise.resolve(handler(req, res)).catch((error) => {
      if (error instanceof DocError) return res.status(error.status).json({ error: error.message })
      if (error?.code === 'P2002') return res.status(409).json({ error: 'Data sudah ada (duplikat).' })
      if (error?.code === 'P2025') return res.status(404).json({ error: 'Data tidak ditemukan.' })
      if (error?.code === 'P2023') return res.status(400).json({ error: 'ID tidak valid.' })
      console.error('Document API request failed:', error?.code || error?.name || 'unknown error', error?.message)
      return res.status(500).json({ error: 'Terjadi kesalahan server. Silakan coba kembali.' })
    })
}

function str(value, max = 500) {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, max)
}

function requiredStr(value, label, max = 250) {
  const out = str(value, max + 1)
  if (!out || out.length > max) fail(400, `${label} wajib diisi (maksimal ${max} karakter).`)
  return out
}

function optionalStr(value, max = 2000) {
  const out = str(value, max)
  return out || null
}

function validDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function optionalDate(value, label) {
  if (value == null || value === '') return null
  if (!validDateOnly(value)) fail(400, `${label} tidak valid (format YYYY-MM-DD).`)
  return new Date(`${value}T00:00:00.000Z`)
}

function normalizeDirection(value, fallback) {
  const upper = typeof value === 'string' ? value.trim().toUpperCase() : ''
  return upper === 'IN' || upper === 'OUT' ? upper : fallback
}

const CONFIDENTIAL_ROLES = ['ADMIN', 'FINANCE']
const canSeeConfidential = (user) => CONFIDENTIAL_ROLES.includes(user?.role)

// ---------------------------------------------------------------------------
// Automatic numbering: <PREFIX>-<IN|OUT>-<YYYYMM>-<0000>, sequence per type + direction + period
// ---------------------------------------------------------------------------
const DOC_TYPES = {
  QUOTATION: { prefix: 'QT', model: 'quotation', field: 'number' },
  PURCHASE_ORDER: { prefix: 'PO', model: 'purchaseOrder', field: 'poNumber' },
  INVOICE: { prefix: 'INV', model: 'invoice', field: 'number' },
}

function periodOf(dateStr) {
  const base = validDateOnly(dateStr) ? dateStr : new Date().toISOString().slice(0, 10)
  return base.slice(0, 4) + base.slice(5, 7)
}

function sequenceKey(type, direction, period) {
  return `${type}:${direction}:${period}`
}

function formatNumber(type, direction, period, seq) {
  return `${DOC_TYPES[type].prefix}-${direction}-${period}-${String(seq).padStart(4, '0')}`
}

function docConfig(type) {
  const config = DOC_TYPES[type]
  if (!config) fail(400, 'Jenis dokumen untuk penomoran tidak valid.')
  return config
}

async function numberTaken(db, type, number) {
  const config = docConfig(type)
  const found = await db[config.model].findFirst({
    where: { [config.field]: { equals: number, mode: 'insensitive' } },
    select: { id: true },
  })
  if (found) return true
  if (type === 'PURCHASE_ORDER') {
    const letter = await db.letterDocument.findFirst({
      where: { type: 'SURAT_PESANAN', number: { equals: number, mode: 'insensitive' } },
      select: { id: true },
    })
    if (letter) return true
  }
  return false
}

// Consume the next number (atomic increment, safe for concurrent requests).
async function generateNumber(db, type, direction, dateStr) {
  docConfig(type)
  const dir = normalizeDirection(direction, 'OUT')
  const period = periodOf(dateStr)
  const key = sequenceKey(type, dir, period)
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    let row
    try {
      row = await db.documentSequence.upsert({
        where: { key },
        update: { lastValue: { increment: 1 } },
        create: { key, lastValue: 1 },
      })
    } catch (error) {
      if (error?.code === 'P2002') continue
      throw error
    }
    const candidate = formatNumber(type, dir, period, row.lastValue)
    if (!(await numberTaken(db, type, candidate))) return candidate
  }
  fail(500, 'Gagal membuat nomor dokumen otomatis.')
}

// Preview only (does not consume the sequence).
async function previewNumber(db, type, direction, dateStr) {
  docConfig(type)
  const dir = normalizeDirection(direction, 'OUT')
  const period = periodOf(dateStr)
  const row = await db.documentSequence.findUnique({ where: { key: sequenceKey(type, dir, period) } })
  let seq = (row?.lastValue || 0) + 1
  for (let i = 0; i < 1000; i += 1) {
    const candidate = formatNumber(type, dir, period, seq)
    if (!(await numberTaken(db, type, candidate))) return candidate
    seq += 1
  }
  fail(500, 'Gagal membuat pratinjau nomor dokumen.')
}

// When a user keeps the previewed number (or types one in our format), keep the sequence ahead of it.
async function noteManualNumber(db, type, number) {
  const config = DOC_TYPES[type]
  const match = new RegExp(`^${config.prefix}-(IN|OUT)-(\\d{6})-(\\d{1,9})$`).exec(number)
  if (!match) return
  const [, dir, period, seqText] = match
  const seq = Number(seqText)
  const key = sequenceKey(type, dir, period)
  const updated = await db.documentSequence.updateMany({ where: { key, lastValue: { lt: seq } }, data: { lastValue: seq } })
  if (updated.count === 0) {
    await db.documentSequence.create({ data: { key, lastValue: seq } }).catch((error) => {
      if (error?.code !== 'P2002') throw error
    })
  }
}

// Returns the number to store: provided one (normalized) or an auto-generated one.
async function resolveDocumentNumber(db, { type, direction, date, number, upperCase = false }) {
  const provided = typeof number === 'string' ? number.trim() : ''
  if (!provided) return generateNumber(db, type, direction, date)
  const normalized = upperCase ? provided.toUpperCase() : provided
  const autoFormat = new RegExp(`^${DOC_TYPES[type].prefix}-(IN|OUT)-\\d{6}-\\d{1,9}$`, 'i').test(normalized)
  // A previewed automatic number that someone else used in the meantime is replaced by the next free one.
  if (autoFormat && (await numberTaken(db, type, normalized))) return generateNumber(db, type, direction, date)
  await noteManualNumber(db, type, normalized.toUpperCase()).catch(() => {})
  return normalized
}

// ---------------------------------------------------------------------------
// Audit trail (who / when / what changed)
// ---------------------------------------------------------------------------
const ENTITY_ROUTES = {
  quotations: { model: 'quotation', label: 'Quotation', numberField: 'number', items: true },
  'purchase-orders': { model: 'purchaseOrder', label: 'Purchase Order', numberField: 'poNumber' },
  invoices: { model: 'invoice', label: 'Invoice', numberField: 'number', items: true },
  payments: { model: 'payment', label: 'Bukti Bayar', numberField: 'reference' },
  library: { model: 'libraryDocument', label: 'Library', numberField: 'number' },
  parties: { model: 'party', label: 'Data Induk', numberField: 'name' },
  'price-items': { model: 'priceItem', label: 'Daftar Harga', numberField: 'description' },
}

const NO_ID_SEGMENTS = new Set(['import-legacy', 'overpayment-case', 'meta'])
const DIFF_IGNORE = new Set(['updatedAt', 'createdAt', 'payload'])
const DIFF_OPAQUE = new Set(['signatureImage', 'stampImage'])

function plain(value) {
  return value == null ? null : JSON.parse(JSON.stringify(value))
}

function itemsSummary(items) {
  if (!Array.isArray(items)) return undefined
  return items
    .map((item) => `${item.description} | ${Number(item.quantity)} ${item.unit} x ${Number(item.unitPrice)} - diskon ${Number(item.discount || 0)} pajak ${Number(item.taxRate || 0)}%`)
    .sort()
    .join('\n')
}

function snapshot(row) {
  const data = plain(row)
  if (!data) return null
  if (Array.isArray(data.items)) data.items = itemsSummary(data.items)
  // Drop relations/derived objects: keep scalar values only.
  for (const key of Object.keys(data)) {
    if (data[key] !== null && typeof data[key] === 'object' && !Array.isArray(data[key])) delete data[key]
    if (Array.isArray(data[key]) && key !== 'tags') delete data[key]
  }
  return data
}

function clip(value) {
  if (typeof value === 'string' && value.length > 300) return `${value.slice(0, 300)}…`
  return value
}

function diffSnapshots(before, after) {
  const changes = {}
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})])
  for (const key of keys) {
    if (DIFF_IGNORE.has(key)) continue
    const a = before ? before[key] : undefined
    const b = after ? after[key] : undefined
    if (JSON.stringify(a) === JSON.stringify(b)) continue
    changes[key] = DIFF_OPAQUE.has(key) ? { from: a ? '(ada)' : '(kosong)', to: b ? '(ada)' : '(kosong)' } : { from: a ?? null, to: b ?? null }
  }
  return changes
}

async function loadEntity(prisma, route, id) {
  if (!id) return null
  try {
    return await prisma[route.model].findUnique({ where: { id }, ...(route.items ? { include: { items: true } } : {}) })
  } catch {
    return null
  }
}

function partyFromRecord(routeModel, record) {
  if (!record) return null
  if (routeModel === 'quotation') return { name: record.recipient, type: record.direction === 'IN' ? 'SUPPLIER' : 'CUSTOMER' }
  if (routeModel === 'invoice') return { name: record.customerName, type: record.direction === 'IN' ? 'SUPPLIER' : 'CUSTOMER' }
  if (routeModel === 'purchaseOrder') return { name: record.recipient, type: record.direction === 'OUT' ? 'SUPPLIER' : 'CUSTOMER' }
  return null
}

// Master data auto-capture: a customer/supplier typed once is remembered.
async function capturePartyFromRecord(prisma, routeModel, record) {
  const party = partyFromRecord(routeModel, record)
  const name = str(party?.name || '', 250)
  if (!name) return
  await prisma.party.upsert({ where: { type_name: { type: party.type, name } }, update: {}, create: { type: party.type, name } })
}

function createAuditMiddleware(prisma) {
  return async (req, res, next) => {
    try {
      if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.user) return next()
      const parts = req.path.split('/').filter(Boolean)
      const route = ENTITY_ROUTES[parts[0]]
      if (parts[0] === 'invoices' && req.method === 'PUT') return next() // version recorded in the same DB transaction
      if (!route) return next()
      const id = parts[1] && !NO_ID_SEGMENTS.has(parts[1]) ? parts[1] : null
      const sub = parts.slice(id ? 2 : 1).join('/')
      let action
      if (!id && req.method === 'POST') action = 'CREATE'
      else if (req.method === 'DELETE' && !sub) action = 'DELETE'
      else if (req.method === 'DELETE') action = sub.startsWith('attachments') ? 'ATTACHMENT_DELETE' : `DELETE_${sub.toUpperCase()}`
      else if (req.method === 'POST' && sub) action = sub.startsWith('attachments') ? 'ATTACHMENT_ADD' : sub.toUpperCase()
      else if (sub) action = sub.toUpperCase().replace(/[^A-Z_]/g, '_')
      else action = 'UPDATE'

      const beforeRow = id ? await loadEntity(prisma, route, id) : null
      const before = snapshot(beforeRow)
      let captured
      const originalJson = res.json.bind(res)
      res.json = (body) => {
        captured = body
        return originalJson(body)
      }

      res.on('finish', () => {
        if (res.statusCode >= 400) return
        void (async () => {
          try {
            const entityId = id || (captured && typeof captured.id === 'string' ? captured.id : null)
            // Use the response of this mutation; a subsequent request may already have changed the DB.
            const afterRow = action === 'DELETE' ? null
              : captured?.id === (id || captured?.id) && (!sub || sub === 'status')
                ? { ...beforeRow, ...captured }
                : (id ? await loadEntity(prisma, route, id) : captured)
            const after = snapshot(afterRow)
            const numberSource = afterRow || beforeRow || {}
            const entityNumber = numberSource[route.numberField] ? String(numberSource[route.numberField]).slice(0, 200) : null
            let changes
            if (action === 'CREATE') changes = { _created: Object.fromEntries(Object.entries(after || {}).filter(([k, v]) => !DIFF_IGNORE.has(k) && !DIFF_OPAQUE.has(k) && v !== null && v !== '').slice(0, 12).map(([k, v]) => [k, clip(v)])) }
            else if (action === 'DELETE') changes = { _deleted: true }
            else changes = diffSnapshots(before, after)
            if (action === 'UPDATE' && Object.keys(changes).length === 0) changes = { _note: 'Disimpan tanpa perubahan data.' }
            await prisma.auditLog.create({
              data: {
                entityType: route.label,
                entityId,
                entityNumber,
                action,
                actor: req.user.username,
                actorRole: req.user.role,
                changes,
              },
            })
            if (action !== 'DELETE' && afterRow) await capturePartyFromRecord(prisma, route.model, afterRow)
          } catch (error) {
            console.error('Audit log failed:', error?.code || error?.name || 'unknown')
          }
        })()
      })
      return next()
    } catch (error) {
      return next(error)
    }
  }
}

// ---------------------------------------------------------------------------
// Library (uploads + automatic listing of generated documents)
// ---------------------------------------------------------------------------
const LIBRARY_CATEGORIES = {
  QUOTATION: 'Quotation',
  PURCHASE_ORDER: 'Purchase Order',
  INVOICE: 'Invoice',
  FAKTUR_PAJAK: 'Faktur Pajak',
  SURAT_JALAN: 'Surat Jalan',
  SPK: 'SPK',
  LAINNYA: 'Dokumen Lainnya',
  SURAT: 'Surat',
}
const UPLOAD_CATEGORIES = ['QUOTATION', 'PURCHASE_ORDER', 'INVOICE', 'FAKTUR_PAJAK', 'SURAT_JALAN', 'SPK', 'LAINNYA']
const RETENTION_YEARS = { FAKTUR_PAJAK: 10, DEFAULT: 5 }
const MISTAKE_WINDOW_MS = 24 * 60 * 60 * 1000
const CALC_RULES_PATH = path.join(process.env.DOCUMENT_DATA_DIR || path.join(__dirname, '..', 'data'), 'calculation-rules.json')
const DEFAULT_CALC_RULES = {
  defaultTaxRate: 11,
  defaultValidityDays: 30,
  retentionYears: { ...RETENTION_YEARS },
}

async function readCalculationRules() {
  try {
    const raw = await fs.readFile(CALC_RULES_PATH, 'utf8')
    const parsed = JSON.parse(raw)
    const defaultTaxRate = Number(parsed?.defaultTaxRate)
    const defaultValidityDays = Number.parseInt(String(parsed?.defaultValidityDays ?? 30), 10)
    const fpYears = Number.parseInt(String(parsed?.retentionYears?.FAKTUR_PAJAK ?? RETENTION_YEARS.FAKTUR_PAJAK), 10)
    const defYears = Number.parseInt(String(parsed?.retentionYears?.DEFAULT ?? RETENTION_YEARS.DEFAULT), 10)
    return {
      defaultTaxRate: Number.isFinite(defaultTaxRate) && defaultTaxRate >= 0 && defaultTaxRate <= 100 ? defaultTaxRate : DEFAULT_CALC_RULES.defaultTaxRate,
      defaultValidityDays: Number.isFinite(defaultValidityDays) && defaultValidityDays >= 1 && defaultValidityDays <= 3650 ? defaultValidityDays : DEFAULT_CALC_RULES.defaultValidityDays,
      retentionYears: {
        FAKTUR_PAJAK: Number.isFinite(fpYears) && fpYears >= 1 && fpYears <= 50 ? fpYears : RETENTION_YEARS.FAKTUR_PAJAK,
        DEFAULT: Number.isFinite(defYears) && defYears >= 1 && defYears <= 50 ? defYears : RETENTION_YEARS.DEFAULT,
      },
    }
  } catch {
    return { ...DEFAULT_CALC_RULES, retentionYears: { ...RETENTION_YEARS } }
  }
}

async function writeCalculationRules(input) {
  const current = await readCalculationRules()
  const nextTax = input?.defaultTaxRate !== undefined ? Number(input.defaultTaxRate) : current.defaultTaxRate
  if (!Number.isFinite(nextTax) || nextTax < 0 || nextTax > 100) fail(400, 'Tarif PPN default harus antara 0 dan 100%.')
  const nextValidity = input?.defaultValidityDays !== undefined ? Number.parseInt(String(input.defaultValidityDays), 10) : current.defaultValidityDays
  if (!Number.isFinite(nextValidity) || nextValidity < 1 || nextValidity > 3650) fail(400, 'Masa berlaku default tidak valid.')
  const fpYears = input?.retentionYears?.FAKTUR_PAJAK !== undefined
    ? Number.parseInt(String(input.retentionYears.FAKTUR_PAJAK), 10)
    : current.retentionYears.FAKTUR_PAJAK
  const defYears = input?.retentionYears?.DEFAULT !== undefined
    ? Number.parseInt(String(input.retentionYears.DEFAULT), 10)
    : current.retentionYears.DEFAULT
  if (!Number.isFinite(fpYears) || fpYears < 1 || fpYears > 50 || !Number.isFinite(defYears) || defYears < 1 || defYears > 50) {
    fail(400, 'Masa simpan dokumen harus antara 1 dan 50 tahun.')
  }
  const updated = {
    defaultTaxRate: Number(nextTax.toFixed(2)),
    defaultValidityDays: nextValidity,
    retentionYears: { FAKTUR_PAJAK: fpYears, DEFAULT: defYears },
  }
  await fs.mkdir(path.dirname(CALC_RULES_PATH), { recursive: true })
  const temporaryPath = `${CALC_RULES_PATH}.${crypto.randomUUID()}.tmp`
  await fs.writeFile(temporaryPath, JSON.stringify(updated, null, 2), 'utf8')
  await fs.rename(temporaryPath, CALC_RULES_PATH)
  return updated
}

const LIB_MIME = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
}

const libraryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!LIB_MIME[file.mimetype]) {
      const error = new Error('File tidak didukung. Gunakan PDF, DOCX, XLSX, PNG, JPG, atau WEBP.')
      error.status = 400
      return callback(error)
    }
    return callback(null, true)
  },
})

function fileSignatureValid(file) {
  const bytes = file?.buffer
  if (!bytes?.length) return false
  switch (file.mimetype) {
    case 'image/png': return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    case 'image/jpeg': return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    case 'image/webp': return bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'
    case 'application/pdf': return bytes.subarray(0, 5).toString() === '%PDF-'
    default: return bytes.subarray(0, 2).toString() === 'PK'
  }
}

async function retentionDate(category, baseDate) {
  const { retentionYears } = await readCalculationRules()
  const years = retentionYears[category] || retentionYears.DEFAULT
  const base = baseDate instanceof Date && Number.isFinite(baseDate.getTime()) ? new Date(baseDate) : new Date()
  base.setUTCFullYear(base.getUTCFullYear() + years)
  return base
}

function parseTags(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []
  return [...new Set(list.map((tag) => String(tag).trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 20)
}

function parseBool(value) {
  return value === true || value === 'true' || value === '1' || value === 'on'
}

function isoDay(value) {
  if (!value) return null
  if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null
  return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : null
}

const STATUS_LABELS = {
  RECEIVED: 'Diterima',
  CANCELLED: 'Dibatalkan',
  DRAFT: 'Draft',
  ISSUED: 'Diterbitkan',
}

function uploadItem(row) {
  return {
    key: `upload:${row.id}`,
    source: 'upload',
    id: row.id,
    category: row.category,
    categoryLabel: LIBRARY_CATEGORIES[row.category] || row.category,
    direction: row.direction || null,
    number: row.number || '',
    title: row.title,
    partyName: row.partyName || '',
    date: isoDay(row.documentDate) || isoDay(row.createdAt),
    status: row.status,
    tags: row.tags || [],
    notes: row.notes || '',
    confidential: row.confidential,
    systemManaged: Boolean(row.systemManaged),
    fileUrl: row.url,
    fileName: row.originalName,
    mimeType: row.mimeType,
    size: row.size,
    retainUntil: isoDay(row.retainUntil),
    uploadedBy: row.uploadedBy || null,
    openPath: null,
    relations: { quotationId: row.quotationId, purchaseOrderId: row.purchaseOrderId, invoiceId: row.invoiceId },
  }
}

function containsAny(fields, q) {
  return { OR: fields.map((field) => field(q)) }
}

async function loadLibraryItems(prisma, user, query) {
  const q = str(query.q, 200)
  const insensitive = (q) => ({ contains: q, mode: 'insensitive' })
  const includeConfidential = canSeeConfidential(user)

  const uploadWhere = {
    ...(includeConfidential ? {} : { confidential: false }),
    ...(q
      ? {
          OR: [
            { title: insensitive(q) },
            { number: insensitive(q) },
            { partyName: insensitive(q) },
            { notes: insensitive(q) },
            { originalName: insensitive(q) },
            { searchText: insensitive(q) },
            { tags: { has: q.toLowerCase() } },
          ],
        }
      : {}),
  }
  const quotationWhere = q
    ? containsAny(
        [
          (v) => ({ number: insensitive(v) }),
          (v) => ({ recipient: insensitive(v) }),
          (v) => ({ title: insensitive(v) }),
          (v) => ({ notes: insensitive(v) }),
          (v) => ({ introduction: insensitive(v) }),
          (v) => ({ items: { some: { description: insensitive(v) } } }),
        ],
        q,
      )
    : {}
  const poWhere = q
    ? containsAny([(v) => ({ poNumber: insensitive(v) }), (v) => ({ recipient: insensitive(v) }), (v) => ({ notes: insensitive(v) })], q)
    : {}
  const invoiceWhere = q
    ? containsAny(
        [
          (v) => ({ number: insensitive(v) }),
          (v) => ({ customerName: insensitive(v) }),
          (v) => ({ notes: insensitive(v) }),
          (v) => ({ items: { some: { description: insensitive(v) } } }),
        ],
        q,
      )
    : {}

  const [uploads, quotations, purchaseOrders, invoices, letters, paymentProofs] = await Promise.all([
    prisma.libraryDocument.findMany({ where: uploadWhere, orderBy: { createdAt: 'desc' }, take: 1000 }),
    prisma.quotation.findMany({ where: quotationWhere, include: { attachments: true }, orderBy: { createdAt: 'desc' }, take: 1000 }),
    prisma.purchaseOrder.findMany({ where: poWhere, include: { attachments: true }, orderBy: { createdAt: 'desc' }, take: 1000 }),
    prisma.invoice.findMany({ where: invoiceWhere, orderBy: { createdAt: 'desc' }, take: 1000 }),
    prisma.letterDocument.findMany({
      where: q ? containsAny([(v) => ({ number: insensitive(v) }), (v) => ({ title: insensitive(v) }), (v) => ({ partyName: insensitive(v) })], q) : {},
      orderBy: { updatedAt: 'desc' },
      take: 1000,
    }),
    prisma.paymentAttachment.findMany({
      where: q ? { OR: [{ name: insensitive(q) }, { payment: { reference: insensitive(q) } }, { payment: { invoice: { number: insensitive(q) } } }] } : {},
      include: { payment: { include: { invoice: true } } }, orderBy: { uploadedAt: 'desc' }, take: 1000,
    }),
  ])

  const items = uploads.map(uploadItem)

  for (const quote of quotations) {
    const date = isoDay(quote.date) || isoDay(quote.createdAt)
    items.push({
      key: `quotation:${quote.id}`, source: 'quotation', id: quote.id, category: 'QUOTATION', categoryLabel: 'Quotation',
      direction: quote.direction, number: quote.number, title: quote.title || `Quotation ${quote.number}`, partyName: quote.recipient,
      date, status: quote.status, tags: [], notes: quote.notes || '', confidential: false, fileUrl: null, fileName: null, mimeType: null,
      size: null, retainUntil: isoDay(await retentionDate('QUOTATION', new Date(`${date}T00:00:00.000Z`))), uploadedBy: null, openPath: '/quotation',
      relations: { quotationId: quote.id },
    })
    for (const att of quote.attachments) {
      items.push({
        key: `quotation-attachment:${att.id}`, source: 'attachment', id: att.id, category: 'QUOTATION', categoryLabel: 'Quotation',
        direction: quote.direction, number: quote.number, title: att.name, partyName: quote.recipient, date: isoDay(att.uploadedAt),
        status: 'Lampiran', tags: [], notes: '', confidential: false, fileUrl: att.url, fileName: att.name, mimeType: att.mimeType, size: att.size,
        retainUntil: null, uploadedBy: null, openPath: '/quotation', relations: { quotationId: quote.id },
      })
    }
  }

  for (const po of purchaseOrders) {
    const date = isoDay(po.date)
    items.push({
      key: `purchase-order:${po.id}`, source: 'purchase-order', id: po.id, category: 'PURCHASE_ORDER', categoryLabel: 'Purchase Order',
      direction: po.direction, number: po.poNumber, title: `Purchase Order ${po.poNumber}`, partyName: po.recipient, date,
      status: po.status === 'CANCELLED' ? 'Dibatalkan' : po.direction === 'OUT' ? 'Diterbitkan' : (STATUS_LABELS[po.status] || po.status), tags: [], notes: po.notes || '', confidential: false, fileUrl: null, fileName: null,
      mimeType: null, size: null, retainUntil: isoDay(await retentionDate('PURCHASE_ORDER', po.date)), uploadedBy: null, openPath: '/po',
      relations: { purchaseOrderId: po.id, quotationId: po.quotationId },
    })
    for (const att of po.attachments) {
      items.push({
        key: `po-attachment:${att.id}`, source: 'attachment', id: att.id, category: 'PURCHASE_ORDER', categoryLabel: 'Purchase Order',
        direction: po.direction, number: po.poNumber, title: att.name, partyName: po.recipient, date: isoDay(att.uploadedAt), status: 'Lampiran',
        tags: [], notes: '', confidential: false, fileUrl: att.url, fileName: att.name, mimeType: att.mimeType, size: att.size, retainUntil: null,
        uploadedBy: null, openPath: '/po', relations: { purchaseOrderId: po.id },
      })
    }
  }

  for (const invoice of invoices) {
    const baseDate = invoice.issueDate || invoice.createdAt
    const archive = uploads.find(doc => doc.systemManaged && doc.invoiceId === invoice.id)
    items.push({
      key: `invoice:${invoice.id}`, source: 'invoice', id: invoice.id, category: 'INVOICE', categoryLabel: 'Invoice',
      direction: invoice.direction, number: invoice.number, title: `Invoice ${invoice.number}`, partyName: invoice.customerName,
      date: isoDay(baseDate), status: STATUS_LABELS[invoice.status] || invoice.status, tags: [], notes: invoice.notes || '', confidential: false,
      fileUrl: archive?.url || null, fileName: archive?.originalName || null, mimeType: archive?.mimeType || null, size: archive?.size || null, retainUntil: isoDay(await retentionDate('INVOICE', baseDate)), uploadedBy: null,
      openPath: '/invoice', relations: { invoiceId: invoice.id, purchaseOrderId: invoice.purchaseOrderId, quotationId: invoice.quotationId },
    })
  }

  for (const proof of paymentProofs) {
    const invoice = proof.payment.invoice
    items.push({ key: `payment-attachment:${proof.id}`, source: 'attachment', id: proof.id, category: 'LAINNYA', categoryLabel: 'Bukti Pembayaran',
      direction: invoice.direction, number: proof.payment.reference || invoice.number, title: proof.name, partyName: invoice.customerName,
      date: isoDay(proof.uploadedAt), status: proof.payment.status, tags: ['bukti-pembayaran'], notes: '', confidential: false,
      fileUrl: proof.url, fileName: proof.name, mimeType: proof.mimeType, size: proof.size, retainUntil: null, uploadedBy: null,
      openPath: '/bukti-bayar', relations: { invoiceId: invoice.id },
    })
  }

  for (const letter of letters) {
    items.push({
      key: `letter:${letter.id}`, source: 'letter', id: letter.id, category: 'SURAT', categoryLabel: 'Surat', direction: null,
      number: letter.number, title: letter.title, partyName: letter.partyName, date: isoDay(letter.date) || isoDay(letter.createdAt),
      status: letter.status, tags: [], notes: '', confidential: false, fileUrl: null, fileName: null, mimeType: null, size: null,
      retainUntil: null, uploadedBy: null, openPath: '/quotation', relations: { purchaseOrderId: letter.purchaseOrderId },
    })
  }

  const category = str(query.category, 50).toUpperCase()
  const direction = normalizeDirection(query.direction, '')
  const status = str(query.status, 80).toLowerCase()
  const party = str(query.party, 200).toLowerCase()
  const source = str(query.source, 40)
  const quotationId = str(query.quotationId, 100)
  const purchaseOrderId = str(query.purchaseOrderId, 100)
  const invoiceId = str(query.invoiceId, 100)
  const from = validDateOnly(query.from) ? query.from : null
  const to = validDateOnly(query.to) ? query.to : null

  return items
    .filter((item) => {
      if (!category) return true
      if (category === 'DOKUMEN_LAIN_KUMPULAN') {
        return ['FAKTUR_PAJAK', 'SURAT_JALAN', 'SPK', 'LAINNYA'].includes(item.category) || item.source === 'upload' || item.source === 'attachment'
      }
      return item.category === category
    })
    .filter((item) => !direction || item.direction === direction)
    .filter((item) => !status || item.status.toLowerCase() === status)
    .filter((item) => !party || item.partyName.toLowerCase().includes(party))
    .filter((item) => !source || item.source === source)
    .filter((item) => !quotationId || item.relations?.quotationId === quotationId)
    .filter((item) => !purchaseOrderId || item.relations?.purchaseOrderId === purchaseOrderId)
    .filter((item) => !invoiceId || item.relations?.invoiceId === invoiceId)
    .filter((item) => !from || (item.date && item.date >= from))
    .filter((item) => !to || (item.date && item.date <= to))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
}

function createLibraryRouter(prisma) {
  const router = express.Router()

  router.get('/library', asyncRoute(async (req, res) => {
    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit || '500'), 10) || 500, 1), 2000)
    const items = await loadLibraryItems(prisma, req.user, req.query)
    res.json({ total: items.length, items: items.slice(0, limit) })
  }))

  router.get('/library/meta', asyncRoute(async (_req, res) => {
    res.json({
      categories: Object.entries(LIBRARY_CATEGORIES).map(([value, label]) => ({ value, label })),
      uploadCategories: UPLOAD_CATEGORIES,
      retentionYears: (await readCalculationRules()).retentionYears,
    })
  }))

  router.post('/library', libraryUpload.single('file'), asyncRoute(async (req, res) => {
    if (!req.file) fail(400, 'File dokumen wajib dipilih.')
    if (!fileSignatureValid(req.file)) fail(400, 'Isi file tidak sesuai dengan tipe yang diizinkan.')
    const category = str(req.body.category, 50).toUpperCase()
    if (!UPLOAD_CATEGORIES.includes(category)) fail(400, 'Kategori dokumen tidak valid.')
    const originalName = path.basename(req.file.originalname || 'dokumen').slice(0, 250)
    const title = optionalStr(req.body.title, 250) || originalName
    const documentDate = optionalDate(req.body.documentDate, 'Tanggal dokumen')
    const direction = req.body.direction ? normalizeDirection(req.body.direction, null) : null
    const confidential = parseBool(req.body.confidential)
    if (confidential && !canSeeConfidential(req.user)) fail(403, 'Hanya Admin atau Finance yang dapat menandai dokumen sebagai rahasia.')

    const refs = {}
    for (const [field, model] of [['quotationId', 'quotation'], ['purchaseOrderId', 'purchaseOrder'], ['invoiceId', 'invoice']]) {
      const value = str(req.body[field], 100)
      if (value) {
        const exists = await prisma[model].findUnique({ where: { id: value }, select: { id: true } })
        if (!exists) fail(400, 'Dokumen terkait tidak ditemukan.')
        refs[field] = value
      }
    }

    const filename = `${crypto.randomUUID()}${LIB_MIME[req.file.mimetype]}`
    const filePath = path.join(UPLOAD_DIR, filename)
    await fs.mkdir(UPLOAD_DIR, { recursive: true })
    await fs.writeFile(filePath, req.file.buffer, { flag: 'wx' })
    try {
      const created = await prisma.libraryDocument.create({
        data: {
          category, direction, title, number: optionalStr(req.body.number, 100), partyName: str(req.body.partyName, 250),
          documentDate, status: str(req.body.status, 60) || 'Aktif', notes: optionalStr(req.body.notes, 2000), tags: parseTags(req.body.tags),
          confidential, originalName, filename, mimeType: req.file.mimetype, size: req.file.size, url: `/uploads/${filename}`,
          retainUntil: await retentionDate(category, documentDate), uploadedBy: req.user.username, searchText: await extractText(req.file), ...refs,
        },
      })
      res.status(201).json(uploadItem(created))
    } catch (error) {
      await fs.unlink(filePath).catch(() => {})
      throw error
    }
  }))

  router.patch('/library/:id', asyncRoute(async (req, res) => {
    const existing = await prisma.libraryDocument.findUnique({ where: { id: req.params.id } })
    if (!existing) fail(404, 'Dokumen tidak ditemukan.')
    if (existing.systemManaged) fail(409, 'Arsip invoice terbit tidak dapat diubah.')
    if (existing.confidential && !canSeeConfidential(req.user)) fail(403, 'Dokumen ini bersifat rahasia.')
    const body = req.body || {}
    const data = {}
    if (body.title !== undefined) data.title = requiredStr(body.title, 'Judul dokumen')
    if (body.number !== undefined) data.number = optionalStr(body.number, 100)
    if (body.partyName !== undefined) data.partyName = str(body.partyName, 250)
    if (body.status !== undefined) data.status = str(body.status, 60) || 'Aktif'
    if (body.notes !== undefined) data.notes = optionalStr(body.notes, 2000)
    if (body.tags !== undefined) data.tags = parseTags(body.tags)
    if (body.direction !== undefined) data.direction = body.direction ? normalizeDirection(body.direction, null) : null
    if (body.documentDate !== undefined) data.documentDate = optionalDate(body.documentDate || null, 'Tanggal dokumen')
    if (body.category !== undefined) {
      const category = str(body.category, 50).toUpperCase()
      if (!UPLOAD_CATEGORIES.includes(category)) fail(400, 'Kategori dokumen tidak valid.')
      data.category = category
    }
    if (body.confidential !== undefined) {
      if (!canSeeConfidential(req.user)) fail(403, 'Hanya Admin atau Finance yang dapat mengubah status rahasia.')
      data.confidential = parseBool(body.confidential)
    }
    if (data.category || data.documentDate !== undefined) {
      data.retainUntil = await retentionDate(data.category || existing.category, data.documentDate !== undefined ? data.documentDate : existing.documentDate)
    }
    const updated = await prisma.libraryDocument.update({ where: { id: existing.id }, data })
    res.json(uploadItem(updated))
  }))

  router.delete('/library/:id', requireRole('ADMIN'), asyncRoute(async (req, res) => {
    const existing = await prisma.libraryDocument.findUnique({ where: { id: req.params.id } })
    if (!existing) fail(404, 'Dokumen tidak ditemukan.')
    if (existing.systemManaged) fail(409, 'Arsip invoice terbit dipertahankan sebagai riwayat.')
    const withinMistakeWindow = Date.now() - existing.createdAt.getTime() < MISTAKE_WINDOW_MS
    const retentionOver = existing.retainUntil && existing.retainUntil.getTime() < Date.now()
    if (!withinMistakeWindow && !retentionOver) {
      fail(409, `Dokumen masih dalam masa simpan sampai ${isoDay(existing.retainUntil)} dan tidak dapat dihapus.`)
    }
    await prisma.libraryDocument.delete({ where: { id: existing.id } })
    await fs.unlink(path.join(UPLOAD_DIR, path.basename(existing.filename))).catch(() => {})
    res.status(204).end()
  }))

  return router
}

// ---------------------------------------------------------------------------
// Master data (customers / suppliers / price list)
// ---------------------------------------------------------------------------
const PARTY_TYPES = ['CUSTOMER', 'SUPPLIER']

function partyData(body, partial = false) {
  const data = {}
  if (!partial || body.name !== undefined) data.name = requiredStr(body.name, 'Nama', 250)
  if (!partial || body.type !== undefined) {
    const type = str(body.type, 20).toUpperCase()
    if (!PARTY_TYPES.includes(type)) fail(400, 'Jenis harus CUSTOMER atau SUPPLIER.')
    data.type = type
  }
  for (const [field, max] of [['address', 500], ['city', 100], ['email', 150], ['phone', 50], ['taxId', 50], ['notes', 1000]]) {
    if (!partial || body[field] !== undefined) data[field] = optionalStr(body[field], max)
  }
  return data
}

function money(value, label) {
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0 || number > 1e15) fail(400, `${label} tidak valid.`)
  return new Prisma.Decimal(number.toFixed(2))
}

function priceData(body, partial = false) {
  const data = {}
  if (!partial || body.description !== undefined) data.description = requiredStr(body.description, 'Deskripsi item', 500)
  if (!partial || body.unit !== undefined) data.unit = str(body.unit, 50) || 'pcs'
  if (!partial || body.unitPrice !== undefined) data.unitPrice = money(body.unitPrice, 'Harga')
  if (body.taxRate !== undefined) {
    const rate = Number(body.taxRate)
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) fail(400, 'Tarif pajak tidak valid.')
    data.taxRate = new Prisma.Decimal(rate.toFixed(2))
  }
  if (body.isActive !== undefined) data.isActive = parseBool(body.isActive)
  return data
}

function createMasterDataRouter(prisma) {
  const router = express.Router()
  const priceWriters = requireRole('ADMIN', 'FINANCE')

  router.get('/parties', asyncRoute(async (req, res) => {
    const type = str(req.query.type, 20).toUpperCase()
    const search = str(req.query.search, 200)
    const rows = await prisma.party.findMany({
      where: {
        ...(PARTY_TYPES.includes(type) ? { type } : {}),
        ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { city: { contains: search, mode: 'insensitive' } }] } : {}),
      },
      orderBy: { name: 'asc' },
      take: 1000,
    })
    res.json(rows)
  }))

  router.post('/parties', asyncRoute(async (req, res) => {
    const created = await prisma.party.create({ data: partyData(req.body || {}) })
    res.status(201).json(created)
  }))

  router.patch('/parties/:id', asyncRoute(async (req, res) => {
    const updated = await prisma.party.update({ where: { id: req.params.id }, data: partyData(req.body || {}, true) })
    res.json(updated)
  }))

  router.delete('/parties/:id', requireRole('ADMIN'), asyncRoute(async (req, res) => {
    await prisma.party.delete({ where: { id: req.params.id } })
    res.status(204).end()
  }))

  router.get('/price-items', asyncRoute(async (req, res) => {
    const search = str(req.query.search, 200)
    const onlyActive = req.query.active === 'true'
    const rows = await prisma.priceItem.findMany({
      where: { ...(onlyActive ? { isActive: true } : {}), ...(search ? { description: { contains: search, mode: 'insensitive' } } : {}) },
      orderBy: { description: 'asc' },
      take: 1000,
    })
    res.json(rows)
  }))

  router.post('/price-items', priceWriters, asyncRoute(async (req, res) => {
    const created = await prisma.priceItem.create({ data: priceData(req.body || {}) })
    res.status(201).json(created)
  }))

  router.patch('/price-items/:id', priceWriters, asyncRoute(async (req, res) => {
    const updated = await prisma.priceItem.update({ where: { id: req.params.id }, data: priceData(req.body || {}, true) })
    res.json(updated)
  }))

  router.delete('/price-items/:id', priceWriters, asyncRoute(async (req, res) => {
    await prisma.priceItem.delete({ where: { id: req.params.id } })
    res.status(204).end()
  }))

  router.get('/calculation-rules', asyncRoute(async (_req, res) => {
    res.json(await readCalculationRules())
  }))

  router.put('/calculation-rules', priceWriters, asyncRoute(async (req, res) => {
    const updated = await writeCalculationRules(req.body || {})
    await prisma.auditLog.create({
      data: {
        entityType: 'Aturan Perhitungan',
        action: 'UPDATE',
        actor: req.user.username,
        actorRole: req.user.role,
        changes: updated,
      },
    }).catch(() => {})
    res.json(updated)
  }))

  return router
}

// ---------------------------------------------------------------------------
// Numbering + audit log endpoints
// ---------------------------------------------------------------------------
function createNumberingRouter(prisma) {
  const router = express.Router()
  router.get('/numbering/next', asyncRoute(async (req, res) => {
    const type = str(req.query.type, 40).toUpperCase()
    const direction = normalizeDirection(req.query.direction, 'OUT')
    const date = typeof req.query.date === 'string' ? req.query.date : undefined
    res.json({ type, direction, number: await previewNumber(prisma, type, direction, date) })
  }))
  return router
}

function createAuditRouter(prisma) {
  const router = express.Router()
  router.get('/audit-logs', asyncRoute(async (req, res) => {
    const entityId = str(req.query.entityId, 100)
    const entityType = str(req.query.entityType, 100)
    const actor = str(req.query.actor, 100)
    if (!entityId && !canSeeConfidential(req.user)) fail(403, 'Riwayat seluruh dokumen hanya dapat dilihat oleh Admin atau Finance.')
    const from = validDateOnly(req.query.from) ? new Date(`${req.query.from}T00:00:00.000Z`) : null
    const to = validDateOnly(req.query.to) ? new Date(`${req.query.to}T23:59:59.999Z`) : null
    const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit || '100'), 10) || 100, 1), 500)
    // Apply the same confidentiality boundary as the library, including direct ID queries.
    const visibleLibraryIds = canSeeConfidential(req.user) ? null : (await prisma.libraryDocument.findMany({
      where: { confidential: false }, select: { id: true },
    })).map(row => row.id)
    const rows = await prisma.auditLog.findMany({
      where: {
        ...(visibleLibraryIds ? { OR: [{ entityType: { not: 'Library' } }, { entityType: 'Library', entityId: { in: visibleLibraryIds } }] } : {}),
        ...(entityId ? { entityId } : {}),
        ...(entityType ? { entityType } : {}),
        ...(actor ? { actor: { contains: actor, mode: 'insensitive' } } : {}),
        ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })
    res.json(rows)
  }))

  router.post('/audit-logs/:id/restore', requireRole('ADMIN', 'FINANCE', 'STAFF'), asyncRoute(async (req, res) => {
    const log = await prisma.auditLog.findUnique({ where: { id: req.params.id } })
    if (!log || !log.entityId || !log.changes || typeof log.changes !== 'object') {
      fail(404, 'Catatan riwayat untuk dipulihkan tidak ditemukan.')
    }
    if (log.entityType === 'Invoice' && log.changes._invoiceVersion) {
      const restored = await require('./billing.cjs').restoreInvoiceVersion(prisma, log, req.user).catch(error => {
        if (error.status) fail(error.status, error.message)
        throw error
      })
      return res.json(restored)
    }
    const routeEntry = Object.values(ENTITY_ROUTES).find((r) => r.label === log.entityType)
    if (!routeEntry) fail(400, 'Jenis dokumen ini tidak mendukung pemulihan versi otomatis.')

    const RESTORABLE_FIELDS = {
      quotation: ['recipient', 'address', 'city', 'date', 'validityDays', 'senderCompany', 'introduction', 'signer', 'position', 'email', 'phone', 'taxEnabled', 'taxMode', 'taxRate', 'taxManualAmount', 'type', 'status', 'title', 'validUntil', 'notes', 'followUpDate', 'followUpStatus', 'followUpNotes', 'direction'],
      purchaseOrder: ['recipient', 'notes', 'direction'],
      invoice: ['customerName', 'notes', 'direction'],
      libraryDocument: ['title', 'number', 'partyName', 'status', 'notes', 'direction', 'tags'],
    }
    const allowed = RESTORABLE_FIELDS[routeEntry.model]
    if (!allowed) fail(400, 'Jenis dokumen ini tidak mendukung pemulihan versi otomatis.')

    const data = {}
    for (const [key, diffVal] of Object.entries(log.changes)) {
      if (!allowed.includes(key)) continue
      if (diffVal && typeof diffVal === 'object' && 'from' in diffVal) {
        data[key] = diffVal.from
      }
    }
    if (Object.keys(data).length === 0) {
      fail(400, 'Tidak ada perubahan field yang dapat dipulihkan dari entri riwayat ini.')
    }

    const current = await prisma[routeEntry.model].findUnique({ where: { id: log.entityId } })
    if (!current) fail(404, 'Dokumen tidak ditemukan.')
    if (current.systemManaged) fail(409, 'Arsip invoice terbit tidak dapat dipulihkan atau diubah.')
    if (routeEntry.model === 'libraryDocument' && current.confidential && !canSeeConfidential(req.user)) {
      fail(403, 'Dokumen ini bersifat rahasia.')
    }
    if (Object.values(data).some(value => typeof value === 'string' && value.length === 301 && value.endsWith('\u2026'))) {
      fail(409, 'Versi lama terpotong dan tidak dapat dipulihkan dengan aman.')
    }
    if (routeEntry.model === 'invoice' && current.status !== 'DRAFT') {
      fail(409, 'Hanya invoice berstatus Draft yang dapat dipulihkan.')
    }
    if (routeEntry.model === 'purchaseOrder' && current.status === 'CANCELLED') {
      fail(409, 'PO yang sudah dibatalkan tidak dapat dipulihkan.')
    }

    const before = snapshot(current)
    const updated = await prisma.$transaction(async tx => {
      if (data.direction && data.direction !== current.direction && ['quotation', 'purchaseOrder', 'invoice'].includes(routeEntry.model)) {
        fail(409, 'Pemulihan arah dokumen tidak diizinkan. Gunakan form edit agar relasi divalidasi.')
      }
      if (routeEntry.model === 'purchaseOrder' && await tx.invoice.count({ where: { purchaseOrderId: current.id, status: { not: 'CANCELLED' } } })) {
        fail(409, 'PO dengan invoice aktif tidak dapat dipulihkan.')
      }
      const restored = await tx[routeEntry.model].update({
        where: { id: log.entityId },
        data,
      })
      const after = snapshot(restored)
      await tx.auditLog.create({
        data: {
          entityType: log.entityType,
          entityId: log.entityId,
          entityNumber: log.entityNumber,
          action: 'RESTORE',
          actor: req.user.username,
          actorRole: req.user.role,
          changes: diffSnapshots(before, after),
        },
      })
      return restored
    })
    res.json(updated)
  }))

  return router
}

function createDocumentsRouter(prisma) {
  const router = express.Router()
  router.use(createNumberingRouter(prisma))
  router.use(createAuditRouter(prisma))
  router.use(createMasterDataRouter(prisma))
  router.use(createLibraryRouter(prisma))
  return router
}

module.exports = {
  createDocumentsRouter,
  createAuditMiddleware,
  generateNumber,
  previewNumber,
  resolveDocumentNumber,
  normalizeDirection,
  retentionDate,
  RETENTION_YEARS,
}
