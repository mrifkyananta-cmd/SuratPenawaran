import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Download, Eye, FileText, Paperclip, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { closeNotification, showConfirm, showError, showLoading, showSuccess, showTextInput, showWarning } from '@/utils/notifications'
import { billingRequest, dateInputValue, fileUrl, formatIdDate, formatIdr, todayInputValue } from '@/utils/billingApi'
import { ACTION_BUTTON_CLASSES, getSemanticStatusClass } from '@/utils/semanticTokens'
import AuditHistory from '@/components/common/auditHistory'
import SupportingDocuments from '@/components/common/supportingDocuments'
import { exportDocument, type ExportFormat } from '@/utils/billingExport'
import { fetchNextNumber, useMasterData, type Direction } from '@/utils/documentApi'

type POAttachment = { id: string; name: string; url: string; mimeType: string; size: number; uploadedAt: string }
type POItem = { id?: string; description: string; quantity: string | number; unit: string; unitPrice: string | number; discount: string | number; taxRate: string | number; subtotal?: string | number; taxAmount?: string | number; total?: string | number }
type QuotationOption = {
  direction: Direction
  id: string
  number: string
  recipient: string
  taxEnabled?: boolean
  taxMode?: string
  taxRate?: number
  taxManualAmount?: number
  items?: Array<{ id: string; description: string; quantity: number; unit: string; unitPrice: number; discount?: number; taxRate?: number }>
}
type PurchaseOrder = {
  id: string; poNumber: string; direction?: Direction; date: string; receivedAt: string; recipient: string; amount: string | null; items: POItem[]
  status: 'RECEIVED' | 'CANCELLED'; notes: string | null; source: string; quotationId: string | null
  quotation?: { id: string; number: string; recipient: string } | null; attachments: POAttachment[]
  invoices?: Array<{ id: string; number: string; status: string; total: string }>
}
type POForm = { poNumber: string; direction: Direction; date: string; receivedAt: string; recipient: string; quotationId: string; amount: string; notes: string; file: File | null; items: POItem[] }

const today = todayInputValue()
const emptyForm = (direction: Direction = 'IN', poNumber = ''): POForm => ({ poNumber, direction, date: today, receivedAt: today, recipient: '', quotationId: '', amount: '', notes: '', file: null, items: [] })
const emptyPOItem = (): POItem => ({ description: '', quantity: '1', unit: 'pcs', unitPrice: '0', discount: '0', taxRate: '0' })

function poItemTotals(item: POItem) {
  const subtotalCents = Number(item.quantity || 0) * Math.round(Number(item.unitPrice || 0) * 100) - Math.round(Number(item.discount || 0) * 100)
  const taxHundredths = Math.round(Number(item.taxRate || 0) * 100)
  const taxCents = taxHundredths === 0 && item.taxAmount != null ? Math.round(Number(item.taxAmount) * 100) : Math.round(subtotalCents * taxHundredths / 10000)
  return { subtotal: subtotalCents / 100, tax: taxCents / 100, total: (subtotalCents + taxCents) / 100 }
}

function effectiveQuoteItemTaxRate(quote: QuotationOption | undefined, item: QuotationOption['items'][number]): number {
  if (quote?.taxEnabled === false) return 0
  const itemRate = Math.max(0, Number(item.taxRate || 0))
  if (itemRate > 0) return itemRate
  if (quote?.taxMode === 'percent') return Math.max(0, Number(quote.taxRate || 0))
  return 0
}

function quotationItemsForPO(quote?: QuotationOption): POItem[] {
  const items: POItem[] = (quote?.items || []).map((item) => ({
    id: item.id,
    description: item.description,
    quantity: String(item.quantity),
    unit: item.unit,
    unitPrice: String(item.unitPrice),
    discount: String(item.discount || 0),
    taxRate: String(effectiveQuoteItemTaxRate(quote, item)),
  }))
  const hasItemTax = (quote?.items || []).some((item) => Number(item.taxRate || 0) > 0)
  const manualTax = !hasItemTax && quote?.taxEnabled !== false && quote?.taxMode === 'manual' ? Math.max(0, Number(quote.taxManualAmount || 0)) : 0
  if (manualTax > 0 && items.length) {
    const weights = items.map((item) => Math.round(Number(item.unitPrice) * 100) * Number(item.quantity))
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
    let allocated = 0
    items.forEach((item, index) => {
      const taxCents = Math.round(manualTax * 100)
      const share = index === items.length - 1 ? taxCents - allocated : totalWeight ? Math.floor(taxCents * weights[index] / totalWeight) : 0
      item.taxRate = '0'
      item.taxAmount = String(share / 100)
      allocated += share
    })
  }
  return items
}

function poItemsTotal(items: POItem[]) {
  return items.reduce((sum, item) => sum + poItemTotals(item).total, 0)
}

function computeQuotationTotal(quote?: QuotationOption): number {
  if (!quote?.items?.length) return 0
  const subtotal = quote.items.reduce((sum, item) => {
    const qty = Math.max(0, Number(item.quantity || 0))
    const price = Math.max(0, Number(item.unitPrice || 0))
    const discount = Math.max(0, Number(item.discount || 0))
    return sum + Math.max(0, qty * price - discount)
  }, 0)
  if (quote.taxEnabled === false) return Math.round(subtotal * 100) / 100
  const hasItemTax = quote.items.some((item) => Number(item.taxRate || 0) > 0)
  if (!hasItemTax && quote.taxMode === 'manual' && Number(quote.taxManualAmount) > 0) {
    return Math.round((subtotal + Math.max(0, Number(quote.taxManualAmount))) * 100) / 100
  }
  const itemTax = quote.items.reduce((sum, item) => {
    const qty = Math.max(0, Number(item.quantity || 0))
    const price = Math.max(0, Number(item.unitPrice || 0))
    const discount = Math.max(0, Number(item.discount || 0))
    const net = Math.max(0, qty * price - discount)
    const rate = effectiveQuoteItemTaxRate(quote, item)
    return sum + (net * rate) / 100
  }, 0)
  return Math.round((subtotal + itemTax) * 100) / 100
}

function poStatus(status: string) {
  return status === 'CANCELLED'
    ? getSemanticStatusClass('Cancelled')
    : getSemanticStatusClass('Diterima')
}

export default function PurchaseOrderPage() {
  const navigate = useNavigate()
  const [rows, setRows] = useState<PurchaseOrder[]>([])
  const [quotations, setQuotations] = useState<QuotationOption[]>([])
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [directionFilter, setDirectionFilter] = useState('')
  const { parties } = useMasterData()
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<POForm>(emptyForm)
  const [editing, setEditing] = useState<PurchaseOrder | null>(null)
  const [selected, setSelected] = useState<PurchaseOrder | null>(null)
  const [isFormOpen, setIsFormOpen] = useState(false)

  const loadRows = useCallback(async () => {
    const query = new URLSearchParams()
    if (search.trim()) query.set('search', search.trim())
    if (status) query.set('status', status)
    if (directionFilter) query.set('direction', directionFilter)
    const data = await billingRequest<PurchaseOrder[]>(`/purchase-orders?${query.toString()}`)
    setRows(data)
  }, [search, status, directionFilter])

  useEffect(() => {
    let active = true
    const load = async () => {
      setLoading(true)
      try {
        const legacyKey = 'luma-po-legacy-import-checked'
        if (!localStorage.getItem(legacyKey)) {
          const legacy = JSON.parse(localStorage.getItem('luma-po-quick-in') || '[]') as unknown
          if (Array.isArray(legacy) && legacy.length > 0) {
            const imported = await billingRequest<{ imported: number; results: Array<{ result: string; reason?: string }> }>('/purchase-orders/import-legacy', {
              method: 'POST', body: JSON.stringify({ records: legacy }),
            })
            const hasInvalidRecords = imported.results.some((record) => record.result === 'invalid')
            if (!hasInvalidRecords) localStorage.setItem(legacyKey, 'true')
            if (imported.imported > 0) await showSuccess('Quick In lama berhasil diimpor', `${imported.imported} PO disimpan ke database. Data lokal tetap dipertahankan.`)
            const skipped = imported.results.filter((record) => ['duplicate-number', 'invalid'].includes(record.result))
            if (skipped.length) await showWarning('Sebagian Quick In perlu diperiksa', `${skipped.length} catatan duplikat atau tidak valid tidak ditandai sebagai selesai jika datanya perlu diperbaiki. Data lokal tidak dihapus.`)
          } else {
            localStorage.setItem(legacyKey, 'true')
          }
        }
        const [purchaseOrders, quoteRows] = await Promise.all([
          billingRequest<PurchaseOrder[]>('/purchase-orders'),
          billingRequest<QuotationOption[]>('/quotations'),
        ])
        if (active) { setRows(purchaseOrders); setQuotations(quoteRows) }
      } catch (error) {
        if (active) await showError('Data PO belum dapat dimuat', error instanceof Error ? error.message : 'Periksa koneksi backend.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (loading) return
    void loadRows().catch((error) => showError('Pencarian PO gagal', error instanceof Error ? error.message : 'Silakan coba kembali.'))
  }, [loadRows, loading])

  const openCreate = async (direction: Direction = 'IN') => {
    const number = direction === 'OUT' ? await fetchNextNumber('PURCHASE_ORDER', direction, today).catch(() => '') : ''
    setSelected(null); setEditing(null); setForm(emptyForm(direction, number)); setIsFormOpen(true)
  }
  const changeDirection = async (direction: Direction) => {
    if (direction === form.direction) return
    const prevNumber = form.poNumber
    setForm((current) => ({ ...current, direction, poNumber: editing ? current.poNumber : '', quotationId: '', recipient: '', amount: '', items: [] }))
    if (editing || direction === 'IN') return
    const number = await fetchNextNumber('PURCHASE_ORDER', direction, form.date).catch(() => '')
    setForm((current) => current.direction === direction && (current.poNumber === '' || current.poNumber === prevNumber) ? { ...current, poNumber: number } : current)
  }
  const downloadPO = async (row: PurchaseOrder, format: ExportFormat) => {
    showLoading(`Menyiapkan ${format.toUpperCase()}...`)
    try {
      const isOut = row.direction === 'OUT'
      await exportDocument({
        title: 'PURCHASE ORDER',
        number: row.poNumber,
        directionLabel: isOut ? 'PO Out (Pesanan ke Pemasok)' : 'PO In (Pesanan dari Customer)',
        partyLabel: isOut ? 'Pemasok' : 'Customer',
        party: row.recipient,
        date: row.date,
        meta: [
          [isOut ? 'Tanggal diterbitkan' : 'Tanggal diterima', formatIdDate(row.receivedAt)],
          [isOut ? 'Quotation In Asal' : 'Quotation Out Asal', row.quotation?.number || 'Tidak terhubung'],
          ['Status', row.status === 'CANCELLED' ? 'Dibatalkan' : isOut ? 'Diterbitkan' : 'Diterima'],
        ],
    totals: [['Nilai PO', row.amount ? formatIdr(row.amount) : 'Belum dicatat']],
        notes: row.notes,
      }, format)
      closeNotification()
    } catch (error) {
      closeNotification()
      await showError('Ekspor PO gagal', error instanceof Error ? error.message : 'Silakan coba kembali.')
    }
  }
  const openEdit = async (row: PurchaseOrder) => {
    setSelected(null)
    // Always edit the latest detail, especially PO Out whose products may have
    // been updated from another session after the list was loaded.
    const current = await billingRequest<PurchaseOrder>(`/purchase-orders/${row.id}`).catch(() => row)
    setEditing(current)
    setForm({ poNumber: current.poNumber, direction: current.direction === 'OUT' ? 'OUT' : 'IN', date: dateInputValue(current.date), receivedAt: dateInputValue(current.receivedAt), recipient: current.recipient, quotationId: current.quotationId || '', amount: current.amount || '', notes: current.notes || '', file: null, items: (current.items || []).map((item) => ({ ...item, quantity: String(item.quantity), unitPrice: String(item.unitPrice), discount: String(item.discount), taxRate: String(item.taxRate) })) })
    setIsFormOpen(true)
  }

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!form.poNumber.trim() || !form.recipient.trim()) {
      await showWarning('Data belum lengkap', form.direction === 'OUT' ? 'Nomor PO dan nama pemasok wajib diisi.' : 'Nomor PO dan nama customer wajib diisi.')
      return
    }
    const invalidItemIndex = form.items.findIndex((item) => {
      const quantity = Number(item.quantity)
      const numericValues = [quantity, Number(item.unitPrice), Number(item.discount), Number(item.taxRate)]
      return !Number.isInteger(quantity) || numericValues.some((value) => !Number.isFinite(value) || value < 0)
    })
    if (invalidItemIndex >= 0 || (!form.items.length && form.amount && (!Number.isFinite(Number(form.amount)) || Number(form.amount) < 0))) {
      await showWarning('Nilai PO tidak valid', invalidItemIndex >= 0 ? `Quantity, harga, diskon, dan pajak produk ${invalidItemIndex + 1} harus berupa angka minimal 0; quantity harus bilangan bulat.` : 'Nilai PO harus berupa angka minimal 0.')
      return
    }
    showLoading(editing ? 'Menyimpan perubahan PO...' : form.direction === 'OUT' ? 'Menerbitkan PO Out...' : 'Mencatat PO In...')
    let saved: PurchaseOrder
    try {
      const shouldSaveItems = form.items.length > 0 || Boolean(editing?.items?.length)
      saved = await billingRequest<PurchaseOrder>(editing ? `/purchase-orders/${editing.id}` : '/purchase-orders', {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify({ poNumber: form.poNumber, direction: form.direction, date: form.date, receivedAt: form.receivedAt, recipient: form.recipient, quotationId: form.quotationId || null, amount: shouldSaveItems ? String(poItemsTotal(form.items)) : form.amount || null, notes: form.notes, ...(shouldSaveItems ? { items: form.items } : {}) }),
      })
    } catch (error) {
      closeNotification()
      await showError('PO belum berhasil disimpan', error instanceof Error ? error.message : 'Periksa koneksi backend lalu coba kembali.')
      return
    }
    if (form.file) {
      try {
        const formData = new FormData()
        formData.append('file', form.file)
        await billingRequest(`/purchase-orders/${saved.id}/attachments`, { method: 'POST', body: formData })
      } catch (error) {
        closeNotification(); setEditing(null); setIsFormOpen(false); await loadRows()
        await showWarning('PO tersimpan, lampiran belum terunggah', error instanceof Error ? error.message : 'PO sudah tercatat. Unggah lampiran dari detail PO.')
        return
      }
    }
    closeNotification()
    setEditing(null)
    setIsFormOpen(false)
    await loadRows()
    await showSuccess(editing ? 'PO berhasil diperbarui' : 'PO berhasil dicatat')
  }

  const cancelPO = async (row: PurchaseOrder) => {
    const reason = await showTextInput('Batalkan Purchase Order', 'Alasan pembatalan')
    if (!reason) return
    if (!(await showConfirm('Konfirmasi pembatalan PO', `PO ${row.poNumber} akan ditandai dibatalkan.`, 'Ya, batalkan'))) return
    showLoading('Membatalkan PO...')
    try {
      await billingRequest(`/purchase-orders/${row.id}/cancel`, { method: 'PATCH', body: JSON.stringify({ reason }) })
      closeNotification()
      setSelected(null)
      await loadRows()
      await showSuccess('Purchase Order dibatalkan')
    } catch (error) {
      closeNotification()
      await showError('PO belum dibatalkan', error instanceof Error ? error.message : 'Periksa koneksi backend.')
    }
  }

  const deleteAttachment = async (attachment: POAttachment) => {
    if (!selected || !(await showConfirm('Hapus lampiran PO?', attachment.name, 'Ya, hapus'))) return
    showLoading('Menghapus lampiran...')
    try {
      await billingRequest(`/purchase-orders/${selected.id}/attachments/${attachment.id}`, { method: 'DELETE' })
      closeNotification()
      const updated = await billingRequest<PurchaseOrder>(`/purchase-orders/${selected.id}`)
      setSelected(updated)
      await loadRows()
      await showSuccess('Lampiran berhasil dihapus')
    } catch (error) {
      closeNotification()
      await showError('Lampiran belum dihapus', error instanceof Error ? error.message : 'Periksa koneksi backend.')
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-20 py-8">
      <header className="flex flex-wrap items-start justify-between gap-12">
        <div>
          <h1 className="text-[2.6rem] font-semibold leading-[1.3] text-[#000000]">Purchase Order</h1>
          <p className="mt-4 text-[1.4rem] leading-[1.5] text-[#000000]">Kelola PO In (pesanan masuk dari customer) dan PO Out (pesanan pembelian kita ke pemasok) serta hubungkan dengan Quotation.</p>
        </div>
        <div className="flex flex-wrap gap-10">
          <button type="button" onClick={() => navigate('/quotation')} className="inline-flex min-h-[4.2rem] items-center gap-8 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-16 py-10 text-[1.4rem] font-medium leading-[1.4] text-[#000000] transition-colors hover:bg-[#F1F5F9]"><ArrowLeft size={16} className="text-[#000000]" />Quotation</button>
          <button type="button" onClick={() => void openCreate('OUT')} className="inline-flex min-h-[4.2rem] items-center gap-8 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-16 py-10 text-[1.4rem] font-medium leading-[1.4] text-[#000000] transition-colors hover:bg-[#F1F5F9]"><Plus size={16} className="text-[#000000]" />PO Out</button>
          <button type="button" onClick={() => void openCreate('IN')} className="inline-flex min-h-[4.2rem] items-center gap-8 rounded-xl border border-[#0000FF] bg-[#0000FF] px-18 py-10 text-[1.4rem] font-semibold leading-[1.4] text-white transition-colors hover:bg-[#0000D0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0000FF]"><Plus size={17} className="text-white" />PO In / Quick In</button>
        </div>
      </header>

      <section className="rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-20">
        <div className="mb-16 flex flex-wrap items-center justify-between gap-12">
          <label className="relative w-full max-w-[42rem]">
            <Search aria-hidden="true" className="absolute left-14 top-1/2 -translate-y-1/2 text-[#64748B]" size={16} />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cari nomor PO, customer, atau pemasok" className="min-h-[4.2rem] w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] py-10 pl-40 pr-14 text-[1.4rem] leading-[1.4] text-[#475569] placeholder:text-[#64748B] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]" />
          </label>
          <select aria-label="Filter status PO" value={status} onChange={(event) => setStatus(event.target.value)} className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 text-[1.35rem] leading-[1.4] text-[#000000] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]">
            <option value="">Semua status</option><option value="RECEIVED">Aktif (Diterima / Diterbitkan)</option><option value="CANCELLED">Dibatalkan</option>
          </select>
          <select aria-label="Filter jenis PO" value={directionFilter} onChange={(event) => setDirectionFilter(event.target.value)} className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 text-[1.35rem] leading-[1.4] text-[#000000] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]">
            <option value="">PO In &amp; Out</option><option value="IN">PO In (Dari Customer)</option><option value="OUT">PO Out (Ke Pemasok)</option>
          </select>
          <span className="text-[1.35rem] leading-[1.4] text-[#000000]">{rows.length} PO</span>
        </div>
        <div className="overflow-x-auto rounded-xl border border-[#E2E8F0]">
          <table className="w-full min-w-[92rem] text-left text-[1.35rem]">
            <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#000000]"><tr>
              <th className="px-16 py-14 text-[1.3rem] font-semibold leading-[1.4]">Nomor PO</th><th className="px-16 py-14 text-[1.3rem] font-semibold leading-[1.4]">Customer / Pemasok</th><th className="px-16 py-14 text-[1.3rem] font-semibold leading-[1.4]">Tgl. Diterima / Terbit</th><th className="px-16 py-14 text-[1.3rem] font-semibold leading-[1.4]">Quotation Asal</th><th className="px-16 py-14 text-right text-[1.3rem] font-semibold leading-[1.4]">Nilai PO</th><th className="px-16 py-14 text-[1.3rem] font-semibold leading-[1.4]">Status</th><th className="px-16 py-14 text-[1.3rem] font-semibold leading-[1.4]">Aksi</th>
            </tr></thead>
            <tbody>
              {loading ? <tr><td colSpan={7} className="p-24 text-center text-[#000000]">Memuat data PO…</td></tr> : rows.length === 0 ? <tr><td colSpan={7} className="p-24 text-center text-[#000000]">Belum ada PO yang tercatat.</td></tr> : rows.map((row) => (
                <tr key={row.id} className="border-t border-[#E2E8F0] transition-colors hover:bg-[#F8FAFC]">
                  <td className="px-16 py-14 font-semibold leading-[1.45] text-[#000000]">{row.poNumber}<span className="block text-[1.2rem] font-normal text-[#0000FF]">{row.direction === 'OUT' ? 'PO Out · Ke Pemasok' : 'PO In · Dari Customer'}</span></td><td className="px-16 py-14 leading-[1.45] text-[#000000]">{row.recipient}<span className="block text-[1.2rem] font-normal text-[#000000]">{row.direction === 'OUT' ? 'Pemasok' : 'Customer'}</span></td><td className="px-16 py-14 leading-[1.45] text-[#000000]">{formatIdDate(row.receivedAt)}</td><td className="px-16 py-14 leading-[1.45] text-[#000000]">{row.quotation?.number || '—'}</td><td className="px-16 py-14 text-right leading-[1.45] text-[#000000]">{row.amount ? formatIdr(row.amount) : '—'}</td><td className="px-16 py-14"><span className={clsx('inline-flex items-center whitespace-nowrap rounded-full px-10 py-4 text-[1.2rem] font-semibold leading-[1.35]', poStatus(row.status))}>{row.status === 'CANCELLED' ? 'Dibatalkan' : row.direction === 'OUT' ? 'Diterbitkan' : 'Diterima'}</span></td>
                  <td className="px-16 py-14"><div className="flex items-center gap-8"><button type="button" onClick={() => setSelected(row)} className={ACTION_BUTTON_CLASSES.preview}><Eye size={14} /><span>Detail</span></button>{row.status !== 'CANCELLED' && <button type="button" onClick={() => void openEdit(row)} className={ACTION_BUTTON_CLASSES.edit}><Pencil size={13} /><span>Edit</span></button>}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {selected && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-20" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null) }}>
        <div className="max-h-[90vh] w-full max-w-[74rem] overflow-auto rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-24 shadow-xl">
          <div className="mb-16 flex items-start justify-between gap-12"><div><h2 className="text-[2.2rem] font-semibold leading-[1.3] text-[#000000]">{selected.direction === 'OUT' ? 'Detail PO Out (Pesanan ke Pemasok)' : 'Detail PO In (Pesanan dari Customer)'}</h2><p className="mt-4 text-[1.35rem] leading-[1.4] text-[#000000]">{selected.poNumber}</p></div><button type="button" onClick={() => setSelected(null)} aria-label="Tutup detail PO" className="rounded-xl p-8 text-[#000000] transition-colors hover:bg-[#F1F5F9] hover:text-[#000000]"><X size={18} /></button></div>
          <div className="grid gap-12 sm:grid-cols-2">
            <Info label={selected.direction === 'OUT' ? 'Pemasok (Supplier)' : 'Customer (Pelanggan)'} value={selected.recipient} /><Info label="Tanggal PO" value={formatIdDate(selected.date)} /><Info label={selected.direction === 'OUT' ? 'Tanggal diterbitkan / dikirim' : 'Tanggal diterima'} value={formatIdDate(selected.receivedAt)} /><Info label={selected.direction === 'OUT' ? 'Quotation In Asal' : 'Quotation Out Asal'} value={selected.quotation?.number || 'Tidak terhubung'} /><Info label="Nilai PO" value={selected.amount ? formatIdr(selected.amount) : 'Belum dicatat'} /><Info label="Status" value={selected.status === 'CANCELLED' ? 'Dibatalkan' : selected.direction === 'OUT' ? 'Diterbitkan' : 'Diterima'} />
          </div>
          {selected.items?.length > 0 && <section className="mt-16 overflow-x-auto rounded-xl border border-[#E2E8F0] p-14"><h3 className="mb-10 text-[1.7rem] font-semibold text-[#000000]">Rincian Produk PO</h3><table className="w-full min-w-[60rem] text-left text-[1.3rem]"><thead><tr className="border-b border-[#E2E8F0]"><th className="py-8">Produk</th><th className="py-8">Jumlah</th><th className="py-8 text-right">Harga</th><th className="py-8 text-right">Subtotal</th><th className="py-8 text-right">Total</th></tr></thead><tbody>{selected.items.map((item, index) => <tr key={item.id || index} className="border-b border-[#E2E8F0]"><td className="py-8">{item.description}</td><td className="py-8">{item.quantity} {item.unit}</td><td className="py-8 text-right">{formatIdr(item.unitPrice)}</td><td className="py-8 text-right">{formatIdr(item.subtotal || 0)}</td><td className="py-8 text-right">{formatIdr(item.total || item.subtotal || 0)}</td></tr>)}</tbody></table><p className="mt-10 text-right text-[1.4rem] font-semibold">Total item: {formatIdr(selected.amount || 0)}</p></section>}
          {selected.notes && <p className="mt-12 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-14 text-[1.35rem] leading-[1.5] text-[#000000]">{selected.notes}</p>}
          <section className="mt-16 rounded-xl border border-[#E2E8F0] p-16">
            <div className="mb-10 flex items-center justify-between gap-12"><h3 className="text-[1.7rem] font-semibold leading-[1.4] text-[#000000]">Lampiran</h3>{selected.status !== 'CANCELLED' && <label className="cursor-pointer text-[1.35rem] font-medium leading-[1.4] text-[#000000] hover:text-[#0000FF]"><Paperclip className="mr-5 inline" size={15} />Tambah file<input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx" className="sr-only" onChange={async (event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (!file) return; const data = new FormData(); data.append('file', file); showLoading('Mengunggah lampiran...'); try { await billingRequest(`/purchase-orders/${selected.id}/attachments`, { method: 'POST', body: data }); closeNotification(); const fresh = await billingRequest<PurchaseOrder>(`/purchase-orders/${selected.id}`); setSelected(fresh); await loadRows(); await showSuccess('Lampiran PO berhasil diunggah') } catch (error) { closeNotification(); await showError('Lampiran belum diunggah', error instanceof Error ? error.message : 'Periksa file dan koneksi backend.') } }} /></label>}</div>
            {selected.attachments.length ? <ul className="divide-y divide-[#E2E8F0]">{selected.attachments.map((file) => <li key={file.id} className="flex min-w-0 items-center gap-10 py-10"><Paperclip size={15} className="shrink-0 text-[#0000FF]" /><a href={fileUrl(file.url)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 break-words text-[1.35rem] leading-[1.4] text-[#0000FF] hover:underline">{file.name}</a><span className="text-[1.2rem] text-[#0000FF]">{(file.size / 1024 / 1024).toFixed(2)} MB</span><button type="button" onClick={() => void deleteAttachment(file)} className={ACTION_BUTTON_CLASSES.delete} aria-label={`Hapus ${file.name}`}><Trash2 size={13} /><span>Hapus</span></button></li>)}</ul> : <p className="text-[1.35rem] leading-[1.4] text-[#0000FF]">Belum ada lampiran.</p>}
          </section>
          <SupportingDocuments
            heading={
              selected.direction === 'IN'
                ? 'Dokumen Lainnya (SPK, Dokumen PO Asli, atau lainnya)'
                : 'Dokumen Lainnya (Dokumen Pendukung, dll)'
            }
            relationField="purchaseOrderId"
            relationId={selected.id}
            defaultDirection={selected.direction === 'OUT' ? 'OUT' : 'IN'}
            defaultPartyName={selected.recipient}
            defaultNumber={selected.poNumber}
            disabled={selected.status === 'CANCELLED'}
          />
          <AuditHistory
            entityId={selected.id}
            refreshKey={`${selected.status}-${selected.attachments.length}`}
            onRestored={() => {
              void billingRequest<PurchaseOrder>(`/purchase-orders/${selected.id}`).then(setSelected).catch(() => {})
              void loadRows()
            }}
          />
          <div className="mt-16 flex flex-wrap justify-end gap-10">
            {selected.direction === 'OUT' && (['pdf', 'docx', 'xlsx'] as ExportFormat[]).map((format) => (
                <button
                  key={format}
                  type="button"
                  onClick={() => void downloadPO(selected, format)}
                  aria-label={`Unduh PO ${format.toUpperCase()}`}
                  className="inline-flex min-h-[4rem] items-center gap-6 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 text-[1.35rem] font-medium leading-[1.4] text-[#000000] transition-colors hover:bg-[#F1F5F9]"
                >
                  <Download size={15} className="text-[#0000FF]" />
                  {format.toUpperCase()}
                </button>
              ))}
            <button type="button" onClick={() => navigate('/invoice', { state: { purchaseOrderId: selected.id } })} className="inline-flex min-h-[4rem] items-center gap-6 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 text-[1.35rem] font-medium leading-[1.4] text-[#000000] transition-colors hover:bg-[#F1F5F9]"><FileText size={15} className="text-[#0000FF]" />{selected.direction === 'IN' ? 'Buat Invoice Out' : 'Catat Invoice In'}</button>
            {selected.status !== 'CANCELLED' && <button type="button" onClick={() => void cancelPO(selected)} className="min-h-[4rem] rounded-xl border border-[#B91C1C] bg-[#B91C1C] px-14 py-10 text-[1.35rem] font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#991B1B]">Batalkan PO</button>}
            <button type="button" onClick={() => setSelected(null)} className="min-h-[4rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-16 py-10 text-[1.35rem] font-semibold leading-[1.4] text-[#0000FF] transition-colors hover:bg-[#F8FAFC]">Tutup</button>
          </div>
        </div>
      </div>}

      {isFormOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-20" onMouseDown={(event) => { if (event.target === event.currentTarget) { setIsFormOpen(false); setEditing(null) } }}>
        <form onSubmit={handleSave} className="max-h-[90vh] w-full max-w-[74rem] overflow-auto rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-24 shadow-xl">
          <div className="mb-16 flex items-start justify-between gap-12">
            <div>
              <h2 className="text-[2.2rem] font-semibold leading-[1.3] text-[#000000]">
                {editing
                  ? form.direction === 'OUT'
                    ? 'Edit PO Out (Pesanan ke Pemasok)'
                    : 'Edit PO In (Pesanan Customer)'
                  : form.direction === 'OUT'
                    ? 'Buat PO Out (Pesanan ke Pemasok)'
                    : 'PO In / Quick In'}
              </h2>
              <p className="mt-4 text-[1.35rem] leading-[1.4] text-[#000000]">
                {form.direction === 'OUT'
                  ? 'Terbitkan pesanan pembelian (PO Out) kita kepada pemasok dan hubungkan dengan Quotation In dari pemasok.'
                  : 'Catat PO atau SPK dari pelanggan dengan nomor dan file aslinya. Hubungkan ke Quotation Out untuk membuat Invoice Out.'}
              </p>
            </div>
            <div className="flex items-center gap-8">
              {form.direction === 'OUT' && (
                <button
                  type="button"
                  disabled={!form.quotationId}
                  onClick={() => {
                    if (!form.quotationId) return
                    setIsFormOpen(false)
                    navigate(`/quotation/surat-penawaran?id=${encodeURIComponent(form.quotationId)}&direction=IN`)
                  }}
                  className="inline-flex min-h-[3.8rem] items-center gap-6 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-12 py-8 text-[1.3rem] font-semibold text-[#0000FF] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50"
                  title={form.quotationId ? 'Buka quotation pemasok yang terhubung' : 'Pilih Quotation In terlebih dahulu'}
                >
                  <FileText size={15} className="text-[#0000FF]" />
                  <span>Edit Quotation Asal</span>
                </button>
              )}
              <button type="button" onClick={() => { setEditing(null); setIsFormOpen(false) }} aria-label="Tutup formulir PO" className="rounded-xl p-8 text-[#000000] transition-colors hover:bg-[#F1F5F9] hover:text-[#000000]"><X size={18} /></button>
            </div>
          </div>
          <div className="grid gap-14 sm:grid-cols-2">
            <Field label="Jenis PO"><select value={form.direction} onChange={(event) => void changeDirection(event.target.value as Direction)} className="control"><option value="IN">PO In (pesanan dari customer)</option><option value="OUT">PO Out (pesanan ke pemasok)</option></select></Field>
            <Field label={form.direction === 'OUT' ? 'Nomor PO (otomatis)' : 'Nomor PO atau SPK (dari customer)'}><input required list={form.direction === 'OUT' ? 'po-number-options' : undefined} placeholder={form.direction === 'OUT' ? 'Otomatis terisi atau ketik nomor PO' : 'Masukkan nomor PO atau SPK dari pelanggan'} maxLength={100} value={form.poNumber} onChange={(event) => setForm({ ...form, poNumber: event.target.value })} className="control" /><datalist id="po-number-options">{quotations.filter((quote) => quote.direction !== form.direction).map((quote) => <option key={quote.id} value={`PO-${quote.number}`}>{`Rekomendasi dari ${quote.number} — ${quote.recipient}`}</option>)}</datalist></Field>
            <Field label={form.direction === 'OUT' ? 'Pemasok' : 'Penerima / Customer'}><input required list="po-party-options" placeholder="Pilih rekomendasi nama" maxLength={250} value={form.recipient} onChange={(event) => setForm({ ...form, recipient: event.target.value })} className="control" /><datalist id="po-party-options">{[...new Set([...parties.filter((party) => party.type === (form.direction === 'OUT' ? 'SUPPLIER' : 'CUSTOMER')).map((party) => party.name), ...quotations.filter((quote) => quote.direction !== form.direction).map((quote) => quote.recipient)])].map((name) => <option key={name} value={name} />)}</datalist></Field>
            <Field label="Tanggal PO"><input required type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} className="control" /></Field>
            <Field label={form.direction === 'OUT' ? 'Tanggal diterbitkan / dikirim' : 'Tanggal diterima'}><input required type="date" value={form.receivedAt} onChange={(event) => setForm({ ...form, receivedAt: event.target.value })} className="control" /></Field>
            <Field label="Quotation asal">
              <select
                value={form.quotationId}
                onChange={(event) => {
                  const quotationId = event.target.value
                  const quote = quotations.find((item) => item.id === quotationId)
                  const computedTotal = computeQuotationTotal(quote)
                  setForm({
                    ...form,
                    quotationId,
                    recipient: quote?.recipient || '',
                    amount: quote && computedTotal > 0 ? String(computedTotal) : '',
                    items: quote ? quotationItemsForPO(quote) : [],
                  })
                }}
                className="control"
              >
                <option value="">{form.direction === 'OUT' ? 'Tidak terkait Quotation In (Pemasok)' : 'Tidak terkait Quotation Out (Customer)'}</option>
                {quotations.filter(quote => quote.direction !== form.direction).map((quote) => <option key={quote.id} value={quote.id}>{quote.number} — {quote.recipient}</option>)}
              </select>
              {form.quotationId && <p className="mt-6 text-[1.25rem] text-[#475569]">Nomor Penawaran sumber: <strong>{quotations.find((item) => item.id === form.quotationId)?.number || '—'}</strong></p>}
            </Field>
            <Field label="Nilai PO (opsional)"><input type="number" min="0" step="0.01" value={form.items.length ? poItemsTotal(form.items).toFixed(2) : form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} disabled={form.items.length > 0} className="control disabled:bg-[#F1F5F9]" /></Field>
            <Field label="Keterangan"><textarea maxLength={2000} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} rows={3} placeholder={form.direction === 'OUT' ? 'Catatan pesanan ke pemasok, ketentuan pengiriman, atau termin pembayaran...' : 'Catatan penerimaan PO dari customer...'} className="control" /></Field>
            <Field label={form.direction === 'OUT' ? 'Dokumen / Lampiran PO Out (PDF/DOCX/XLSX/JPG/PNG/WEBP)' : 'Lampiran Dokumen Asli PO In / SPK (PDF/DOCX/XLSX/JPG/PNG/WEBP)'}><input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx" onChange={(event) => setForm({ ...form, file: event.target.files?.[0] || null })} className="control py-8 text-[1.35rem]" /></Field>
          </div>
          <section className="mt-16 rounded-xl border border-[#E2E8F0] p-14">
            <div className="mb-12 flex items-center justify-between gap-10"><div><h3 className="text-[1.7rem] font-semibold text-[#000000]">Rincian Produk</h3><p className="mt-2 text-[1.3rem] text-[#000000]">Item disimpan sebagai data PO dan total dihitung dari rincian ini.</p></div><button type="button" onClick={() => setForm((current) => ({ ...current, items: [...current.items, emptyPOItem()] }))} className="rounded-xl border border-[#0000FF] bg-[#0000FF] px-12 py-8 text-[1.3rem] font-semibold text-white"><Plus size={14} className="mr-5 inline" />Tambah Produk</button></div>
            {form.items.length === 0 ? <p className="text-[1.3rem] text-[#000000]">Belum ada produk. Produk dari Quotation akan disalin ke PO saat dipilih.</p> : <div className="space-y-10">{form.items.map((item, index) => {
              const { subtotal, total } = poItemTotals(item)
              const update = (key: keyof POItem, value: string) => {
                // Preserve invalid input so native min/step validation can reject it.
                const nextValue = value
                setForm((current) => ({ ...current, items: current.items.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: nextValue } : row) }))
              }
              return <div key={item.id || index} className="grid gap-8 rounded-lg border border-[#E2E8F0] p-10 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Nama produk"><input required maxLength={500} value={item.description} onChange={(event) => update('description', event.target.value)} className="control" /></Field>
                <Field label="Quantity"><input required type="number" min="0" step="1" inputMode="numeric" value={item.quantity} onKeyDown={(event) => { if (['-', '+', '.', ',', 'e', 'E'].includes(event.key)) event.preventDefault() }} onChange={(event) => update('quantity', event.target.value)} className="control" /></Field>
                <Field label="Satuan"><input required maxLength={50} value={item.unit} onChange={(event) => update('unit', event.target.value)} className="control" /></Field>
                <Field label="Harga satuan"><input required type="number" min="0" step="0.01" value={item.unitPrice} onKeyDown={(event) => { if (['-', '+', 'e', 'E'].includes(event.key)) event.preventDefault() }} onChange={(event) => update('unitPrice', event.target.value)} className="control" /></Field>
                <Field label="Diskon"><input type="number" min="0" step="0.01" value={item.discount} onKeyDown={(event) => { if (['-', '+', 'e', 'E'].includes(event.key)) event.preventDefault() }} onChange={(event) => update('discount', event.target.value)} className="control" /></Field>
                <Field label="Pajak (%)"><input type="number" min="0" max="999.99" step="0.01" value={item.taxRate} onKeyDown={(event) => { if (['-', '+', 'e', 'E'].includes(event.key)) event.preventDefault() }} onChange={(event) => update('taxRate', event.target.value)} className="control" /></Field>
                <div className="self-end text-[1.3rem] text-[#000000]">Subtotal: {formatIdr(subtotal)}<br />Total: {formatIdr(total)}</div>
                <button type="button" onClick={() => setForm((current) => ({ ...current, items: current.items.filter((_, rowIndex) => rowIndex !== index) }))} className="self-end rounded-lg border border-[#B91C1C] px-10 py-8 text-[1.2rem] font-semibold text-[#B91C1C]"><Trash2 size={13} className="mr-5 inline" />Hapus</button>
              </div>
            })}<p className="text-right text-[1.5rem] font-semibold text-[#000000]">Total PO: {formatIdr(poItemsTotal(form.items))}</p></div>}
          </section>
          {(() => {
            const linkedQuote = quotations.find((item) => item.id === form.quotationId)
            if (!linkedQuote?.items?.length) return null
            return (
              <div className="mt-16 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-14">
                <p className="mb-8 text-[1.35rem] font-semibold text-[#000000]">
                  Rincian Barang/Jasa dari {form.direction === 'OUT' ? 'Quotation In' : 'Quotation Out'} ({linkedQuote.number})
                </p>
                <ul className="space-y-4 text-[1.3rem] text-[#000000]">
                  {linkedQuote.items.map((item, idx) => (
                    <li key={item.id || idx}>
                      {idx + 1}. {item.description} — {item.quantity} {item.unit} × {formatIdr(item.unitPrice)}
                    </li>
                  ))}
                </ul>
              </div>
            )
          })()}
          <div className="mt-20 flex justify-end gap-10"><button type="button" onClick={() => { setEditing(null); setIsFormOpen(false) }} className="min-h-[4.2rem] rounded-xl border border-[#B91C1C] bg-[#B91C1C] px-16 py-10 text-[1.4rem] font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#991B1B]">Batal</button><button type="submit" className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-18 py-10 text-[1.4rem] font-semibold leading-[1.4] text-[#0000FF] transition-colors hover:bg-[#F8FAFC]">Simpan PO</button></div>
        </form>
      </div>}
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0"><span className="mb-6 block text-[1.4rem] font-medium leading-[1.4] text-[#000000]">{label}</span>{children}</label>
}

function Info({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-14"><p className="text-[1.3rem] leading-[1.4] text-[#000000]">{label}</p><p className="mt-4 break-words text-[1.4rem] font-medium leading-[1.45] text-[#000000]">{value}</p></div>
}
