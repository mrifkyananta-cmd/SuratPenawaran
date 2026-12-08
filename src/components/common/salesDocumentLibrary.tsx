import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Database, Download, Eye, Lock, Plus, Search, Trash2, Upload, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { billingRequest, fileUrl, formatIdDate, formatIdr, getAuthSession, todayInputValue } from '@/utils/billingApi'
import { closeNotification, showConfirm, showError, showLoading, showSuccess, showWarning } from '@/utils/notifications'
import { ACTION_BUTTON_CLASSES, getSemanticStatusClass } from '@/utils/semanticTokens'
import { type CalculationRules, type Party, type PriceItem } from '@/utils/documentApi'
import { exportDocument } from '@/utils/billingExport'

type LibraryItem = {
  key: string
  source: string
  id: string
  category: string
  categoryLabel: string
  direction: 'IN' | 'OUT' | null
  number: string
  title: string
  partyName: string
  date: string | null
  status: string
  tags: string[]
  notes: string
  confidential: boolean
  systemManaged?: boolean
  fileUrl: string | null
  fileName: string | null
  retainUntil: string | null
  openPath: string | null
}

const CATEGORIES = [
  { value: '', label: 'Semua kategori' },
  { value: 'QUOTATION', label: 'Quotation' },
  { value: 'PURCHASE_ORDER', label: 'Purchase Order' },
  { value: 'INVOICE', label: 'Invoice' },
  { value: 'FAKTUR_PAJAK', label: 'Faktur Pajak' },
  { value: 'SURAT_JALAN', label: 'Surat Jalan' },
  { value: 'SPK', label: 'SPK' },
  { value: 'LAINNYA', label: 'Dokumen Lainnya' },
  { value: 'DOKUMEN_LAIN_KUMPULAN', label: 'Dokumen Lain (Kumpulan dari Fitur Lain)' },
  { value: 'SURAT', label: 'Surat Resmi' },
]

const UPLOAD_CATEGORIES = CATEGORIES.filter(
  (item) => item.value && item.value !== 'SURAT' && item.value !== 'DOKUMEN_LAIN_KUMPULAN',
)

export default function SalesDocumentLibrary() {
  const navigate = useNavigate()
  const session = getAuthSession()
  const role = session?.user?.role || 'STAFF'
  const canManageConfidential = role === 'ADMIN' || role === 'FINANCE'
  const isAdmin = role === 'ADMIN'

  const [items, setItems] = useState<LibraryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [direction, setDirection] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  const [isUploadOpen, setIsUploadOpen] = useState(false)
  const [uploadForm, setUploadForm] = useState({
    category: 'FAKTUR_PAJAK',
    direction: '',
    title: '',
    number: '',
    partyName: '',
    documentDate: todayInputValue(),
    tags: '',
    notes: '',
    confidential: false,
    file: null as File | null,
  })

  const [isMasterOpen, setIsMasterOpen] = useState(false)
  const [parties, setParties] = useState<Party[]>([])
  const [priceItems, setPriceItems] = useState<PriceItem[]>([])
  const [partyForm, setPartyForm] = useState({ type: 'CUSTOMER' as 'CUSTOMER' | 'SUPPLIER', name: '', city: '', phone: '', email: '' })
  const [priceForm, setPriceForm] = useState({ description: '', unit: 'pcs', unitPrice: '', taxRate: '11' })
  const [calcRules, setCalcRules] = useState<CalculationRules>({ defaultTaxRate: 11, defaultValidityDays: 30, retentionYears: { FAKTUR_PAJAK: 10, DEFAULT: 5 } })

  const loadLibrary = useCallback(async () => {
    const params = new URLSearchParams()
    if (search.trim()) params.set('q', search.trim())
    if (category) params.set('category', category)
    if (direction) params.set('direction', direction)
    if (statusFilter) params.set('status', statusFilter)
    if (dateFrom) params.set('from', dateFrom)
    if (dateTo) params.set('to', dateTo)
    const data = await billingRequest<{ total: number; items: LibraryItem[] }>(`/library?${params.toString()}`)
    setItems(data.items || [])
  }, [search, category, direction, statusFilter, dateFrom, dateTo])

  useEffect(() => {
    let active = true
    setLoading(true)
    loadLibrary()
      .catch(() => {
        if (active) setItems([])
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [loadLibrary])

  const openMasterModal = async () => {
    setIsMasterOpen(true)
    try {
      const [partyRows, priceRows, rules] = await Promise.all([
        billingRequest<Party[]>('/parties'),
        billingRequest<PriceItem[]>('/price-items'),
        billingRequest<CalculationRules>('/calculation-rules').catch(() => null),
      ])
      setParties(partyRows)
      setPriceItems(priceRows)
      if (rules) {
        setCalcRules(rules)
        setPriceForm((prev) => ({ ...prev, taxRate: String(rules.defaultTaxRate) }))
      }
    } catch {
      // Keep modal open with current list
    }
  }

  const handleSaveRules = async (event: FormEvent) => {
    event.preventDefault()
    try {
      const saved = await billingRequest<CalculationRules>('/calculation-rules', {
        method: 'PUT',
        body: JSON.stringify(calcRules),
      })
      setCalcRules(saved)
      setPriceForm((prev) => ({ ...prev, taxRate: String(saved.defaultTaxRate) }))
      await showSuccess('Aturan perhitungan & masa simpan diperbarui')
    } catch (error) {
      await showError('Gagal memperbarui aturan', error instanceof Error ? error.message : 'Periksa input.')
    }
  }

  const handleDownloadGenerated = async (item: LibraryItem) => {
    showLoading('Menyiapkan unduhan PDF...')
    try {
      if (item.source === 'quotation') {
        const quote = await billingRequest<{
          recipient: string; address: string; city: string; date: string; number: string; validityDays: string
          senderCompany: string; introduction: string; signer: string; position: string; email: string; phone: string
          taxEnabled: boolean; taxMode: string; taxRate: number; taxManualAmount: number
          signatureImage?: string | null; stampImage?: string | null; notes?: string | null
          items: Array<{ id: string; description: string; quantity: number; unit: string; unitPrice: number; discount?: number }>
        }>(`/quotations/${item.id}`)
        const { createQuotationPdf } = await import('@/pages/surat/suratPenawaran/exportPdf')
        const { downloadBlob, quotationFileName, parseQuotationNotes } = await import('@/pages/surat/suratPenawaran/quotationShared')
        const quoteData = {
          ...parseQuotationNotes(quote.notes),
          recipient: quote.recipient || '',
          address: quote.address || '',
          city: quote.city || '',
          date: quote.date || '',
          number: quote.number || '',
          validityDays: String(quote.validityDays || '30'),
          senderCompany: quote.senderCompany || 'PT Luma',
          introduction: quote.introduction || '',
          signer: quote.signer || '',
          position: quote.position || '',
          email: quote.email || '',
          phone: quote.phone || '',
          taxEnabled: quote.taxEnabled !== false,
          taxMode: (['percentage', 'percent'].includes(quote.taxMode) ? 'percent' : 'manual') as 'percent' | 'manual',
          taxRate: quote.taxRate ?? 11,
          taxManualAmount: quote.taxManualAmount ?? 0,
          signatureImage: quote.signatureImage || undefined,
          stampImage: quote.stampImage || undefined,
          items: (quote.items || []).map((it) => ({
            id: it.id,
            description: it.description || '',
            quantity: Number(it.quantity || 1),
            unit: it.unit || 'pcs',
            unitPrice: Math.max(0, Number(it.quantity || 1) * Number(it.unitPrice || 0) - Number(it.discount || 0)) / Number(it.quantity || 1),
          })),
        }
        const blob = await createQuotationPdf(quoteData)
        downloadBlob(blob, quotationFileName(quoteData, 'pdf'))
      } else if (item.source === 'purchase-order') {
        const po = await billingRequest<{
          poNumber: string; direction?: string; recipient: string; date: string; receivedAt: string
          amount: string | null; status: string; notes: string | null; quotation?: { number: string } | null
        }>(`/purchase-orders/${item.id}`)
        await exportDocument({
          title: 'PURCHASE ORDER',
          number: po.poNumber,
          directionLabel: po.direction === 'OUT' ? 'PO Out' : 'PO In',
          partyLabel: po.direction === 'OUT' ? 'Pemasok' : 'Customer',
          party: po.recipient,
          date: po.date,
          meta: [
            [po.direction === 'OUT' ? 'Tanggal diterbitkan' : 'Tanggal diterima', formatIdDate(po.receivedAt)],
            [po.direction === 'OUT' ? 'Quotation In Asal' : 'Quotation Out Asal', po.quotation?.number || 'Tidak terhubung'],
            ['Status', po.status === 'CANCELLED' ? 'Dibatalkan' : po.direction === 'OUT' ? 'Diterbitkan' : 'Diterima'],
          ],
          totals: [['Nilai PO', po.amount ? formatIdr(po.amount) : 'Belum dicatat']],
          notes: po.notes,
        }, 'pdf')
      } else if (item.source === 'invoice') {
        const inv = await billingRequest<{
          number: string; direction?: string; customerName: string; issueDate: string | null; dueDate: string
          status: string; subtotal: string; taxAmount: string; total: string; notes: string | null
          purchaseOrder?: { poNumber: string } | null; quotation?: { number: string } | null
          items: Array<{ description: string; quantity: string | number; unit: string; unitPrice: string | number; discount?: string | number; taxRate?: string | number; total?: string | number }>
        }>(`/invoices/${item.id}`)
        await exportDocument({
          title: 'INVOICE',
          number: inv.number,
          directionLabel: inv.direction === 'IN' ? 'Invoice In' : 'Invoice Out',
          partyLabel: inv.direction === 'IN' ? 'Pemasok' : 'Pelanggan',
          party: inv.customerName,
          date: inv.issueDate,
          meta: [['Jatuh tempo', formatIdDate(inv.dueDate)], ['PO / Quotation', inv.purchaseOrder?.poNumber || inv.quotation?.number || '—'], ['Status', inv.status]],
          items: inv.items,
          totals: [['Subtotal', formatIdr(inv.subtotal)], ['Pajak', formatIdr(inv.taxAmount)], ['Total', formatIdr(inv.total)]],
          notes: inv.notes,
        }, 'pdf')
      }
      closeNotification()
    } catch (error) {
      closeNotification()
      await showError('Gagal mengunduh dokumen', error instanceof Error ? error.message : 'Silakan coba kembali.')
    }
  }

  const handleUpload = async (event: FormEvent) => {
    event.preventDefault()
    if (!uploadForm.file) {
      await showWarning('File belum dipilih', 'Pilih file dokumen yang akan diunggah ke library.')
      return
    }
    const data = new FormData()
    data.append('file', uploadForm.file)
    data.append('category', uploadForm.category)
    if (uploadForm.direction) data.append('direction', uploadForm.direction)
    if (uploadForm.title.trim()) data.append('title', uploadForm.title.trim())
    if (uploadForm.number.trim()) data.append('number', uploadForm.number.trim())
    if (uploadForm.partyName.trim()) data.append('partyName', uploadForm.partyName.trim())
    if (uploadForm.documentDate) data.append('documentDate', uploadForm.documentDate)
    if (uploadForm.tags.trim()) data.append('tags', uploadForm.tags.trim())
    if (uploadForm.notes.trim()) data.append('notes', uploadForm.notes.trim())
    if (uploadForm.confidential) data.append('confidential', 'true')

    showLoading('Mengunggah dokumen ke library...')
    try {
      await billingRequest('/library', { method: 'POST', body: data })
      closeNotification()
      setIsUploadOpen(false)
      setUploadForm({
        category: 'FAKTUR_PAJAK',
        direction: '',
        title: '',
        number: '',
        partyName: '',
        documentDate: todayInputValue(),
        tags: '',
        notes: '',
        confidential: false,
        file: null,
      })
      await loadLibrary()
      await showSuccess('Dokumen berhasil disimpan di Library')
    } catch (error) {
      closeNotification()
      await showError('Gagal mengunggah dokumen', error instanceof Error ? error.message : 'Periksa file dan coba kembali.')
    }
  }

  const handleDeleteUpload = async (item: LibraryItem) => {
    if (!(await showConfirm('Hapus dokumen dari library?', `${item.title} akan dihapus dari penyimpanan.`, 'Ya, hapus'))) return
    showLoading('Menghapus dokumen...')
    try {
      await billingRequest(`/library/${item.id}`, { method: 'DELETE' })
      closeNotification()
      await loadLibrary()
      await showSuccess('Dokumen berhasil dihapus')
    } catch (error) {
      closeNotification()
      await showError('Dokumen belum dihapus', error instanceof Error ? error.message : 'Periksa aturan masa simpan dokumen.')
    }
  }

  const handleSaveParty = async (event: FormEvent) => {
    event.preventDefault()
    if (!partyForm.name.trim()) return
    try {
      const created = await billingRequest<Party>('/parties', { method: 'POST', body: JSON.stringify(partyForm) })
      setParties((current) => [created, ...current])
      setPartyForm({ type: partyForm.type, name: '', city: '', phone: '', email: '' })
      await showSuccess('Data pelanggan/pemasok disimpan')
    } catch (error) {
      await showError('Gagal menyimpan data induk', error instanceof Error ? error.message : 'Periksa input.')
    }
  }

  const handleSavePrice = async (event: FormEvent) => {
    event.preventDefault()
    if (!priceForm.description.trim() || !priceForm.unitPrice) return
    try {
      const created = await billingRequest<PriceItem>('/price-items', { method: 'POST', body: JSON.stringify(priceForm) })
      setPriceItems((current) => [created, ...current])
      setPriceForm({ description: '', unit: 'pcs', unitPrice: '', taxRate: '11' })
      await showSuccess('Item daftar harga disimpan')
    } catch (error) {
      await showError('Gagal menyimpan daftar harga', error instanceof Error ? error.message : 'Periksa hak akses atau input.')
    }
  }

  return (
    <section aria-label="Library Dokumen Penjualan" className="min-w-0 rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-24">
      <div className="mb-16 flex flex-wrap items-start justify-between gap-12">
        <div>
          <h2 className="text-[1.8rem] font-semibold leading-[1.35] text-[#000000]">Library Dokumen Penjualan Terpusat</h2>
          <p className="mt-4 text-[1.35rem] leading-[1.45] text-[#000000]">
            Seluruh Quotation, PO, Invoice, Faktur Pajak, SPK, dan dokumen pendukung dalam satu pustaka terpusat.
          </p>
        </div>
        <div className="flex flex-wrap gap-10">
          <button
            type="button"
            onClick={() => void openMasterModal()}
            className="inline-flex min-h-[4rem] items-center gap-8 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-16 py-8 text-[1.35rem] font-semibold leading-[1.4] text-[#0000FF] transition-colors hover:bg-[#F8FAFC]"
          >
            <Database size={16} className="text-[#0000FF]" />
            <span>Data Induk</span>
          </button>
          <button
            type="button"
            onClick={() => setIsUploadOpen(true)}
            className="inline-flex min-h-[4rem] items-center gap-8 rounded-xl border border-[#0000FF] bg-[#0000FF] px-16 py-8 text-[1.35rem] font-semibold leading-[1.4] text-white transition-colors hover:bg-[#0000D0]"
          >
            <Upload size={16} className="text-white" />
            <span>Unggah Dokumen Lainnya</span>
          </button>
        </div>
      </div>

      <div className="mb-16 flex flex-wrap items-center gap-12">
        <label className="relative w-full max-w-[36rem]">
          <Search aria-hidden="true" className="absolute left-14 top-1/2 -translate-y-1/2 text-[#64748B]" size={16} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari nomor, pihak terkait, judul, atau kata kunci"
            className="min-h-[4.2rem] w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] py-10 pl-40 pr-14 text-[1.35rem] leading-[1.4] text-[#475569] placeholder:text-[#64748B] focus:border-[#0000FF] focus:outline-none"
          />
        </label>
        <select
          aria-label="Filter kategori library"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
          className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 text-[1.35rem] leading-[1.4] text-[#000000] focus:border-[#0000FF] focus:outline-none"
        >
          {CATEGORIES.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
        <select
          aria-label="Filter arah library"
          value={direction}
          onChange={(event) => setDirection(event.target.value)}
          className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 text-[1.35rem] leading-[1.4] text-[#000000] focus:border-[#0000FF] focus:outline-none"
        >
          <option value="">In &amp; Out</option>
          <option value="OUT">Out (Keluar)</option>
          <option value="IN">In (Masuk)</option>
        </select>
        <select
          aria-label="Filter status library"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
          className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 text-[1.35rem] leading-[1.4] text-[#000000] focus:border-[#0000FF] focus:outline-none"
        >
          <option value="">Semua status</option>
          <option value="Aktif">Aktif</option>
          <option value="Draft">Draft</option>
          <option value="Approved">Approved</option>
          <option value="Diterima">Diterima</option>
          <option value="Diterbitkan">Diterbitkan</option>
          <option value="Lampiran">Lampiran</option>
          <option value="Dibatalkan">Dibatalkan</option>
        </select>
        <input
          type="date"
          aria-label="Library dari tanggal"
          value={dateFrom}
          onChange={(event) => setDateFrom(event.target.value)}
          className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-12 py-10 text-[1.35rem] leading-[1.4] text-[#000000] focus:border-[#0000FF] focus:outline-none"
        />
        <input
          type="date"
          aria-label="Library sampai tanggal"
          value={dateTo}
          onChange={(event) => setDateTo(event.target.value)}
          className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-12 py-10 text-[1.35rem] leading-[1.4] text-[#000000] focus:border-[#0000FF] focus:outline-none"
        />
        <span className="ml-auto text-[1.35rem] font-medium text-[#000000]">{items.length} dokumen</span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-[#E2E8F0]">
        <table className="w-full min-w-[92rem] text-left text-[1.35rem]">
          <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#000000]">
            <tr>
              <th className="px-14 py-12 font-semibold leading-[1.4]">Dokumen</th>
              <th className="px-14 py-12 font-semibold leading-[1.4]">Kategori</th>
              <th className="px-14 py-12 font-semibold leading-[1.4]">Pihak Terkait</th>
              <th className="px-14 py-12 font-semibold leading-[1.4]">Tanggal</th>
              <th className="px-14 py-12 font-semibold leading-[1.4]">Status</th>
              <th className="px-14 py-12 font-semibold leading-[1.4]">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="p-20 text-center text-[#000000]">Memuat library dokumen…</td></tr>
            ) : items.length === 0 ? (
              <tr><td colSpan={6} className="p-20 text-center text-[#000000]">Tidak ada dokumen yang sesuai filter.</td></tr>
            ) : (
              items.slice(0, 25).map((item) => (
                <tr key={item.key} className="border-t border-[#E2E8F0] transition-colors hover:bg-[#F8FAFC]">
                  <td className="px-14 py-12 text-[#000000]">
                    <div className="font-semibold text-[#000000]">
                      {item.number ? `${item.number} · ` : ''}{item.title}
                      {item.confidential && <Lock size={13} className="ml-6 inline text-[#0000FF]" aria-label="Dokumen rahasia" />}
                    </div>
                    {item.tags.length > 0 && <div className="mt-2 text-[1.2rem] text-[#0000FF]">#{item.tags.join(' #')}</div>}
                  </td>
                  <td className="px-14 py-12 text-[#000000]">
                    {item.categoryLabel}{item.direction ? ` (${item.direction === 'IN' ? 'In' : 'Out'})` : ''}
                  </td>
                  <td className="px-14 py-12 text-[#000000]">{item.partyName || '—'}</td>
                  <td className="px-14 py-12 whitespace-nowrap text-[#000000]">{formatIdDate(item.date)}</td>
                  <td className="px-14 py-12">
                    <span className={clsx('inline-flex items-center whitespace-nowrap rounded-full px-10 py-4 text-[1.2rem] font-semibold leading-[1.35]', getSemanticStatusClass(item.status))}>
                      {item.status}
                    </span>
                  </td>
                  <td className="px-14 py-12">
                    <div className="flex flex-wrap items-center gap-8">
                      {item.openPath && (
                        <button type="button" onClick={() => navigate(item.openPath!)} className={ACTION_BUTTON_CLASSES.preview}>
                          <Eye size={14} /><span>Buka</span>
                        </button>
                      )}
                      {item.fileUrl ? (
                        <a href={fileUrl(item.fileUrl)} target="_blank" rel="noreferrer" className={ACTION_BUTTON_CLASSES.download}>
                          <Download size={14} /><span>Unduh</span>
                        </a>
                      ) : item.direction === 'OUT' && ['quotation', 'purchase-order', 'invoice'].includes(item.source) ? (
                        <button type="button" onClick={() => void handleDownloadGenerated(item)} className={ACTION_BUTTON_CLASSES.download}>
                          <Download size={14} /><span>Unduh</span>
                        </button>
                      ) : null}
                      {item.source === 'upload' && !item.systemManaged && isAdmin && (
                        <button type="button" onClick={() => void handleDeleteUpload(item)} className={ACTION_BUTTON_CLASSES.delete}>
                          <Trash2 size={13} /><span>Hapus</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {isUploadOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-16" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsUploadOpen(false) }}>
          <form onSubmit={handleUpload} className="max-h-[90vh] w-full max-w-[74rem] overflow-auto rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-24 shadow-xl">
            <div className="mb-16 flex items-start justify-between gap-12">
              <div>
                <h3 className="text-[2.2rem] font-semibold leading-[1.3] text-[#000000]">Unggah Dokumen ke Library</h3>
                <p className="mt-4 text-[1.35rem] leading-[1.4] text-[#000000]">Simpan Faktur Pajak, SPK, kontrak, atau dokumen lainnya ke library terpusat.</p>
              </div>
              <button type="button" onClick={() => setIsUploadOpen(false)} aria-label="Tutup unggah library" className="rounded-xl p-8 text-[#000000] hover:bg-[#F1F5F9]"><X size={18} /></button>
            </div>
            <div className="grid gap-14 sm:grid-cols-2">
              <label className="block"><span className="mb-6 block text-[1.35rem] font-medium text-[#000000]">Kategori Dokumen</span>
                <select value={uploadForm.category} onChange={(event) => setUploadForm({ ...uploadForm, category: event.target.value })} className="control">
                  {UPLOAD_CATEGORIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
              <label className="block"><span className="mb-6 block text-[1.35rem] font-medium text-[#000000]">Arah Dokumen (opsional)</span>
                <select value={uploadForm.direction} onChange={(event) => setUploadForm({ ...uploadForm, direction: event.target.value })} className="control">
                  <option value="">Tidak ditentukan</option><option value="IN">In (Dokumen Masuk)</option><option value="OUT">Out (Dokumen Keluar)</option>
                </select>
              </label>
              <label className="block"><span className="mb-6 block text-[1.35rem] font-medium text-[#000000]">Judul Dokumen</span>
                <input required maxLength={250} value={uploadForm.title} onChange={(event) => setUploadForm({ ...uploadForm, title: event.target.value })} className="control" />
              </label>
              <label className="block"><span className="mb-6 block text-[1.35rem] font-medium text-[#000000]">Nomor Dokumen</span>
                <input maxLength={100} value={uploadForm.number} onChange={(event) => setUploadForm({ ...uploadForm, number: event.target.value })} className="control" />
              </label>
              <label className="block"><span className="mb-6 block text-[1.35rem] font-medium text-[#000000]">Pelanggan / Pemasok</span>
                <input maxLength={250} value={uploadForm.partyName} onChange={(event) => setUploadForm({ ...uploadForm, partyName: event.target.value })} className="control" />
              </label>
              <label className="block"><span className="mb-6 block text-[1.35rem] font-medium text-[#000000]">Tanggal Dokumen</span>
                <input type="date" value={uploadForm.documentDate} onChange={(event) => setUploadForm({ ...uploadForm, documentDate: event.target.value })} className="control" />
              </label>
              <label className="block"><span className="mb-6 block text-[1.35rem] font-medium text-[#000000]">Tag (pisahkan koma)</span>
                <input placeholder="pajak, spk, 2026" value={uploadForm.tags} onChange={(event) => setUploadForm({ ...uploadForm, tags: event.target.value })} className="control" />
              </label>
              <label className="block"><span className="mb-6 block text-[1.35rem] font-medium text-[#000000]">File (PDF/DOCX/XLSX/PNG/JPG)</span>
                <input required type="file" accept=".pdf,.docx,.xlsx,.png,.jpg,.jpeg,.webp" onChange={(event) => setUploadForm({ ...uploadForm, file: event.target.files?.[0] || null })} className="control py-8 text-[1.3rem]" />
              </label>
            </div>
            {canManageConfidential && (
              <label className="mt-12 inline-flex items-center gap-8 text-[1.35rem] font-medium text-[#000000]">
                <input type="checkbox" checked={uploadForm.confidential} onChange={(event) => setUploadForm({ ...uploadForm, confidential: event.target.checked })} />
                <span>Batasi akses dokumen ini (hanya Admin &amp; Finance)</span>
              </label>
            )}
            <div className="mt-20 flex justify-end gap-10">
              <button type="button" onClick={() => setIsUploadOpen(false)} className="min-h-[4rem] rounded-xl border border-[#B91C1C] bg-[#B91C1C] px-16 py-8 text-[1.35rem] font-semibold text-white">Batal</button>
              <button type="submit" className="min-h-[4rem] rounded-xl border border-[#0000FF] bg-[#0000FF] px-18 py-8 text-[1.35rem] font-semibold text-white">Simpan ke Library</button>
            </div>
          </form>
        </div>
      )}

      {isMasterOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-16" onMouseDown={(event) => { if (event.target === event.currentTarget) setIsMasterOpen(false) }}>
          <div className="max-h-[90vh] w-full max-w-[92rem] overflow-auto rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-24 shadow-xl">
            <div className="mb-16 flex items-start justify-between gap-12">
              <div>
                <h3 className="text-[2.2rem] font-semibold leading-[1.3] text-[#000000]">Data Induk Terpusat</h3>
                <p className="mt-4 text-[1.35rem] leading-[1.4] text-[#000000]">Pelanggan, pemasok, dan daftar harga standar untuk pengisian otomatis dokumen.</p>
              </div>
              <button type="button" onClick={() => setIsMasterOpen(false)} aria-label="Tutup data induk" className="rounded-xl p-8 text-[#000000] hover:bg-[#F1F5F9]"><X size={18} /></button>
            </div>
            <div className="grid gap-20 lg:grid-cols-2">
              <div className="rounded-xl border border-[#E2E8F0] p-16">
                <h4 className="mb-12 text-[1.6rem] font-semibold text-[#000000]">Pelanggan &amp; Pemasok ({parties.length})</h4>
                <form onSubmit={handleSaveParty} className="mb-12 grid gap-10 sm:grid-cols-2">
                  <select aria-label="Jenis pihak" value={partyForm.type} onChange={(event) => setPartyForm({ ...partyForm, type: event.target.value as 'CUSTOMER' | 'SUPPLIER' })} className="control">
                    <option value="CUSTOMER">Pelanggan (Customer)</option><option value="SUPPLIER">Pemasok (Supplier)</option>
                  </select>
                  <input required placeholder="Nama perusahaan / pihak" value={partyForm.name} onChange={(event) => setPartyForm({ ...partyForm, name: event.target.value })} className="control" />
                  <input placeholder="Kota" value={partyForm.city} onChange={(event) => setPartyForm({ ...partyForm, city: event.target.value })} className="control" />
                  <button type="submit" className="inline-flex min-h-[4rem] items-center justify-center gap-6 rounded-xl border border-[#0000FF] bg-[#0000FF] px-14 py-8 text-[1.35rem] font-semibold text-white"><Plus size={15} className="text-white" />Tambah Pihak</button>
                </form>
                <ul className="max-h-[22rem] divide-y divide-[#E2E8F0] overflow-auto text-[1.3rem] text-[#000000]">
                  {parties.map((party) => <li key={party.id} className="py-8"><strong>{party.name}</strong> · {party.type === 'SUPPLIER' ? 'Pemasok' : 'Pelanggan'}{party.city ? ` (${party.city})` : ''}</li>)}
                </ul>
              </div>
              <div className="rounded-xl border border-[#E2E8F0] p-16">
                <h4 className="mb-12 text-[1.6rem] font-semibold text-[#000000]">Daftar Harga Standar ({priceItems.length})</h4>
                {canManageConfidential && (
                  <form onSubmit={handleSavePrice} className="mb-12 grid gap-10 sm:grid-cols-2">
                    <input required placeholder="Nama barang / jasa" value={priceForm.description} onChange={(event) => setPriceForm({ ...priceForm, description: event.target.value })} className="control sm:col-span-2" />
                    <input required type="number" min="0" step="0.01" placeholder="Harga satuan" value={priceForm.unitPrice} onChange={(event) => setPriceForm({ ...priceForm, unitPrice: event.target.value })} className="control" />
                    <button type="submit" className="inline-flex min-h-[4rem] items-center justify-center gap-6 rounded-xl border border-[#0000FF] bg-[#0000FF] px-14 py-8 text-[1.35rem] font-semibold text-white"><Plus size={15} className="text-white" />Tambah Harga</button>
                  </form>
                )}
                <ul className="max-h-[22rem] divide-y divide-[#E2E8F0] overflow-auto text-[1.3rem] text-[#000000]">
                  {priceItems.map((price) => <li key={price.id} className="py-8"><strong>{price.description}</strong> · {formatIdr(price.unitPrice)} / {price.unit} (PPN {price.taxRate}%)</li>)}
                </ul>
              </div>
              {canManageConfidential && (
                <form onSubmit={handleSaveRules} className="rounded-xl border border-[#E2E8F0] p-16 lg:col-span-2">
                  <h4 className="mb-10 text-[1.6rem] font-semibold text-[#000000]">Aturan Perhitungan &amp; Retensi</h4>
                  <div className="grid gap-10 sm:grid-cols-3">
                    <label className="block">
                      <span className="mb-4 block text-[1.3rem] font-medium text-[#000000]">Tarif PPN Default (%)</span>
                      <input type="number" min="0" max="100" step="0.01" value={calcRules.defaultTaxRate} onChange={(event) => setCalcRules({ ...calcRules, defaultTaxRate: Number(event.target.value) })} className="control" />
                    </label>
                    <label className="block">
                      <span className="mb-4 block text-[1.3rem] font-medium text-[#000000]">Retensi Faktur Pajak (Tahun)</span>
                      <input type="number" min="1" max="50" value={calcRules.retentionYears.FAKTUR_PAJAK} onChange={(event) => setCalcRules({ ...calcRules, retentionYears: { ...calcRules.retentionYears, FAKTUR_PAJAK: Number(event.target.value) } })} className="control" />
                    </label>
                    <div className="flex items-end">
                      <button type="submit" className="inline-flex min-h-[4rem] w-full items-center justify-center rounded-xl border border-[#0000FF] bg-[#0000FF] px-14 py-8 text-[1.35rem] font-semibold text-white">Simpan Aturan</button>
                    </div>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
