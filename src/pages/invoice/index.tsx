import { useCallback, useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowLeft, Download, Eye, FilePlus2, Paperclip, Pencil, Plus, ReceiptText, Search, Trash2, WalletCards, X } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { closeNotification, showConfirm, showError, showLoading, showSuccess, showTextInput, showWarning } from '@/utils/notifications'
import { billingRequest, dateInputValue, fileUrl, formatIdDate, formatIdr, getAuthSession, todayInputValue } from '@/utils/billingApi'
import { ACTION_BUTTON_CLASSES, getSemanticStatusClass } from '@/utils/semanticTokens'
import AuditHistory from '@/components/common/auditHistory'
import SupportingDocuments from '@/components/common/supportingDocuments'
import { exportDocument, type ExportFormat } from '@/utils/billingExport'
import { fetchNextNumber, useMasterData, type Direction } from '@/utils/documentApi'
import {
  PaymentTabSection,
  paymentStatusColor,
  paymentStatusText,
  type PaymentAttachment,
  type PaymentHistoryEntry,
} from '@/pages/buktiBayar'

type InvoiceItem = { id?: string; sourceItemId?: string | null; description: string; quantity: string | number; unit: string; unitPrice: string | number; discount: string | number; taxRate: string | number; subtotal?: string; taxAmount?: string; total?: string }
type SourceQuote = { id: string; number: string; recipient: string; direction: Direction; taxEnabled?: boolean; taxMode?: string; taxManualAmount?: number; items: Array<{ id: string; description: string; quantity: number; unit: string; unitPrice: number; discount?: number; taxRate?: number }> }
type POOption = { direction: Direction; id: string; poNumber: string; recipient: string; status: string; quotationId: string | null; quotation?: { id: string; number: string; recipient: string } | null; items?: InvoiceItem[] }
type InvoicePaymentSummary = {
  id: string
  amount: string
  paymentDate: string
  method: string
  reference: string | null
  notes: string | null
  status: 'PENDING' | 'VERIFIED' | 'CANCELLED' | 'REVIEW_REQUIRED'
  verifiedAt: string | null
  cancelledAt: string | null
  cancellationReason: string | null
  attachments: PaymentAttachment[]
  history?: PaymentHistoryEntry[]
}
type Invoice = {
  id: string; number: string; direction?: Direction; customerName: string; issueDate: string | null; dueDate: string; status: string; subtotal: string; taxAmount: string; total: string; paidAmount: string; balance: string; overpayment: string; notes: string | null; purchaseOrderId: string | null; quotationId: string | null
  purchaseOrder?: { id: string; poNumber: string } | null; quotation?: { id: string; number: string } | null; items: InvoiceItem[]; statusHistory: Array<{ fromStatus: string | null; toStatus: string; note: string | null; createdAt: string }>; payments?: InvoicePaymentSummary[]
}
type InvoiceForm = { number: string; direction: Direction; customerName: string; issueDate: string; dueDate: string; purchaseOrderId: string; quotationId: string; notes: string; file: File | null; items: InvoiceItem[] }

const today = todayInputValue()
const emptyItem = (taxRate = 0): InvoiceItem => ({ description: '', quantity: 1, unit: 'pcs', unitPrice: 0, discount: 0, taxRate })
const statusLabels: Record<string, string> = { DRAFT: 'Draft', ISSUED: 'Issued', PARTIALLY_PAID: 'Partially Paid', PAID: 'Paid', OVERDUE: 'Overdue', CANCELLED: 'Cancelled', REVIEW_REQUIRED: 'Perlu Ditinjau' }
function invoiceStatusLabel(invoice: Pick<Invoice, 'direction' | 'status'>) {
  if (invoice.direction === 'IN' && invoice.status === 'ISSUED') return 'Tercatat'
  return statusLabels[invoice.status] || invoice.status
}
const statusClass: Record<string, string> = {
  DRAFT: getSemanticStatusClass('Draft'),
  ISSUED: getSemanticStatusClass('Issued'),
  PARTIALLY_PAID: getSemanticStatusClass('Partial'),
  PAID: getSemanticStatusClass('Paid'),
  OVERDUE: getSemanticStatusClass('Overdue'),
  CANCELLED: getSemanticStatusClass('Cancelled'),
  REVIEW_REQUIRED: getSemanticStatusClass('Pending'),
}

function blankForm(nextNumber: string, taxRate = 0): InvoiceForm {
  const due = new Date()
  due.setDate(due.getDate() + 30)
  return { number: nextNumber, direction: 'OUT', customerName: '', issueDate: today, dueDate: `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`, purchaseOrderId: '', quotationId: '', notes: '', file: null, items: [emptyItem(taxRate)] }
}

function suggestedNumber(rows: Invoice[]) {
  const year = new Date().getFullYear()
  const prefix = `INV-${year}-`
  const maxSeq = rows.reduce((max, invoice) => {
    if (!invoice.number.startsWith(prefix)) return max
    const parsed = Number.parseInt(invoice.number.slice(prefix.length), 10)
    return Number.isFinite(parsed) && parsed > max ? parsed : max
  }, 0)
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`
}

// Invoice Out gets the next automatic number; Invoice In keeps the supplier's own invoice number (typed by the user).
async function previewInvoiceNumber(direction: Direction, fallbackRows: Invoice[]) {
  if (direction === 'IN') return ''
  try {
    return await fetchNextNumber('INVOICE', direction, today)
  } catch {
    return suggestedNumber(fallbackRows)
  }
}

function invoiceExport(invoice: Invoice) {
  return {
    title: 'INVOICE',
    number: invoice.number,
    directionLabel: invoice.direction === 'IN' ? 'Invoice In' : 'Invoice Out',
    partyLabel: invoice.direction === 'IN' ? 'Pemasok' : 'Pelanggan',
    party: invoice.customerName,
    date: invoice.issueDate,
    meta: [['Jatuh tempo', formatIdDate(invoice.dueDate)], ['PO / Quotation', invoiceSourceLabel(invoice)], ['Status', statusLabels[invoice.status] || invoice.status]] as Array<[string, string]>,
    items: invoice.items.map((item) => ({ ...item })),
    totals: [['Subtotal', formatIdr(invoice.subtotal)], ['Pajak', formatIdr(invoice.taxAmount)], ['Total', formatIdr(invoice.total)]] as Array<[string, string]>,
    notes: invoice.notes,
  }
}

function itemsFromQuote(quote: SourceQuote): InvoiceItem[] {
  const items: InvoiceItem[] = quote.items.map(item => ({ sourceItemId: item.id, description: item.description, quantity: item.quantity, unit: item.unit, unitPrice: item.unitPrice, discount: item.discount || 0, taxRate: item.taxRate || 0 }))
  if (quote.taxEnabled !== false && quote.taxMode === 'manual' && Number(quote.taxManualAmount) > 0) {
    const tax = Math.round(Number(quote.taxManualAmount || 0) * 100)
    const weights = items.map(item => Math.round(Number(item.unitPrice) * 100) * Number(item.quantity))
    const total = weights.reduce((sum, value) => sum + value, 0)
    let allocated = 0
    items.forEach((item, index) => {
      const share = index === items.length - 1 ? tax - allocated : total ? Math.floor(tax * weights[index] / total) : 0
      item.taxRate = 0
      item.taxAmount = (share / 100).toFixed(2)
      allocated += share
    })
  }
  return items
}

function itemsFromPO(po: POOption): InvoiceItem[] {
  return (po.items || []).map((item) => ({
    sourceItemId: item.id || null,
    description: item.description,
    quantity: String(item.quantity),
    unit: item.unit,
    unitPrice: String(item.unitPrice),
    discount: String(item.discount ?? 0),
    taxRate: String(item.taxRate ?? 0),
    taxAmount: item.taxAmount == null ? undefined : String(item.taxAmount),
  }))
}

function invoiceSourceLabel(invoice: Pick<Invoice, 'purchaseOrder' | 'quotation'>) {
  return [
    invoice.purchaseOrder?.poNumber ? `PO ${invoice.purchaseOrder.poNumber}` : '',
    invoice.quotation?.number ? `Quotation ${invoice.quotation.number}` : '',
  ].filter(Boolean).join(' · ') || '—'
}

function estimateTotal(items: InvoiceItem[]) {
  return items.reduce((sum, item) => {
    const subtotal = Math.max(0, Number(item.quantity || 0) * Number(item.unitPrice || 0) - Number(item.discount || 0))
    return sum + subtotal + (Number(item.taxRate) === 0 ? Number(item.taxAmount || 0) : subtotal * Number(item.taxRate || 0) / 100)
  }, 0)
}

function preventNegativeNumberKeys(event: KeyboardEvent<HTMLInputElement>) {
  if (['-', '+', 'e', 'E'].includes(event.key)) event.preventDefault()
}

function integerInput(value: string) {
  // Keep invalid input visible so the browser can report the min/step error.
  // Removing punctuation here silently changed values such as 1.5 into 15.
  return value
}

function decimalInput(value: string) {
  const normalized = value.replace(/,/g, '').replace(/[^\d.]/g, '')
  const [whole, ...fractions] = normalized.split('.')
  return fractions.length ? `${whole}.${fractions.join('')}` : whole
}

function nonNegativeInput(value: string) {
  return decimalInput(value)
}

export default function InvoicePage({ initialTab }: { initialTab?: 'invoice' | 'payment' } = {}) {
  const navigate = useNavigate()
  const location = useLocation()
  const isPaymentRoute = location.pathname.startsWith('/bukti-bayar')
  const requestedStateInvoiceId = (location.state as { invoiceId?: string } | null)?.invoiceId || null

  const [activeTab, setActiveTab] = useState<'invoice' | 'payment'>(() => {
    if (initialTab) return initialTab
    if (isPaymentRoute || requestedStateInvoiceId) return 'payment'
    const tabParam = new URLSearchParams(location.search).get('tab')
    if (tabParam === 'payment' || tabParam === 'pembayaran' || tabParam === 'bukti-bayar') return 'payment'
    return 'invoice'
  })

  const [rows, setRows] = useState<Invoice[]>([])
  const [quotes, setQuotes] = useState<SourceQuote[]>([])
  const [purchaseOrders, setPurchaseOrders] = useState<POOption[]>([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [directionFilter, setDirectionFilter] = useState('')
  const { parties, priceItems, calculationRules } = useMasterData()
  const [loading, setLoading] = useState(true)
  const [isFormOpen, setIsFormOpen] = useState(false)
  const [editing, setEditing] = useState<Invoice | null>(null)
  const [selected, setSelected] = useState<Invoice | null>(null)
  const [form, setForm] = useState<InvoiceForm>(blankForm(''))

  // Cross-tab integration state between Tab 1 (Invoice) and Tab 2 (Bukti Pembayaran)
  const [paymentTargetInvoiceId, setPaymentTargetInvoiceId] = useState<string | null>(requestedStateInvoiceId)
  const [paymentTargetPaymentId, setPaymentTargetPaymentId] = useState<string | null>(null)
  const [openPaymentCreateSignal, setOpenPaymentCreateSignal] = useState(0)
  const [invoicesRefreshSignal, setInvoicesRefreshSignal] = useState(0)

  useEffect(() => {
    if (location.pathname.startsWith('/bukti-bayar')) {
      setActiveTab('payment')
    }
  }, [location.pathname])

  const loadRows = useCallback(async () => {
    const params = new URLSearchParams()
    if (search.trim()) params.set('search', search.trim())
    if (statusFilter) params.set('status', statusFilter)
    if (dateFrom) params.set('from', dateFrom)
    if (dateTo) params.set('to', dateTo)
    if (directionFilter) params.set('direction', directionFilter)
    setRows(await billingRequest<Invoice[]>(`/invoices?${params.toString()}`))
  }, [search, statusFilter, dateFrom, dateTo, directionFilter])

  useEffect(() => {
    let active = true
    Promise.all([
      billingRequest<Invoice[]>('/invoices'),
      billingRequest<SourceQuote[]>('/quotations'),
      billingRequest<POOption[]>('/purchase-orders'),
    ]).then(async ([invoices, quotationRows, poRows]) => {
      if (!active) return
      setRows(invoices)
      setQuotes(quotationRows)
      setPurchaseOrders(poRows)
      const requestedPO = (location.state as { purchaseOrderId?: string } | null)?.purchaseOrderId
      if (requestedPO) {
        const po = poRows.find((item) => item.id === requestedPO)
        if (po) {
          const next = blankForm(await previewInvoiceNumber('OUT', invoices))
          next.direction = po.direction === 'OUT' ? 'IN' : 'OUT'
          next.number = await previewInvoiceNumber(next.direction, rows)
          next.purchaseOrderId = po.id
          next.quotationId = po.quotationId || ''
          next.customerName = po.recipient
          const quote = quotationRows.find((item) => item.id === po.quotationId)
          next.items = po.items?.length ? itemsFromPO(po) : quote ? itemsFromQuote(quote) : [emptyItem(calculationRules.defaultTaxRate)]
          setActiveTab('invoice')
          setSelected(null)
          setEditing(null)
          setForm(next)
          setIsFormOpen(true)
        }
      }
    }).catch((error) => {
      if (active) void showError('Invoice belum dapat dimuat', error instanceof Error ? error.message : 'Periksa koneksi backend.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [location.state])

  useEffect(() => {
    if (loading) return
    void loadRows().catch((error) => showError('Pencarian invoice gagal', error instanceof Error ? error.message : 'Silakan coba kembali.'))
  }, [loadRows, loading])

  const openInvoiceDetail = async (invoiceOrId: Invoice | string) => {
    const id = typeof invoiceOrId === 'string' ? invoiceOrId : invoiceOrId.id
    if (typeof invoiceOrId !== 'string') {
      setSelected(invoiceOrId)
    }
    try {
      const fresh = await billingRequest<Invoice>(`/invoices/${id}`)
      setSelected(fresh)
    } catch (error) {
      if (typeof invoiceOrId === 'string') {
        await showError('Detail invoice belum dimuat', error instanceof Error ? error.message : 'Periksa koneksi backend.')
      }
    }
  }

  const handlePaymentsChanged = useCallback(async () => {
    await loadRows()
    if (selected) {
      try {
        const fresh = await billingRequest<Invoice>(`/invoices/${selected.id}`)
        setSelected(fresh)
      } catch {
        // Keep existing selected if refresh fails
      }
    }
  }, [loadRows, selected])

  const startNew = async () => {
    const next = blankForm(await previewInvoiceNumber('OUT', rows), calculationRules.defaultTaxRate)
    const requestedPO = (location.state as { purchaseOrderId?: string } | null)?.purchaseOrderId
    if (requestedPO) {
      const po = purchaseOrders.find((item) => item.id === requestedPO)
      if (po) {
        next.direction = po.direction === 'OUT' ? 'IN' : 'OUT'
          next.number = await previewInvoiceNumber(next.direction, rows)
          next.purchaseOrderId = po.id
        next.quotationId = po.quotationId || ''
        next.customerName = po.recipient
        const quote = quotes.find((item) => item.id === po.quotationId)
        next.items = po.items?.length ? itemsFromPO(po) : quote ? itemsFromQuote(quote) : [emptyItem(calculationRules.defaultTaxRate)]
      }
    }
    setActiveTab('invoice')
    setSelected(null)
    setEditing(null)
    setForm(next)
    setIsFormOpen(true)
  }

  const editInvoice = (invoice: Invoice) => {
    setSelected(null)
    setEditing(invoice)
    setForm({
      number: invoice.number,
      direction: invoice.direction === 'IN' ? 'IN' : 'OUT',
      customerName: invoice.customerName,
      issueDate: dateInputValue(invoice.issueDate),
      dueDate: dateInputValue(invoice.dueDate),
      purchaseOrderId: invoice.purchaseOrderId || '',
      quotationId: invoice.quotationId || '',
      notes: invoice.notes || '',
      file: null,
      items: invoice.items.map((item) => ({
        ...item,
        quantity: String(item.quantity),
        unitPrice: String(item.unitPrice),
        discount: String(item.discount),
        taxRate: String(item.taxRate),
      })),
    })
    setIsFormOpen(true)
  }

  const selectPO = (id: string) => {
    const po = purchaseOrders.find((item) => item.id === id)
    const quote = quotes.find((item) => item.id === (po?.quotationId || ''))
    setForm((current) => ({
      ...current,
      purchaseOrderId: id,
      quotationId: po?.quotationId || '',
      customerName: po?.recipient || '',
      items: po ? (po.items?.length ? itemsFromPO(po) : quote ? itemsFromQuote(quote) : [emptyItem(calculationRules.defaultTaxRate)]) : [emptyItem(calculationRules.defaultTaxRate)],
    }))
  }

  const selectQuote = (id: string) => {
    const quote = quotes.find((item) => item.id === id)
    setForm((current) => ({
      ...current,
      quotationId: id,
      purchaseOrderId: '',
      customerName: quote?.recipient || '',
      items: quote ? itemsFromQuote(quote) : [emptyItem(calculationRules.defaultTaxRate)],
    }))
  }

  const saveInvoice = async (event: FormEvent) => {
    event.preventDefault()
    if (!form.number.trim() || !form.customerName.trim() || !form.dueDate || !form.items.length) {
      await showWarning('Data belum lengkap', 'Nomor, pelanggan, tanggal jatuh tempo, dan minimal satu item wajib diisi.')
      return
    }
    const invalidItem = form.items.findIndex((item) => {
      const quantity = Number(item.quantity)
      return !Number.isSafeInteger(quantity) || quantity < 1 || [item.unitPrice, item.discount, item.taxRate, item.taxAmount ?? 0]
        .some((value) => !Number.isFinite(Number(value)) || Number(value) < 0)
    })
    if (invalidItem >= 0) {
      await showWarning('Rincian invoice tidak valid', `Jumlah item ${invalidItem + 1} harus bilangan bulat minimal 1. Harga, diskon, dan pajak tidak boleh negatif.`)
      return
    }
    const { file, ...body } = form
    showLoading(editing ? (form.direction === 'IN' ? 'Menyimpan perubahan Invoice In...' : 'Menyimpan draft invoice...') : (form.direction === 'IN' ? 'Mencatat Invoice In...' : 'Membuat draft invoice...'))
    let saved: Invoice
    try {
      saved = await billingRequest<Invoice>(editing ? `/invoices/${editing.id}` : '/invoices', { method: editing ? 'PUT' : 'POST', body: JSON.stringify(body) })
    } catch (error) {
      closeNotification()
      await showError('Invoice belum disimpan', error instanceof Error ? error.message : 'Periksa koneksi backend.')
      return
    }
    if (form.direction === 'IN' && file) {
      try {
        const uploadData = new FormData()
        uploadData.append('file', file)
        uploadData.append('category', 'INVOICE')
        uploadData.append('direction', 'IN')
        uploadData.append('invoiceId', saved.id)
        uploadData.append('partyName', saved.customerName)
        uploadData.append('documentDate', form.issueDate || today)
        uploadData.append('number', saved.number)
        uploadData.append('title', `Invoice Asli ${saved.number}`)
        await billingRequest('/library', { method: 'POST', body: uploadData })
      } catch (error) {
        closeNotification()
        setIsFormOpen(false)
        setEditing(null)
        setSelected(saved)
        await loadRows()
        setInvoicesRefreshSignal((n) => n + 1)
        await showWarning('Invoice In tersimpan, dokumen belum terunggah', error instanceof Error ? error.message : 'Unggah dokumen asli melalui bagian Dokumen Lainnya di detail invoice.')
        return
      }
    }
    closeNotification()
    setIsFormOpen(false)
    setEditing(null)
    setSelected(saved)
    await loadRows()
    setInvoicesRefreshSignal((n) => n + 1)
    await showSuccess(editing ? (form.direction === 'IN' ? 'Invoice In diperbarui' : 'Draft invoice diperbarui') : (form.direction === 'IN' ? 'Invoice In berhasil dicatat' : 'Draft invoice berhasil dibuat'))
  }

  const issueInvoice = async (invoice: Invoice) => {
    if (!(await showConfirm('Terbitkan invoice?', `Invoice ${invoice.number} akan dikunci sebagai dokumen terbit.`, 'Ya, terbitkan'))) return
    showLoading('Menerbitkan invoice...')
    try {
      const updated = await billingRequest<Invoice>(`/invoices/${invoice.id}/issue`, { method: 'PATCH', body: '{}' })
      closeNotification()
      setSelected(updated)
      await loadRows()
      setInvoicesRefreshSignal((n) => n + 1)
      await showSuccess('Invoice berhasil diterbitkan')
    } catch (error) {
      closeNotification()
      await showError('Invoice belum diterbitkan', error instanceof Error ? error.message : 'Periksa koneksi backend.')
    }
  }

  const isAdmin = getAuthSession()?.user?.role === 'ADMIN'

  const deleteInvoice = async (invoice: Invoice) => {
    if (!(await showConfirm('Hapus draft invoice?', `Draft invoice ${invoice.number} akan dihapus permanen dari database.`, 'Ya, hapus'))) return
    showLoading('Menghapus invoice...')
    try {
      await billingRequest(`/invoices/${invoice.id}`, { method: 'DELETE' })
      closeNotification()
      setSelected(null)
      await loadRows()
      setInvoicesRefreshSignal((n) => n + 1)
      await showSuccess('Invoice berhasil dihapus')
    } catch (error) {
      closeNotification()
      await showError('Invoice belum dihapus', error instanceof Error ? error.message : 'Invoice terbit tidak dapat dihapus; gunakan pembatalan.')
    }
  }

  const cancelInvoice = async (invoice: Invoice) => {
    const reason = await showTextInput('Batalkan invoice', 'Alasan pembatalan')
    if (!reason) return
    if (!(await showConfirm('Konfirmasi pembatalan invoice?', 'Invoice hanya dapat dibatalkan setelah semua pembayarannya dibatalkan.', 'Ya, batalkan'))) return
    showLoading('Membatalkan invoice...')
    try {
      const updated = await billingRequest<Invoice>(`/invoices/${invoice.id}/cancel`, { method: 'PATCH', body: JSON.stringify({ reason }) })
      closeNotification()
      setSelected(updated)
      await loadRows()
      setInvoicesRefreshSignal((n) => n + 1)
      await showSuccess('Invoice dibatalkan')
    } catch (error) {
      closeNotification()
      await showError('Invoice belum dibatalkan', error instanceof Error ? error.message : 'Periksa pembayaran terkait.')
    }
  }

  const switchToPaymentForInvoice = (invoiceId: string) => {
    setSelected(null)
    setActiveTab('payment')
    setPaymentTargetInvoiceId(invoiceId)
  }

  const switchToPaymentDetail = (paymentId: string) => {
    setSelected(null)
    setActiveTab('payment')
    setPaymentTargetPaymentId(paymentId)
  }

  const rowsCount = useMemo(() => rows.length, [rows.length])

  return (
    <div className="flex min-w-0 flex-col gap-20 py-8">
      <header className="flex flex-wrap items-start justify-between gap-12">
        <div>
          <h1 className="text-[2.6rem] font-semibold text-[#000000]">Invoice &amp; Pembayaran</h1>
          <p className="mt-4 text-[1.4rem] text-[#000000]">
            Kelola tagihan dari PO, Quotation, atau transaksi langsung serta verifikasi bukti pembayaran.
          </p>
        </div>
        <div className="flex flex-wrap gap-8">
          <button
            type="button"
            onClick={() => navigate('/po')}
            className="inline-flex min-h-[4.2rem] items-center gap-8 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-16 py-8 text-[1.4rem] font-medium text-[#000000] transition-colors hover:bg-[#F1F5F9]"
          >
            <ArrowLeft size={16} className="text-[#000000]" />
            <span>PO</span>
          </button>
          {activeTab === 'invoice' ? (
            <button
              type="button"
              onClick={startNew}
              className="inline-flex min-h-[4.2rem] items-center gap-8 rounded-xl border border-[#0000FF] bg-[#0000FF] px-16 py-8 text-[1.4rem] font-semibold text-white transition-colors hover:bg-[#0000D0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF]"
            >
              <Plus size={17} className="text-white" />
              <span>Buat Invoice</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setOpenPaymentCreateSignal((n) => n + 1)}
              className="inline-flex min-h-[4.2rem] items-center gap-8 rounded-xl border border-[#0000FF] bg-[#0000FF] px-16 py-8 text-[1.4rem] font-semibold text-white transition-colors hover:bg-[#0000D0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF]"
            >
              <Plus size={17} className="text-white" />
              <span>Catat Pembayaran</span>
            </button>
          )}
        </div>
      </header>

      {/* Navigasi Dua Tab Utama: Tab 1 — Invoice & Tab 2 — Bukti Pembayaran */}
      <div role="tablist" aria-label="Menu Invoice dan Bukti Pembayaran" className="flex flex-wrap items-center gap-8 border-b border-[#E2E8F0] pb-12">
        <button
          type="button"
          role="tab"
          id="tab-invoice"
          aria-selected={activeTab === 'invoice'}
          aria-controls="panel-invoice"
          onClick={() => {
            setActiveTab('invoice')
            if (location.pathname.startsWith('/bukti-bayar')) {
              navigate('/invoice', { replace: true })
            }
          }}
          className={clsx(
            'inline-flex min-h-[4.2rem] items-center gap-8 rounded-xl border px-18 py-10 text-[1.4rem] font-semibold leading-[1.4] transition-colors',
            activeTab === 'invoice'
              ? 'border-[#0000FF] bg-[#0000FF] text-white shadow-sm'
              : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#000000] hover:bg-[#F1F5F9]',
          )}
        >
          <ReceiptText size={17} className={activeTab === 'invoice' ? 'text-white' : 'text-[#000000]'} />
          <span>Invoice</span>
        </button>
        <button
          type="button"
          role="tab"
          id="tab-bukti-pembayaran"
          aria-selected={activeTab === 'payment'}
          aria-controls="panel-bukti-pembayaran"
          onClick={() => setActiveTab('payment')}
          className={clsx(
            'inline-flex min-h-[4.2rem] items-center gap-8 rounded-xl border px-18 py-10 text-[1.4rem] font-semibold leading-[1.4] transition-colors',
            activeTab === 'payment'
              ? 'border-[#0000FF] bg-[#0000FF] text-white shadow-sm'
              : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#000000] hover:bg-[#F1F5F9]',
          )}
        >
          <WalletCards size={17} className={activeTab === 'payment' ? 'text-white' : 'text-[#000000]'} />
          <span>Bukti Pembayaran</span>
        </button>
      </div>

      {/* Tab 1 — Invoice */}
      <div
        id="panel-invoice"
        role="tabpanel"
        aria-labelledby="tab-invoice"
        className={activeTab === 'invoice' ? 'block' : 'hidden'}
      >
        <section className="min-w-0 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-20">
          <div className="mb-16 flex flex-wrap items-center gap-12">
            <label className="relative w-full max-w-[38rem]">
              <Search aria-hidden="true" className="absolute left-14 top-1/2 -translate-y-1/2 text-[#64748B]" size={16} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Cari no. invoice, pelanggan, PO, atau quotation"
                className="min-h-[4.2rem] w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] py-10 pl-40 pr-14 text-[1.4rem] leading-[1.4] tracking-[0.01rem] text-[#475569] placeholder:text-[#64748B] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
              />
            </label>
            <select
              aria-label="Filter status invoice"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 text-[1.35rem] leading-[1.4] tracking-[0.01rem] text-[#000000] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
            >
              <option value="">Semua status</option>
              {Object.entries(statusLabels).map(([key, value]) => (
                <option key={key} value={key}>{value}</option>
              ))}
            </select>
            <select
              aria-label="Filter jenis invoice"
              value={directionFilter}
              onChange={(event) => setDirectionFilter(event.target.value)}
              className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 text-[1.35rem] leading-[1.4] tracking-[0.01rem] text-[#000000] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
            >
              <option value="">Invoice In &amp; Out</option>
              <option value="OUT">Invoice Out</option>
              <option value="IN">Invoice In</option>
            </select>
            <div className="flex flex-wrap items-center gap-10">
              <label className="inline-flex items-center gap-8 text-[1.35rem] leading-[1.4] text-[#000000]">
                <span>Dari</span>
                <input
                  type="date"
                  aria-label="Dari tanggal"
                  value={dateFrom}
                  onChange={(event) => setDateFrom(event.target.value)}
                  className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-12 py-10 text-[1.35rem] leading-[1.4] tracking-[0.01rem] text-[#000000] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
                />
              </label>
              <label className="inline-flex items-center gap-8 text-[1.35rem] leading-[1.4] text-[#000000]">
                <span>Sampai</span>
                <input
                  type="date"
                  aria-label="Sampai tanggal"
                  value={dateTo}
                  onChange={(event) => setDateTo(event.target.value)}
                  className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-12 py-10 text-[1.35rem] leading-[1.4] tracking-[0.01rem] text-[#000000] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
                />
              </label>
            </div>
            <span className="ml-auto whitespace-nowrap text-[1.35rem] font-medium leading-[1.4] text-[#000000]">
              {rowsCount} invoice
            </span>
          </div>

          <div className="invoice-table-container">
            <table className="invoice-table text-left">
              <thead>
                <tr>
                  <th className="text-left">No. Invoice</th>
                  <th className="text-left">Jenis</th>
                  <th className="text-left">Pelanggan / Pemasok</th>
                  <th className="text-left">Tanggal</th>
                  <th className="text-left">Jatuh Tempo</th>
                  <th className="text-left">PO / Quotation</th>
                  <th className="col-number">Total</th>
                  <th className="col-number">Dibayar</th>
                  <th className="col-number">Sisa</th>
                  <th className="text-center">Status</th>
                  <th className="text-center">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={11} className="px-16 py-32 text-center text-[1.4rem] text-[#000000]">
                      Memuat invoice…
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-16 py-32 text-center text-[1.4rem] text-[#000000]">
                      Belum ada invoice. Buat draft dari PO atau Quotation.
                    </td>
                  </tr>
                ) : (
                  rows.map((invoice) => {
                    const referenceCode = invoiceSourceLabel(invoice)
                    return (
                      <tr
                        key={invoice.id}
                        className="border-b border-[#E2E8F0] last:border-b-0 transition-colors hover:bg-[#F8FAFC]"
                      >
                        <td className="font-semibold text-[#000000]">
                          {invoice.number}
                        </td>
                        <td className="whitespace-nowrap text-[#000000]">
                          {invoice.direction === 'IN' ? 'Invoice In' : 'Invoice Out'}
                        </td>
                        <td className="font-medium text-[#000000]">
                          {invoice.customerName}
                        </td>
                        <td className="whitespace-nowrap text-[#000000]">
                          {formatIdDate(invoice.issueDate)}
                        </td>
                        <td className="whitespace-nowrap text-[#000000]">
                          {formatIdDate(invoice.dueDate)}
                        </td>
                        <td className="text-[#000000]">
                          {referenceCode}
                        </td>
                        <td className="col-number font-semibold text-[#000000]">
                          {formatIdr(invoice.total)}
                        </td>
                        <td className="col-number text-[#000000]">
                          {formatIdr(invoice.paidAmount)}
                        </td>
                        <td className="col-number font-medium text-[#000000]">
                          {formatIdr(invoice.balance)}
                        </td>
                        <td className="whitespace-nowrap text-center">
                          <span
                            className={clsx(
                              'inline-flex items-center justify-center whitespace-nowrap rounded-full px-10 py-4 text-[1.2rem] font-semibold leading-[1.35]',
                              statusClass[invoice.status] || statusClass.DRAFT,
                            )}
                          >
                            {invoiceStatusLabel(invoice)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap text-center">
                          <button
                            type="button"
                            onClick={() => void openInvoiceDetail(invoice)}
                            className={ACTION_BUTTON_CLASSES.preview}
                          >
                            <Eye size={14} />
                            <span>Detail</span>
                          </button>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Tab 2 — Bukti Pembayaran */}
      <div
        id="panel-bukti-pembayaran"
        role="tabpanel"
        aria-labelledby="tab-bukti-pembayaran"
        className={activeTab === 'payment' ? 'block' : 'hidden'}
      >
        <PaymentTabSection
          externalInvoiceId={paymentTargetInvoiceId}
          onExternalInvoiceHandled={() => setPaymentTargetInvoiceId(null)}
          externalPaymentId={paymentTargetPaymentId}
          onExternalPaymentHandled={() => setPaymentTargetPaymentId(null)}
          openCreateSignal={openPaymentCreateSignal}
          invoicesRefreshSignal={invoicesRefreshSignal}
          onPaymentsChanged={() => void handlePaymentsChanged()}
          onOpenInvoiceDetail={(invoiceId) => {
            setActiveTab('invoice')
            void openInvoiceDetail(invoiceId)
          }}
        />
      </div>

      {isFormOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-16" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsFormOpen(false) }}><form onSubmit={saveInvoice} className="max-h-[92vh] w-full max-w-[110rem] overflow-auto rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-24 shadow-xl">
        <div className="mb-16 flex items-start justify-between gap-12"><div><h2 className="text-[2.4rem] font-semibold leading-[1.3] text-[#000000]">{editing ? (form.direction === 'IN' ? 'Edit Invoice In' : 'Edit Draft Invoice') : (form.direction === 'IN' ? 'Catat Invoice In' : 'Buat Invoice')}</h2><p className="mt-4 leading-[1.45] text-[#000000]">Data item disimpan sebagai snapshot dan tidak mengikuti perubahan Quotation.</p></div><button type="button" onClick={() => { setIsFormOpen(false); setEditing(null) }} aria-label="Tutup form invoice" className="rounded-xl p-8 text-[#000000] transition-colors hover:bg-[#F1F5F9] hover:text-[#000000]"><X size={18} /></button></div>
        <div className="grid gap-14 md:grid-cols-2">
          <Field label="Jenis Invoice"><select aria-label="Jenis Invoice" value={form.direction} onChange={(event) => void changeDirection(event.target.value as Direction)} className="control"><option value="OUT">Invoice Out (tagihan ke pelanggan)</option><option value="IN">Invoice In (tagihan dari pemasok)</option></select></Field>
          <Field label={form.direction === 'IN' ? 'Nomor Invoice (dari pemasok)' : 'Nomor Invoice (otomatis)'}><input required maxLength={100} value={form.number} onChange={(event) => setForm({ ...form, number: event.target.value })} className="control" /></Field>
          <Field label={form.direction === 'IN' ? 'Pemasok' : 'Pelanggan'}><input required list="invoice-party-options" maxLength={250} value={form.customerName} onChange={(event) => setForm({ ...form, customerName: event.target.value })} className="control" /><datalist id="invoice-party-options">{parties.filter((party) => party.type === (form.direction === 'IN' ? 'SUPPLIER' : 'CUSTOMER')).map((party) => <option key={party.id} value={party.name} />)}</datalist></Field>
          <Field label={form.direction === 'OUT' ? 'PO atau SPK Asal (opsional)' : 'PO Asal (opsional)'}><select value={form.purchaseOrderId} onChange={(event) => selectPO(event.target.value)} className="control"><option value="">Tidak terkait PO</option>{purchaseOrders.filter((po) => po.status !== 'CANCELLED' && po.direction !== form.direction).map((po) => <option key={po.id} value={po.id}>{po.poNumber} — {po.recipient}</option>)}</select></Field>
          <Field label="Quotation Asal (opsional)"><select value={form.quotationId} onChange={(event) => selectQuote(event.target.value)} className="control"><option value="">Tidak terkait Quotation</option>{quotes.filter(quote => quote.direction === form.direction).map((quote) => <option key={quote.id} value={quote.id}>{quote.number} — {quote.recipient}</option>)}</select></Field>
          <Field label={form.direction === 'IN' ? 'Tanggal Invoice' : 'Tanggal Invoice (draft)'}><input type="date" value={form.issueDate} onChange={(event) => setForm({ ...form, issueDate: event.target.value })} className="control" /></Field>
          <Field label="Tanggal Jatuh Tempo"><input required type="date" value={form.dueDate} onChange={(event) => setForm({ ...form, dueDate: event.target.value })} className="control" /></Field>
          <Field label="Catatan"><textarea rows={2} maxLength={2000} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} className="control" /></Field>
        </div>
        {form.direction === 'IN' && (
          <div className="mt-12 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-14">
            <Field label="Lampiran Dokumen Asli Invoice In (PDF/DOCX/XLSX/JPG/PNG/WEBP)">
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx"
                onChange={(event) => setForm({ ...form, file: event.target.files?.[0] || null })}
                className="control py-8 text-[1.35rem]"
              />
            </Field>
            <p className="mt-6 text-[1.25rem] leading-[1.45] text-[#475569]">
              Dokumen akan otomatis tersimpan di <strong>Dokumen Lainnya</strong> dan Document Library saat Invoice In disimpan.
            </p>
          </div>
        )}
        <section className="mt-16 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-16"><div className="mb-12 flex flex-wrap items-center justify-between gap-8"><div><h3 className="text-[1.8rem] font-semibold leading-[1.3] text-[#000000]">Rincian Invoice</h3><p className="mt-2 text-[1.35rem] leading-[1.4] text-[#0000FF]">Periksa harga dan pajak sebelum menyimpan draft.</p></div><button type="button" onClick={() => setForm({ ...form, items: [...form.items, emptyItem(calculationRules.defaultTaxRate)] })} className="inline-flex min-h-[3.8rem] items-center gap-6 rounded-xl border border-[#0000FF] bg-[#0000FF] px-14 py-8 text-[1.35rem] font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#0000D0]"><Plus size={15} className="text-white" />Tambah Item</button></div>
          <div className="space-y-10">{form.items.map((item, index) => <div key={item.id || index} className="grid min-w-0 gap-10 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-14 sm:grid-cols-2 lg:grid-cols-7">
            <label className="min-w-0 lg:col-span-2"><span className="mb-6 block text-[1.3rem] font-medium leading-[1.4] text-[#000000]">Barang / Jasa</span><input required list="invoice-price-options" value={item.description} onChange={(event) => updateItem(index, 'description', event.target.value)} className="control" /></label>
          <label><span className="mb-6 block text-[1.3rem] font-medium leading-[1.4] text-[#000000]">Jumlah</span><input required type="number" min="1" step="1" inputMode="numeric" value={item.quantity} onKeyDown={preventNegativeNumberKeys} onChange={(event) => updateItem(index, 'quantity', integerInput(event.target.value))} className="control" /></label>
            <label><span className="mb-6 block text-[1.3rem] font-medium leading-[1.4] text-[#000000]">Satuan</span><input required value={item.unit} onChange={(event) => updateItem(index, 'unit', event.target.value)} className="control" /></label>
            <label><span className="mb-6 block text-[1.3rem] font-medium leading-[1.4] text-[#000000]">Harga Satuan</span><input required type="text" inputMode="decimal" value={item.unitPrice} onKeyDown={(event) => { if ([',', '-', '+', 'e', 'E'].includes(event.key)) event.preventDefault() }} onChange={(event) => updateItem(index, 'unitPrice', nonNegativeInput(event.target.value))} className="control" /></label>
            <label><span className="mb-6 block text-[1.3rem] font-medium leading-[1.4] text-[#000000]">Diskon</span><input type="text" inputMode="decimal" value={item.discount} onKeyDown={(event) => { if ([',', '-', '+', 'e', 'E'].includes(event.key)) event.preventDefault() }} onChange={(event) => updateItem(index, 'discount', nonNegativeInput(event.target.value))} className="control" /></label>
            {Number(item.taxRate) === 0 && <label><span className="mb-6 block text-[1.3rem] font-medium text-[#000000]">Pajak nominal (Rp)</span><input type="text" inputMode="decimal" value={item.taxAmount || '0'} onKeyDown={(event) => { if ([',', '-', '+', 'e', 'E'].includes(event.key)) event.preventDefault() }} onChange={(event) => updateItem(index, 'taxAmount', nonNegativeInput(event.target.value))} className="control" /></label>}
            <div className="flex items-end gap-8"><label className="min-w-0 flex-1"><span className="mb-6 block text-[1.3rem] font-medium leading-[1.4] text-[#000000]">Pajak (%)</span><input type="text" inputMode="decimal" value={item.taxRate} onKeyDown={(event) => { if ([',', '-', '+', 'e', 'E'].includes(event.key)) event.preventDefault() }} onChange={(event) => updateItem(index, 'taxRate', nonNegativeInput(event.target.value))} className="control" /></label><button type="button" disabled={form.items.length === 1} onClick={async () => { if (await showConfirm('Hapus item invoice?', 'Item ini akan dihapus dari rincian invoice.', 'Ya, hapus')) { setForm({ ...form, items: form.items.filter((_, itemIndex) => itemIndex !== index) }) } }} aria-label={`Hapus item ${index + 1}`} className={clsx(ACTION_BUTTON_CLASSES.deleteIconOnly, 'mb-2 h-[3.8rem] w-[3.8rem] disabled:opacity-40')}><Trash2 size={15} /></button></div>
          </div>)}</div>
          <datalist id="invoice-price-options">{priceItems.map((price) => <option key={price.id} value={price.description} />)}</datalist>
          <div className="mt-12 flex justify-end"><p className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-16 py-12 text-right text-[1.35rem] leading-[1.4] text-[#000000]">Perkiraan total <strong className="ml-8 mt-4 block text-[1.8rem] tabular-nums text-[#000000]">{formatIdr(estimateTotal(form.items))}</strong></p></div>
        </section>
        <div className="mt-18 flex justify-end gap-10"><button type="button" onClick={() => { setIsFormOpen(false); setEditing(null) }} className="min-h-[4.2rem] rounded-xl border border-[#B91C1C] bg-[#B91C1C] px-16 py-10 text-[1.4rem] font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#991B1B]">Batal</button><button type="submit" className="inline-flex min-h-[4.2rem] items-center gap-6 rounded-xl border border-[#0000FF] bg-[#0000FF] px-18 py-10 text-[1.4rem] font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#0000D0]"><FilePlus2 size={16} className="text-white" />{form.direction === 'IN' ? 'Simpan Invoice In' : 'Simpan Draft'}</button></div>
      </form></div>}

      {selected && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-16" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null) }}><div className="max-h-[90vh] w-full max-w-[96rem] overflow-auto rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-24 shadow-xl">
        <div className="mb-16 flex items-start justify-between gap-12"><div><h2 className="text-[2.4rem] font-semibold leading-[1.3] text-[#000000]">Detail Invoice</h2><p className="mt-4 leading-[1.4] text-[#000000]">{selected.number} · {selected.customerName}</p></div><div className="flex items-center gap-8"><span className={clsx('rounded-md px-10 py-4 text-[1.25rem] font-medium leading-[1.35]', statusClass[selected.status] || statusClass.DRAFT)}>{invoiceStatusLabel(selected)}</span><button type="button" onClick={() => setSelected(null)} aria-label="Tutup detail invoice" className="rounded-xl p-8 text-[#000000] transition-colors hover:bg-[#F1F5F9] hover:text-[#000000]"><X size={18} /></button></div></div>
        <div className="grid gap-12 sm:grid-cols-2 lg:grid-cols-4"><Info label="Tanggal Invoice" value={formatIdDate(selected.issueDate)} /><Info label="Jatuh Tempo" value={formatIdDate(selected.dueDate)} /><Info label="PO / Nomor Penawaran" value={invoiceSourceLabel(selected)} /><Info label="Total" value={formatIdr(selected.total)} /><Info label="Dibayar Terverifikasi" value={formatIdr(selected.paidAmount)} /><Info label="Sisa Tagihan" value={formatIdr(selected.balance)} /><Info label="Subtotal" value={formatIdr(selected.subtotal)} /><Info label="Pajak" value={formatIdr(selected.taxAmount)} /></div>
        {selected.notes && <p className="mt-12 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-14 leading-[1.5] text-[#000000]">{selected.notes}</p>}
        <div className="mt-16 overflow-x-auto rounded-xl border border-[#E2E8F0]"><table className="w-full min-w-[72rem] text-left text-[1.35rem]"><thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#000000]"><tr><th className="px-14 py-12 font-semibold leading-[1.4]">Barang / Jasa</th><th className="px-14 py-12 font-semibold leading-[1.4]">Jumlah</th><th className="px-14 py-12 font-semibold leading-[1.4]">Satuan</th><th className="px-14 py-12 text-right font-semibold leading-[1.4]">Harga Satuan</th><th className="px-14 py-12 text-right font-semibold leading-[1.4]">Diskon</th><th className="px-14 py-12 text-right font-semibold leading-[1.4]">Pajak</th><th className="px-14 py-12 text-right font-semibold leading-[1.4]">Total</th></tr></thead><tbody>{selected.items.map((item, index) => <tr key={item.id || index} className="border-t border-[#E2E8F0]"><td className="px-14 py-12 leading-[1.45] text-[#000000]">{item.description}</td><td className="px-14 py-12 leading-[1.45] text-[#000000]">{item.quantity}</td><td className="px-14 py-12 leading-[1.45] text-[#000000]">{item.unit}</td><td className="px-14 py-12 text-right leading-[1.45] tabular-nums text-[#000000]">{formatIdr(item.unitPrice)}</td><td className="px-14 py-12 text-right leading-[1.45] tabular-nums text-[#000000]">{formatIdr(item.discount)}</td><td className="px-14 py-12 text-right leading-[1.45] tabular-nums text-[#000000]">{item.taxRate}%</td><td className="px-14 py-12 text-right font-semibold leading-[1.45] tabular-nums text-[#000000]">{formatIdr(item.total)}</td></tr>)}</tbody></table></div>

        {/* Riwayat Pembayaran Terkait Invoice */}
        <section className="mt-16 rounded-xl border border-[#E2E8F0] p-16" aria-label="Riwayat Pembayaran Invoice">
          <div className="mb-12 flex flex-wrap items-center justify-between gap-12">
            <div>
              <h3 className="text-[1.6rem] font-semibold leading-[1.4] text-[#000000]">Riwayat Pembayaran</h3>
              <p className="mt-2 text-[1.3rem] leading-[1.4] text-[#000000]">
                Hanya pembayaran berstatus <strong>Terverifikasi</strong> yang mengurangi sisa tagihan invoice.
              </p>
            </div>
            {selected.status !== 'DRAFT' && selected.status !== 'CANCELLED' && Number(selected.balance) > 0 && (
              <button
                type="button"
                onClick={() => switchToPaymentForInvoice(selected.id)}
                className="inline-flex min-h-[3.8rem] items-center gap-6 rounded-xl border border-[#0000FF] bg-[#0000FF] px-14 py-8 text-[1.3rem] font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#0000D0]"
              >
                <Plus size={15} className="text-white" />
                <span>Tambah Pembayaran</span>
              </button>
            )}
          </div>
          {selected.payments && selected.payments.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border border-[#E2E8F0]">
              <table className="w-full min-w-[68rem] text-left text-[1.3rem]">
                <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#000000]">
                  <tr>
                    <th className="px-14 py-10 font-semibold leading-[1.4]">Tanggal</th>
                    <th className="px-14 py-10 font-semibold leading-[1.4]">Referensi</th>
                    <th className="px-14 py-10 font-semibold leading-[1.4]">Metode</th>
                    <th className="px-14 py-10 text-right font-semibold leading-[1.4]">Nominal</th>
                    <th className="px-14 py-10 font-semibold leading-[1.4]">Bukti</th>
                    <th className="px-14 py-10 font-semibold leading-[1.4]">Status</th>
                    <th className="px-14 py-10 font-semibold leading-[1.4]">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.payments.map((payment) => (
                    <tr key={payment.id} className="border-t border-[#E2E8F0]">
                      <td className="px-14 py-10 leading-[1.45] text-[#000000]">{formatIdDate(payment.paymentDate)}</td>
                      <td className="px-14 py-10 font-medium leading-[1.45] text-[#000000]">{payment.reference || '—'}</td>
                      <td className="px-14 py-10 leading-[1.45] text-[#000000]">{payment.method}</td>
                      <td className="px-14 py-10 text-right font-semibold leading-[1.45] tabular-nums text-[#000000]">{formatIdr(payment.amount)}</td>
                      <td className="px-14 py-10 leading-[1.45] text-[#000000]">
                        {payment.attachments?.length ? (
                          <div className="flex flex-wrap gap-6">
                            {payment.attachments.map((att) => (
                              <a
                                key={att.id}
                                href={fileUrl(att.url)}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-4 text-[1.25rem] font-medium text-[#0000FF] hover:underline"
                              >
                                <Paperclip size={13} />
                                <span className="max-w-[16rem] truncate">{att.name}</span>
                              </a>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[1.25rem] text-[#64748B]">Belum ada bukti</span>
                        )}
                      </td>
                      <td className="px-14 py-10">
                        <span className={clsx('inline-flex items-center whitespace-nowrap rounded-full px-10 py-4 text-[1.15rem] font-semibold leading-[1.35]', paymentStatusColor[payment.status])}>
                          {paymentStatusText[payment.status] || payment.status}
                        </span>
                      </td>
                      <td className="px-14 py-10">
                        <button
                          type="button"
                          onClick={() => switchToPaymentDetail(payment.id)}
                          className={ACTION_BUTTON_CLASSES.preview}
                        >
                          <Eye size={13} />
                          <span>Kelola</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-[1.35rem] leading-[1.4] text-[#000000]">Belum ada catatan pembayaran untuk invoice ini.</p>
          )}
        </section>

        {selected.statusHistory?.length > 0 && <section className="mt-16 rounded-xl border border-[#E2E8F0] p-16"><h3 className="mb-8 font-semibold leading-[1.4] text-[#000000]">Riwayat Status</h3><ul className="space-y-6 text-[1.35rem] leading-[1.45] text-[#000000]">{selected.statusHistory.map((entry, index) => <li key={`${entry.createdAt}-${index}`}>{formatIdDate(entry.createdAt)} · {statusLabels[entry.fromStatus || ''] || '—'} → {statusLabels[entry.toStatus] || entry.toStatus}{entry.note ? ` — ${entry.note}` : ''}</li>)}</ul></section>}
        <SupportingDocuments
          heading={
            selected.direction === 'IN'
              ? 'Dokumen Lainnya (Invoice Asli Pemasok, Faktur Pajak, atau lainnya)'
              : 'Dokumen Lainnya (Faktur Pajak, Surat Jalan, atau lainnya)'
          }
          relationField="invoiceId"
          relationId={selected.id}
          defaultDirection={selected.direction === 'IN' ? 'IN' : 'OUT'}
          defaultPartyName={selected.customerName}
          defaultNumber={selected.number}
          disabled={selected.status === 'CANCELLED'}
        />
        <AuditHistory
          entityId={selected.id}
          refreshKey={`${selected.status}-${selected.total}-${selected.paidAmount}`}
          onRestored={() => {
            void openInvoiceDetail(selected.id)
            void loadRows()
          }}
        />
        <div className="mt-18 flex flex-wrap justify-end gap-10">
          {selected.direction === 'OUT' &&
            (['pdf', 'docx', 'xlsx'] as ExportFormat[]).map((format) => (
              <button
                key={format}
                type="button"
                onClick={() => void downloadInvoice(selected, format)}
                aria-label={`Unduh invoice ${format.toUpperCase()}`}
                className="inline-flex min-h-[4rem] items-center gap-6 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 font-semibold leading-[1.4] text-[#0000FF] transition-colors hover:bg-[#F8FAFC]"
              >
                <Download size={14} />
                <span>{format.toUpperCase()}</span>
              </button>
            ))}
          {(selected.direction === 'IN' ? (selected.status !== 'CANCELLED' && !selected.payments?.length) : selected.status === 'DRAFT') && (
            <button type="button" onClick={() => editInvoice(selected)} className="btn-action-edit inline-flex min-h-[4rem] items-center gap-6 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 font-semibold leading-[1.4] text-[#0000FF] transition-colors hover:bg-[#F8FAFC]">
              <Pencil size={14} />
              <span>{selected.direction === 'IN' ? 'Edit Invoice In' : 'Edit Draft'}</span>
            </button>
          )}
          {selected.direction !== 'IN' && selected.status === 'DRAFT' && (
            <button type="button" onClick={() => void issueInvoice(selected)} className="min-h-[4rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-16 py-10 font-semibold leading-[1.4] text-[#0000FF] transition-colors hover:bg-[#F8FAFC]">
              Terbitkan
            </button>
          )}
          {isAdmin && (selected.direction === 'IN' ? (selected.status !== 'CANCELLED' && !selected.payments?.length) : selected.status === 'DRAFT') && (
            <button type="button" onClick={() => void deleteInvoice(selected)} className="inline-flex min-h-[4rem] items-center gap-6 rounded-xl border border-[#B91C1C] bg-[#B91C1C] px-14 py-10 font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#991B1B]">
              <Trash2 size={14} />
              <span>{selected.direction === 'IN' ? 'Hapus Invoice' : 'Hapus Draft'}</span>
            </button>
          )}
          {selected.status !== 'DRAFT' && selected.status !== 'CANCELLED' && <button type="button" onClick={() => switchToPaymentForInvoice(selected.id)} className="min-h-[4rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-16 py-10 font-semibold leading-[1.4] text-[#0000FF] transition-colors hover:bg-[#F8FAFC]">Catat Pembayaran</button>}{selected.status !== 'CANCELLED' && <button type="button" onClick={() => void cancelInvoice(selected)} className="min-h-[4rem] rounded-xl border border-[#B91C1C] bg-[#B91C1C] px-14 py-10 font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#991B1B]">Batalkan Invoice</button>}<button type="button" onClick={() => setSelected(null)} className="min-h-[4rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-16 py-10 leading-[1.4] text-[#000000] transition-colors hover:bg-[#F1F5F9]">Tutup</button></div>
      </div></div>}
    </div>
  )

  function updateItem(index: number, key: keyof InvoiceItem, value: string) {
    setForm((current) => ({
      ...current,
      items: current.items.map((item, itemIndex) => {
        if (itemIndex !== index) return item
        const next = { ...item, [key]: value }
        if (key === 'description') {
          const known = priceItems.find((price) => price.description === value)
          if (known) Object.assign(next, { unit: known.unit, unitPrice: known.unitPrice, taxRate: known.taxRate })
        }
        return next
      }),
    }))
  }

  async function changeDirection(direction: Direction) {
    if (direction === form.direction) return
    setForm((current) => ({ ...current, direction, quotationId: '', purchaseOrderId: '', customerName: '', items: [emptyItem(calculationRules.defaultTaxRate)] }))
    const number = editing ? form.number : await previewInvoiceNumber(direction, rows)
    setForm((current) => current.direction === direction && current.number === form.number ? { ...current, number } : current)
  }

  async function downloadInvoice(invoice: Invoice, format: ExportFormat) {
    showLoading(`Menyiapkan ${format.toUpperCase()}...`)
    try {
      if (format === 'pdf' && invoice.status !== 'DRAFT') {
        const archive = await billingRequest<{ url: string; filename: string }>(`/invoices/${invoice.id}/archive`).catch(() => null)
        if (archive) {
          const link = document.createElement('a')
          link.href = fileUrl(archive.url)
          link.download = archive.filename
          document.body.appendChild(link)
          link.click()
          link.remove()
          closeNotification()
          return
        }
      }
      await exportDocument(invoiceExport(invoice), format)
      closeNotification()
    } catch (error) {
      closeNotification()
      await showError('Ekspor invoice gagal', error instanceof Error ? error.message : 'Silakan coba kembali.')
    }
  }
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0"><span className="mb-6 block text-[1.4rem] font-medium leading-[1.4] text-[#000000]">{label}</span>{children}</label>
}

function Info({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-14"><p className="text-[1.3rem] leading-[1.4] text-[#000000]">{label}</p><p className="mt-4 break-words text-[1.4rem] font-medium leading-[1.45] text-[#000000]">{value}</p></div>
}
