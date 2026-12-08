import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { CheckCircle2, Download, Eye, Paperclip, Search, Trash2, X } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import clsx from 'clsx'
import { billingRequest, fileUrl, formatIdDate, formatIdr, todayInputValue } from '@/utils/billingApi'
import { closeNotification, showConfirm, showError, showLoading, showPasswordInput, showSuccess, showTextInput, showWarning } from '@/utils/notifications'
import { ACTION_BUTTON_CLASSES, getSemanticStatusClass } from '@/utils/semanticTokens'

export type InvoiceOption = { id: string; number: string; customerName: string; direction?: 'IN' | 'OUT'; status: string; total: string; paidAmount: string; balance: string }
export type PaymentAttachment = { id: string; name: string; url: string; mimeType: string; size: number; uploadedAt: string }
export type PaymentHistoryEntry = { id: string; fromStatus: string | null; toStatus: string; note: string | null; createdAt: string }
export type PaymentRecord = {
  id: string
  invoiceId: string
  amount: string
  paymentDate: string
  method: string
  reference: string | null
  notes: string | null
  status: 'PENDING' | 'VERIFIED' | 'CANCELLED' | 'REVIEW_REQUIRED'
  verifiedAt: string | null
  cancelledAt: string | null
  cancellationReason: string | null
  invoice: { id: string; number: string; customerName: string; total: string; status: string }
  attachments: PaymentAttachment[]
  history?: PaymentHistoryEntry[]
}
type PaymentForm = { invoiceId: string; amount: string; paymentDate: string; method: string; reference: string; notes: string; file: File | null }

const emptyForm = (): PaymentForm => ({ invoiceId: '', amount: '', paymentDate: todayInputValue(), method: 'Transfer Bank', reference: '', notes: '', file: null })
export const paymentStatusText: Record<string, string> = { PENDING: 'Menunggu Verifikasi', VERIFIED: 'Terverifikasi', CANCELLED: 'Dibatalkan', REVIEW_REQUIRED: 'Perlu Ditinjau' }
export const paymentStatusColor: Record<string, string> = {
  PENDING: getSemanticStatusClass('Pending'),
  VERIFIED: getSemanticStatusClass('Verified'),
  CANCELLED: getSemanticStatusClass('Cancelled'),
  REVIEW_REQUIRED: getSemanticStatusClass('Pending'),
}

export function isImageAttachment(file: { name: string; mimeType?: string }) {
  if (file.mimeType && file.mimeType.startsWith('image/')) return true
  const ext = (file.name.split('.').pop() || '').toLowerCase()
  return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg'].includes(ext)
}

export async function downloadAttachment(file: { url: string; name: string }) {
  try {
    const url = fileUrl(file.url)
    const res = await fetch(url)
    if (!res.ok) throw new Error('Gagal mengunduh file')
    const blob = await res.blob()
    const blobUrl = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = blobUrl
    a.download = file.name
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.URL.revokeObjectURL(blobUrl)
  } catch {
    window.open(fileUrl(file.url), '_blank')
  }
}

export type PaymentTabSectionProps = {
  externalInvoiceId?: string | null
  onExternalInvoiceHandled?: () => void
  externalPaymentId?: string | null
  onExternalPaymentHandled?: () => void
  openCreateSignal?: number
  invoicesRefreshSignal?: number
  onPaymentsChanged?: () => void
  onOpenInvoiceDetail?: (invoiceId: string) => void
}

export function PaymentTabSection({
  externalInvoiceId,
  onExternalInvoiceHandled,
  externalPaymentId,
  onExternalPaymentHandled,
  openCreateSignal = 0,
  invoicesRefreshSignal = 0,
  onPaymentsChanged,
  onOpenInvoiceDetail,
}: PaymentTabSectionProps) {
  const location = useLocation()
  const [rows, setRows] = useState<PaymentRecord[]>([])
  const [invoices, setInvoices] = useState<InvoiceOption[]>([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [verificationConfigured, setVerificationConfigured] = useState(false)
  const [isFormOpen, setIsFormOpen] = useState(false)
  const [selected, setSelected] = useState<PaymentRecord | null>(null)
  const [form, setForm] = useState<PaymentForm>(emptyForm)

  const loadRows = useCallback(async () => {
    const query = new URLSearchParams()
    if (search.trim()) query.set('search', search.trim())
    if (statusFilter) query.set('status', statusFilter)
    if (dateFrom) query.set('from', dateFrom)
    if (dateTo) query.set('to', dateTo)
    const [payments, invoicesList] = await Promise.all([
      billingRequest<PaymentRecord[]>(`/payments?${query.toString()}`),
      billingRequest<InvoiceOption[]>('/invoices'),
    ])
    setRows(payments)
    setInvoices(invoicesList)
  }, [search, statusFilter, dateFrom, dateTo])

  useEffect(() => {
    let active = true
    Promise.all([
      billingRequest<PaymentRecord[]>('/payments'),
      billingRequest<InvoiceOption[]>('/invoices'),
      billingRequest<{ paymentVerificationConfigured: boolean }>('/health'),
    ]).then(([payments, invoicesList, health]) => {
      if (!active) return
      setRows(payments)
      setInvoices(invoicesList)
      setVerificationConfigured(health.paymentVerificationConfigured)
      const requestedInvoice = externalInvoiceId || (location.state as { invoiceId?: string } | null)?.invoiceId
      if (requestedInvoice) {
        const invoice = invoicesList.find((item) => item.id === requestedInvoice)
        if (invoice) {
          setForm({ ...emptyForm(), invoiceId: invoice.id, amount: invoice.balance })
          setIsFormOpen(true)
        }
        onExternalInvoiceHandled?.()
      }
    }).catch((error) => {
      if (active) void showError('Pembayaran belum dapat dimuat', error instanceof Error ? error.message : 'Periksa koneksi backend.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [location.state])

  useEffect(() => {
    if (loading) return
    void loadRows().catch((error) => showError('Pencarian pembayaran gagal', error instanceof Error ? error.message : 'Silakan coba kembali.'))
  }, [loadRows, loading, invoicesRefreshSignal])

  useEffect(() => {
    if (!externalInvoiceId || loading) return
    const invoice = invoices.find((item) => item.id === externalInvoiceId)
    setSelected(null)
    setForm({
      ...emptyForm(),
      invoiceId: externalInvoiceId,
      amount: invoice ? invoice.balance : '',
    })
    setIsFormOpen(true)
    onExternalInvoiceHandled?.()
  }, [externalInvoiceId, invoices, loading, onExternalInvoiceHandled])

  useEffect(() => {
    if (!externalPaymentId || loading) return
    void refreshDetail(externalPaymentId)
      .then(() => {
        onExternalPaymentHandled?.()
      })
      .catch((error) => {
        onExternalPaymentHandled?.()
        void showError('Detail belum dimuat', error instanceof Error ? error.message : 'Periksa backend.')
      })
  }, [externalPaymentId, loading, onExternalPaymentHandled])

  useEffect(() => {
    if (openCreateSignal > 0) {
      startCreate()
    }
  }, [openCreateSignal])

  const startCreate = (prefillInvoiceId?: string) => {
    const invoiceId = prefillInvoiceId || (location.state as { invoiceId?: string } | null)?.invoiceId || ''
    const invoice = invoices.find((item) => item.id === invoiceId)
    setSelected(null)
    setForm({ ...emptyForm(), invoiceId, amount: invoice ? invoice.balance : '' })
    setIsFormOpen(true)
  }

  const selectedInvoice = invoices.find((invoice) => invoice.id === form.invoiceId)

  const savePayment = async (event: FormEvent) => {
    event.preventDefault()
    if (!form.invoiceId || !form.amount || Number(form.amount) <= 0 || !form.paymentDate || !form.method) {
      await showWarning('Data belum lengkap', 'Pilih invoice dan isi nominal, tanggal, serta metode pembayaran yang valid.')
      return
    }
    if (selectedInvoice && Number(form.amount) > Number(selectedInvoice.balance)) {
      await showWarning(
        'Nominal melebihi sisa tagihan',
        `Nominal pembayaran (${formatIdr(form.amount)}) melebihi sisa tagihan invoice (${formatIdr(selectedInvoice.balance)}). Gunakan tombol "Catat sebagai Perlu Ditinjau" dengan persetujuan khusus administrator, atau sesuaikan nominal pembayaran.`,
      )
      return
    }
    showLoading('Mencatat pembayaran...')
    let payment: PaymentRecord
    try {
      payment = await billingRequest<PaymentRecord>('/payments', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: form.invoiceId,
          amount: form.amount,
          paymentDate: form.paymentDate,
          method: form.method,
          reference: form.reference || null,
          notes: form.notes || null,
        }),
      })
    } catch (error) {
      closeNotification()
      await showError('Pembayaran belum tercatat', error instanceof Error ? error.message : 'Periksa koneksi backend.')
      return
    }
    if (form.file) {
      try {
        const data = new FormData()
        data.append('file', form.file)
        await billingRequest(`/payments/${payment.id}/attachments`, { method: 'POST', body: data })
      } catch (error) {
        closeNotification()
        setIsFormOpen(false)
        await loadRows()
        onPaymentsChanged?.()
        await showWarning('Pembayaran tercatat, bukti belum terunggah', error instanceof Error ? error.message : 'Pembayaran Pending sudah tersimpan. Unggah bukti dari detail pembayaran.')
        return
      }
    }
    closeNotification()
    setIsFormOpen(false)
    setForm(emptyForm())
    await loadRows()
    onPaymentsChanged?.()
    await showSuccess('Pembayaran Pending berhasil dicatat', 'Saldo invoice belum berubah sampai pembayaran diverifikasi.')
  }

  const saveOverpaymentCase = async () => {
    if (!selectedInvoice || Number(form.amount) <= Number(selectedInvoice.balance)) return
    if (!verificationConfigured) {
      await showWarning('Pencatatan perlu verifikasi', 'Administrator perlu mengatur kode verifikasi di backend sebelum kasus kelebihan pembayaran dapat dicatat.')
      return
    }
    const reason = await showTextInput('Catat kasus pembayaran berlebih', 'Alasan untuk peninjauan')
    if (!reason) return
    if (!(await showConfirm('Simpan sebagai kasus peninjauan?', 'Nominal tidak akan mengurangi saldo invoice sampai dikoreksi dan dicatat sebagai pembayaran normal.', 'Ya, catat kasus'))) return
    const token = await showPasswordInput('Kode verifikasi pembayaran', 'Masukkan kode administrator')
    if (!token) return
    showLoading('Mencatat kasus pembayaran...')
    let payment: PaymentRecord
    try {
      payment = await billingRequest<PaymentRecord>('/payments/overpayment-case', {
        method: 'POST',
        headers: { 'x-payment-verification-token': token },
        body: JSON.stringify({
          invoiceId: form.invoiceId,
          amount: form.amount,
          paymentDate: form.paymentDate,
          method: form.method,
          reference: form.reference || null,
          notes: form.notes || null,
          reason,
        }),
      })
    } catch (error) {
      closeNotification()
      await showError('Kasus belum tercatat', error instanceof Error ? error.message : 'Periksa kode dan koneksi backend.')
      return
    }
    if (form.file) {
      try {
        const data = new FormData()
        data.append('file', form.file)
        await billingRequest(`/payments/${payment.id}/attachments`, { method: 'POST', body: data })
      } catch (error) {
        closeNotification()
        setIsFormOpen(false)
        await loadRows()
        onPaymentsChanged?.()
        await showWarning('Kasus tercatat, bukti belum terunggah', error instanceof Error ? error.message : 'Kasus sudah tersimpan. Unggah bukti dari detail pembayaran.')
        return
      }
    }
    closeNotification()
    setIsFormOpen(false)
    setForm(emptyForm())
    await loadRows()
    onPaymentsChanged?.()
    await showSuccess('Kasus pembayaran dicatat', 'Kasus berstatus Perlu Ditinjau dan tidak mengurangi saldo invoice.')
  }

  const uploadAttachment = async (payment: PaymentRecord, file: File) => {
    const data = new FormData()
    data.append('file', file)
    showLoading('Mengunggah bukti pembayaran...')
    try {
      await billingRequest(`/payments/${payment.id}/attachments`, { method: 'POST', body: data })
      closeNotification()
      await refreshDetail(payment.id)
      await loadRows()
      onPaymentsChanged?.()
      await showSuccess('Bukti pembayaran berhasil diunggah')
    } catch (error) {
      closeNotification()
      await showError('Bukti belum terunggah', error instanceof Error ? error.message : 'Periksa format file dan koneksi backend.')
    }
  }

  const refreshDetail = async (id: string) => {
    const payment = await billingRequest<PaymentRecord>(`/payments/${id}`)
    setSelected(payment)
    const invoiceList = await billingRequest<InvoiceOption[]>('/invoices')
    setInvoices(invoiceList)
  }

  const verifyPayment = async (payment: PaymentRecord) => {
    if (!verificationConfigured) {
      await showWarning('Verifikasi belum dikonfigurasi', 'Administrator perlu mengatur PAYMENT_VERIFICATION_TOKEN pada backend terlebih dahulu.')
      return
    }
    if (!(await showConfirm('Verifikasi pembayaran?', `${payment.invoice.number} — ${formatIdr(payment.amount)} akan diperhitungkan sebagai pembayaran sah.`, 'Ya, verifikasi'))) return
    const token = await showPasswordInput('Kode verifikasi pembayaran', 'Masukkan kode verifikasi administrator')
    if (!token) return
    showLoading('Memverifikasi pembayaran...')
    try {
      await billingRequest(`/payments/${payment.id}/verify`, { method: 'PATCH', headers: { 'x-payment-verification-token': token }, body: '{}' })
      closeNotification()
      await refreshDetail(payment.id)
      await loadRows()
      onPaymentsChanged?.()
      await showSuccess('Pembayaran berhasil diverifikasi', 'Saldo dan status invoice sudah diperbarui.')
    } catch (error) {
      closeNotification()
      await showError('Pembayaran belum diverifikasi', error instanceof Error ? error.message : 'Kode atau koneksi backend tidak valid.')
    }
  }

  const cancelPayment = async (payment: PaymentRecord) => {
    const reason = await showTextInput('Batalkan pembayaran', 'Alasan pembatalan')
    if (!reason) return
    if (!(await showConfirm('Konfirmasi pembatalan?', 'Pembatalan dicatat pada riwayat dan mengubah saldo invoice jika pembayaran sudah diverifikasi.', 'Ya, batalkan'))) return
    let token: string | null = null
    if (payment.status === 'VERIFIED' || payment.status === 'REVIEW_REQUIRED') {
      if (!verificationConfigured) {
        await showWarning('Verifikasi belum dikonfigurasi', 'Administrator perlu mengatur PAYMENT_VERIFICATION_TOKEN sebelum membatalkan pembayaran terverifikasi.')
        return
      }
      token = await showPasswordInput('Kode verifikasi pembayaran', 'Masukkan kode administrator untuk membatalkan pembayaran terverifikasi')
      if (!token) return
    }
    showLoading('Membatalkan pembayaran...')
    try {
      await billingRequest(`/payments/${payment.id}/cancel`, {
        method: 'PATCH',
        headers: token ? { 'x-payment-verification-token': token } : {},
        body: JSON.stringify({ reason }),
      })
      closeNotification()
      await refreshDetail(payment.id)
      await loadRows()
      onPaymentsChanged?.()
      await showSuccess('Pembayaran dibatalkan', 'Saldo invoice telah dihitung ulang.')
    } catch (error) {
      closeNotification()
      await showError('Pembayaran belum dibatalkan', error instanceof Error ? error.message : 'Periksa koneksi backend.')
    }
  }

  const deleteAttachment = async (payment: PaymentRecord, file: PaymentAttachment) => {
    if (!(await showConfirm('Hapus bukti pembayaran?', file.name, 'Ya, hapus'))) return
    showLoading('Menghapus bukti...')
    try {
      await billingRequest(`/payments/${payment.id}/attachments/${file.id}`, { method: 'DELETE' })
      closeNotification()
      await refreshDetail(payment.id)
      await loadRows()
      onPaymentsChanged?.()
      await showSuccess('Bukti pembayaran dihapus')
    } catch (error) {
      closeNotification()
      await showError('Bukti belum dihapus', error instanceof Error ? error.message : 'Lampiran terverifikasi dilindungi untuk menjaga riwayat.')
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-20">
      {!verificationConfigured && (
        <p className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-12 text-[1.35rem] leading-[1.5] text-[#000000]">
          Verifikasi pembayaran terkunci sampai administrator mengatur kode verifikasi pada backend.
        </p>
      )}
      <section className="rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-20">
        <div className="mb-16 flex flex-wrap items-center gap-12">
          <label className="relative w-full max-w-[40rem]">
            <Search aria-hidden="true" className="absolute left-14 top-1/2 -translate-y-1/2 text-[#64748B]" size={16} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari referensi, invoice, atau pelanggan"
              className="min-h-[4.2rem] w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] py-10 pl-40 pr-14 text-[1.4rem] leading-[1.4] text-[#475569] placeholder:text-[#64748B] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
            />
          </label>
          <select
            aria-label="Filter status pembayaran"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 text-[1.35rem] leading-[1.4] text-[#000000] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
          >
            <option value="">Semua status</option>
            <option value="PENDING">Menunggu Verifikasi</option>
            <option value="VERIFIED">Terverifikasi</option>
            <option value="REVIEW_REQUIRED">Perlu Ditinjau</option>
            <option value="CANCELLED">Dibatalkan</option>
          </select>
          <label className="inline-flex items-center gap-8 text-[1.35rem] leading-[1.4] text-[#0000FF]">
            Dari{' '}
            <input
              type="date"
              value={dateFrom}
              onChange={(event) => setDateFrom(event.target.value)}
              className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-12 py-10 text-[1.35rem] leading-[1.4] text-[#000000] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
            />
          </label>
          <label className="inline-flex items-center gap-8 text-[1.35rem] leading-[1.4] text-[#0000FF]">
            Sampai{' '}
            <input
              type="date"
              value={dateTo}
              onChange={(event) => setDateTo(event.target.value)}
              className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-12 py-10 text-[1.35rem] leading-[1.4] text-[#000000] focus:border-[#0000FF] focus:outline-none focus:ring-2 focus:ring-[#E2E8F0]"
            />
          </label>
          <span className="ml-auto text-[1.35rem] leading-[1.4] text-[#000000]">{rows.length} pembayaran</span>
        </div>
        <div className="overflow-x-auto rounded-xl border border-[#E2E8F0]">
          <table className="w-full min-w-[88rem] text-left text-[1.35rem]">
            <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[1.3rem] font-semibold text-[#000000]">
              <tr>
                <th className="px-16 py-14 leading-[1.4]">Referensi</th>
                <th className="px-16 py-14 leading-[1.4]">Invoice</th>
                <th className="px-16 py-14 leading-[1.4]">Pelanggan</th>
                <th className="px-16 py-14 leading-[1.4]">Tanggal</th>
                <th className="px-16 py-14 text-right leading-[1.4]">Nominal</th>
                <th className="px-16 py-14 leading-[1.4]">Metode</th>
                <th className="px-16 py-14 leading-[1.4]">Status</th>
                <th className="px-16 py-14 leading-[1.4]">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="p-24 text-center text-[#000000]">
                    Memuat pembayaran…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-24 text-center text-[#000000]">
                    Belum ada pembayaran tercatat.
                  </td>
                </tr>
              ) : (
                rows.map((payment) => (
                  <tr key={payment.id} className="border-t border-[#E2E8F0] transition-colors hover:bg-[#F8FAFC]">
                    <td className="px-16 py-14 font-medium leading-[1.45] text-[#000000]">{payment.reference || '—'}</td>
                    <td className="px-16 py-14 font-semibold leading-[1.45] text-[#000000]">
                      {onOpenInvoiceDetail ? (
                        <button
                          type="button"
                          onClick={() => onOpenInvoiceDetail(payment.invoice.id)}
                          className="font-semibold text-[#0000FF] hover:underline"
                          title="Lihat detail invoice"
                        >
                          {payment.invoice.number}
                        </button>
                      ) : (
                        payment.invoice.number
                      )}
                    </td>
                    <td className="px-16 py-14 leading-[1.45] text-[#000000]">{payment.invoice.customerName}</td>
                    <td className="px-16 py-14 leading-[1.45] text-[#000000]">{formatIdDate(payment.paymentDate)}</td>
                    <td className="px-16 py-14 text-right font-medium leading-[1.45] text-[#000000]">{formatIdr(payment.amount)}</td>
                    <td className="px-16 py-14 leading-[1.45] text-[#000000]">{payment.method}</td>
                    <td className="px-16 py-14">
                      <span className={clsx('inline-flex items-center whitespace-nowrap rounded-full px-10 py-4 text-[1.2rem] font-semibold leading-[1.35]', paymentStatusColor[payment.status])}>
                        {paymentStatusText[payment.status]}
                      </span>
                    </td>
                    <td className="px-16 py-14">
                      <button
                        type="button"
                        onClick={() => void refreshDetail(payment.id).catch((error) => showError('Detail belum dimuat', error instanceof Error ? error.message : 'Periksa backend.'))}
                        className={ACTION_BUTTON_CLASSES.preview}
                      >
                        <Eye size={14} />
                        <span>Detail</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {isFormOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-16"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsFormOpen(false)
          }}
        >
          <form onSubmit={savePayment} className="max-h-[90vh] w-full max-w-[74rem] overflow-auto rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-24 shadow-xl">
            <div className="mb-16 flex items-start justify-between">
              <div>
                <h2 className="text-[2.2rem] font-semibold leading-[1.3] text-[#000000]">Catat Pembayaran</h2>
                <p className="mt-4 text-[1.35rem] leading-[1.45] text-[#000000]">Pembayaran baru berstatus Pending dan belum mengurangi saldo invoice.</p>
              </div>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                aria-label="Tutup form pembayaran"
                className="rounded-xl p-8 text-[#000000] transition-colors hover:bg-[#F1F5F9] hover:text-[#000000]"
              >
                <X size={18} />
              </button>
            </div>
            <div className="grid gap-14 sm:grid-cols-2">
              <Field label="Invoice">
                <select
                  required
                  value={form.invoiceId}
                  onChange={(event) => {
                    const nextInvoice = invoices.find((item) => item.id === event.target.value)
                    setForm({
                      ...form,
                      invoiceId: event.target.value,
                      amount: form.amount || (nextInvoice ? nextInvoice.balance : ''),
                    })
                  }}
                  className="control"
                >
                  <option value="">Pilih invoice aktif</option>
                  {invoices
                    .filter((invoice) => !['DRAFT', 'CANCELLED', 'PAID', 'REVIEW_REQUIRED'].includes(invoice.status) && Number(invoice.balance) > 0)
                    .map((invoice) => (
                      <option key={invoice.id} value={invoice.id}>
                        [{invoice.direction === 'IN' ? 'Invoice In' : 'Invoice Out'}] {invoice.number} — {invoice.customerName} (sisa {formatIdr(invoice.balance)})
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="Nominal Pembayaran">
                <input
                  required
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={form.amount}
                  onChange={(event) => setForm({ ...form, amount: event.target.value })}
                  className="control"
                />
              </Field>
              <Field label="Tanggal Pembayaran">
                <input
                  required
                  type="date"
                  value={form.paymentDate}
                  onChange={(event) => setForm({ ...form, paymentDate: event.target.value })}
                  className="control"
                />
              </Field>
              <Field label="Metode">
                <select value={form.method} onChange={(event) => setForm({ ...form, method: event.target.value })} className="control">
                  <option>Transfer Bank</option>
                  <option>Tunai</option>
                  <option>Kartu</option>
                  <option>QRIS</option>
                  <option>Lainnya</option>
                </select>
              </Field>
              <Field label="Referensi Transaksi (opsional)">
                <input
                  maxLength={150}
                  value={form.reference}
                  onChange={(event) => setForm({ ...form, reference: event.target.value })}
                  className="control"
                />
              </Field>
              <Field label="Keterangan (opsional)">
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={form.notes}
                  onChange={(event) => setForm({ ...form, notes: event.target.value })}
                  className="control"
                />
              </Field>
              <Field label="Bukti Pembayaran (opsional)">
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp"
                  onChange={(event) => setForm({ ...form, file: event.target.files?.[0] || null })}
                  className="control py-8 text-[1.35rem]"
                />
              </Field>
            </div>
            {selectedInvoice && (
              <p className="mt-14 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-14 text-[1.35rem] leading-[1.5] text-[#000000]">
                Sisa tagihan saat ini: <strong>{formatIdr(selectedInvoice.balance)}</strong>. Nilai pembayaran tetap divalidasi ulang oleh backend saat disimpan.
              </p>
            )}
            <div className="mt-18 flex flex-wrap justify-end gap-10">
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="min-h-[4.2rem] rounded-xl border border-[#B91C1C] bg-[#B91C1C] px-16 py-10 text-[1.35rem] font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#991B1B]"
              >
                Batal
              </button>
              {selectedInvoice && Number(form.amount) > Number(selectedInvoice.balance) && (
                <button
                  type="button"
                  onClick={() => void saveOverpaymentCase()}
                  className="min-h-[4.2rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-14 py-10 text-[1.35rem] font-medium leading-[1.4] text-[#000000] transition-colors hover:bg-[#F8FAFC]"
                >
                  Catat sebagai Perlu Ditinjau
                </button>
              )}
              <button
                type="submit"
                className="min-h-[4.2rem] rounded-xl border border-[#0000FF] bg-[#0000FF] px-18 py-10 text-[1.35rem] font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#0000D0]"
              >
                Simpan Pending
              </button>
            </div>
          </form>
        </div>
      )}

      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-16"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelected(null)
          }}
        >
          <div className="max-h-[90vh] w-full max-w-[76rem] overflow-auto rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] p-24 shadow-xl">
            <div className="mb-16 flex items-start justify-between gap-12">
              <div>
                <h2 className="text-[2.2rem] font-semibold leading-[1.3] text-[#000000]">Detail Pembayaran</h2>
                <p className="mt-4 text-[1.35rem] leading-[1.4] text-[#000000]">{selected.reference || `Pembayaran ${selected.invoice.number}`}</p>
              </div>
              <div className="flex items-center gap-8">
                <span className={clsx('rounded-md px-10 py-4 text-[1.2rem] font-medium leading-[1.35]', paymentStatusColor[selected.status])}>
                  {paymentStatusText[selected.status]}
                </span>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label="Tutup detail pembayaran"
                  className="rounded-xl p-8 text-[#000000] transition-colors hover:bg-[#F1F5F9] hover:text-[#000000]"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="grid gap-12 sm:grid-cols-2">
              <Info label="Invoice" value={`${selected.invoice.number} — ${selected.invoice.customerName}`} />
              <Info label="Tanggal Pembayaran" value={formatIdDate(selected.paymentDate)} />
              <Info label="Nominal" value={formatIdr(selected.amount)} />
              <Info label="Metode" value={selected.method} />
              <Info label="Referensi" value={selected.reference || '—'} />
              <Info label="Status Invoice" value={paymentStatusText[selected.invoice.status] || selected.invoice.status} />
            </div>
            {selected.notes && (
              <p className="mt-12 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-14 text-[1.35rem] leading-[1.5] text-[#000000]">{selected.notes}</p>
            )}
            <section className="mt-16 rounded-xl border border-[#E2E8F0] p-16">
              <div className="mb-10 flex items-center justify-between gap-12">
                <h3 className="text-[1.6rem] font-semibold leading-[1.4] text-[#000000]">Bukti Pembayaran</h3>
                {selected.status !== 'CANCELLED' && (
                  <label className="inline-flex cursor-pointer items-center gap-6 rounded-xl border border-[#0000FF] bg-[#0000FF] px-14 py-6 text-[1.3rem] font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#0000D0]">
                    <Paperclip className="shrink-0 text-white" size={14} />
                    <span>Tambah file</span>
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp"
                      className="sr-only"
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0]
                        event.currentTarget.value = ''
                        if (file) void uploadAttachment(selected, file)
                      }}
                    />
                  </label>
                )}
              </div>
              {selected.attachments.length ? (
                <ul className="divide-y divide-[#E2E8F0]">
                  {selected.attachments.map((file) => {
                    const isImg = isImageAttachment(file)
                    return (
                      <li key={file.id} className="flex flex-col gap-10 py-12 text-[1.35rem] leading-[1.45]">
                        <div className="flex min-w-0 flex-wrap items-center justify-between gap-10">
                          <div className="flex min-w-0 flex-1 items-center gap-10">
                            <Paperclip size={15} className="shrink-0 text-[#000000]" />
                            <a
                              href={fileUrl(file.url)}
                              target="_blank"
                              rel="noreferrer"
                              className="min-w-0 truncate font-medium text-[#0000FF] hover:underline"
                              title={file.name}
                            >
                              {file.name}
                            </a>
                            <span className="shrink-0 text-[1.2rem] text-[#000000]">{(file.size / 1024 / 1024).toFixed(2)} MB</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-8">
                            <button
                              type="button"
                              onClick={() => void downloadAttachment(file)}
                              title={`Unduh ${file.name}`}
                              aria-label={`Unduh ${file.name}`}
                              className="btn-action-download inline-flex min-h-[3.4rem] items-center gap-6 rounded-xl border border-[#008000] bg-[#FFFFFF] px-12 py-6 text-[1.25rem] font-semibold text-[#008000] transition-colors hover:bg-[#F8FAFC]"
                            >
                              <Download size={14} className="text-[#008000]" />
                              <span>Unduh{isImg ? ' Gambar' : ''}</span>
                            </button>
                            {selected.status === 'PENDING' && (
                              <button type="button" onClick={() => void deleteAttachment(selected, file)} className={ACTION_BUTTON_CLASSES.delete}>
                                <Trash2 size={13} className="text-white" />
                                <span>Hapus</span>
                              </button>
                            )}
                          </div>
                        </div>
                        {isImg && (
                          <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-10">
                            <a href={fileUrl(file.url)} target="_blank" rel="noreferrer" title="Klik untuk membuka ukuran penuh" className="inline-block">
                              <img
                                src={fileUrl(file.url)}
                                alt={`Bukti pembayaran: ${file.name}`}
                                className="max-h-[28rem] w-auto max-w-full rounded-lg border border-[#E2E8F0] bg-white object-contain shadow-sm transition-opacity hover:opacity-95"
                                loading="lazy"
                              />
                            </a>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="text-[1.35rem] leading-[1.4] text-[#000000]">Belum ada bukti terunggah.</p>
              )}
            </section>
            {selected.history?.length ? (
              <section className="mt-16 rounded-xl border border-[#E2E8F0] p-16">
                <h3 className="mb-8 text-[1.6rem] font-semibold leading-[1.4] text-[#000000]">Riwayat Pembayaran</h3>
                <ul className="space-y-6 text-[1.35rem] leading-[1.45] text-[#000000]">
                  {selected.history.map((entry) => (
                    <li key={entry.id}>
                      {formatIdDate(entry.createdAt)} · {entry.fromStatus ? paymentStatusText[entry.fromStatus] : '—'} → {paymentStatusText[entry.toStatus] || entry.toStatus}
                      {entry.note ? ` — ${entry.note}` : ''}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <div className="mt-18 flex flex-wrap justify-end gap-10">
              {selected.status === 'PENDING' && (
                <button
                  type="button"
                  onClick={() => void verifyPayment(selected)}
                  disabled={!verificationConfigured}
                  className="inline-flex min-h-[4rem] items-center gap-6 rounded-xl border border-[#0000FF] bg-[#0000FF] px-16 py-10 text-[1.35rem] font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#0000D0] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CheckCircle2 size={16} className="text-white" />
                  Verifikasi
                </button>
              )}
              {selected.status !== 'CANCELLED' && (
                <button
                  type="button"
                  onClick={() => void cancelPayment(selected)}
                  className="min-h-[4rem] rounded-xl border border-[#B91C1C] bg-[#B91C1C] px-14 py-10 text-[1.35rem] font-semibold leading-[1.4] text-white shadow-sm transition-colors hover:bg-[#991B1B]"
                >
                  Batalkan
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="min-h-[4rem] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-16 py-10 text-[1.35rem] leading-[1.4] text-[#000000] transition-colors hover:bg-[#F1F5F9]"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default PaymentTabSection

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-6 block text-[1.4rem] font-medium leading-[1.4] text-[#000000]">{label}</span>
      {children}
    </label>
  )
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-14">
      <p className="text-[1.3rem] leading-[1.4] text-[#000000]">{label}</p>
      <p className="mt-4 break-words text-[1.4rem] font-medium leading-[1.45] text-[#000000]">{value}</p>
    </div>
  )
}
