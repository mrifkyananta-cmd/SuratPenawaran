import { useCallback, useEffect, useState } from 'react'
import { Paperclip, Plus, Trash2 } from 'lucide-react'
import { billingRequest, fileUrl, formatIdDate, getAuthSession, todayInputValue } from '@/utils/billingApi'
import { closeNotification, showConfirm, showError, showLoading, showSuccess } from '@/utils/notifications'
import { ACTION_BUTTON_CLASSES } from '@/utils/semanticTokens'

type SupportingDocItem = {
  key: string
  source: string
  id: string
  category: string
  categoryLabel: string
  number: string
  title: string
  date: string | null
  systemManaged?: boolean
  fileUrl: string | null
  fileName: string | null
}

type Props = {
  heading: string
  relationField: 'purchaseOrderId' | 'invoiceId' | 'quotationId'
  relationId: string
  defaultDirection: 'IN' | 'OUT'
  defaultPartyName: string
  defaultNumber?: string
  disabled?: boolean
}

export default function SupportingDocuments({
  heading,
  relationField,
  relationId,
  defaultDirection,
  defaultPartyName,
  defaultNumber = '',
  disabled = false,
}: Props) {
  const [docs, setDocs] = useState<SupportingDocItem[]>([])
  const [category, setCategory] = useState('FAKTUR_PAJAK')
  const [docNumber, setDocNumber] = useState('')
  const [title, setTitle] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [isAdding, setIsAdding] = useState(false)
  const isAdmin = (getAuthSession()?.user?.role || 'STAFF') === 'ADMIN'

  const loadDocs = useCallback(async () => {
    const res = await billingRequest<{ items: SupportingDocItem[] }>(`/library?${relationField}=${encodeURIComponent(relationId)}&source=upload`)
    setDocs(res.items || [])
  }, [relationField, relationId])

  useEffect(() => {
    let active = true
    loadDocs().catch(() => {
      if (active) setDocs([])
    })
    return () => {
      active = false
    }
  }, [loadDocs])

  const handleUpload = async () => {
    if (!file) return
    const data = new FormData()
    data.append('file', file)
    data.append('category', category)
    data.append('direction', defaultDirection)
    data.append(relationField, relationId)
    data.append('partyName', defaultPartyName)
    data.append('documentDate', todayInputValue())
    if (docNumber.trim() || defaultNumber.trim()) data.append('number', docNumber.trim() || defaultNumber.trim())
    if (title.trim()) data.append('title', title.trim())

    showLoading('Menyimpan dokumen pendukung ke Library...')
    try {
      await billingRequest('/library', { method: 'POST', body: data })
      closeNotification()
      setFile(null)
      setDocNumber('')
      setTitle('')
      setIsAdding(false)
      await loadDocs()
      await showSuccess('Dokumen Lainnya berhasil disimpan ke Library')
    } catch (error) {
      closeNotification()
      await showError('Gagal menyimpan dokumen', error instanceof Error ? error.message : 'Periksa file dan coba kembali.')
    }
  }

  const handleDelete = async (doc: SupportingDocItem) => {
    if (!(await showConfirm('Hapus dokumen pendukung?', doc.title, 'Ya, hapus'))) return
    showLoading('Menghapus dokumen...')
    try {
      await billingRequest(`/library/${doc.id}`, { method: 'DELETE' })
      closeNotification()
      await loadDocs()
      await showSuccess('Dokumen pendukung dihapus')
    } catch (error) {
      closeNotification()
      await showError('Gagal menghapus dokumen', error instanceof Error ? error.message : 'Periksa hak akses Anda.')
    }
  }

  return (
    <section className="mt-16 rounded-xl border border-[#E2E8F0] p-16">
      <div className="mb-10 flex flex-wrap items-center justify-between gap-12">
        <div>
          <h3 className="text-[1.7rem] font-semibold leading-[1.4] text-[#000000]">{heading}</h3>
          <p className="text-[1.25rem] leading-[1.4] text-[#000000]">Tersimpan otomatis di Library Dokumen Penjualan &amp; Kumpulan Dokumen Lainnya.</p>
        </div>
        {!disabled && (
          <button
            type="button"
            onClick={() => setIsAdding((prev) => !prev)}
            className="inline-flex min-h-[3.6rem] items-center gap-6 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-12 py-6 text-[1.3rem] font-semibold leading-[1.4] text-[#0000FF] transition-colors hover:bg-[#F8FAFC]"
          >
            <Plus size={14} className="text-[#0000FF]" />
            <span>{isAdding ? 'Tutup Form' : 'Tambah Dokumen Lainnya'}</span>
          </button>
        )}
      </div>

      {isAdding && !disabled && (
        <div className="mb-12 grid gap-10 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-14 sm:grid-cols-2">
          <label className="block min-w-0">
            <span className="mb-4 block text-[1.3rem] font-medium leading-[1.4] text-[#000000]">Jenis Dokumen</span>
            <select
              aria-label="Jenis Dokumen Pendukung"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className="control"
            >
              <option value="FAKTUR_PAJAK">Faktur Pajak</option>
              <option value="SURAT_JALAN">Surat Jalan</option>
              <option value="SPK">SPK (Surat Perintah Kerja)</option>
              <option value="LAINNYA">Dokumen Lainnya</option>
            </select>
          </label>
          <label className="block min-w-0">
            <span className="mb-4 block text-[1.3rem] font-medium leading-[1.4] text-[#000000]">Nomor Dokumen (opsional)</span>
            <input
              value={docNumber}
              onChange={(event) => setDocNumber(event.target.value)}
              placeholder="Contoh: 010.000-26.00000001"
              className="control"
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-4 block text-[1.3rem] font-medium leading-[1.4] text-[#000000]">Judul Dokumen (opsional)</span>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Contoh: Faktur Pajak / SPK Pendamping"
              className="control"
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-4 block text-[1.3rem] font-medium leading-[1.4] text-[#000000]">File (PDF/DOCX/XLSX/PNG/JPG)</span>
            <input
              type="file"
              accept=".pdf,.docx,.xlsx,.png,.jpg,.jpeg,.webp"
              onChange={(event) => setFile(event.target.files?.[0] || null)}
              className="control py-8 text-[1.3rem]"
            />
          </label>
          <div className="flex justify-end gap-8 sm:col-span-2">
            <button
              type="button"
              disabled={!file}
              onClick={() => void handleUpload()}
              className="inline-flex min-h-[3.8rem] items-center gap-6 rounded-xl border border-[#0000FF] bg-[#0000FF] px-14 py-8 text-[1.35rem] font-semibold leading-[1.4] text-white transition-colors hover:bg-[#0000D0] disabled:opacity-50"
            >
              Simpan Dokumen Pendukung
            </button>
          </div>
        </div>
      )}

      {docs.length > 0 ? (
        <ul className="divide-y divide-[#E2E8F0]">
          {docs.map((doc) => (
            <li key={doc.key} className="flex min-w-0 flex-wrap items-center gap-10 py-10">
              <Paperclip size={15} className="shrink-0 text-[#0000FF]" />
              <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-8 py-2 text-[1.2rem] font-semibold text-[#000000]">
                {doc.categoryLabel}
              </span>
              {doc.fileUrl ? (
                <a
                  href={fileUrl(doc.fileUrl)}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 flex-1 break-words text-[1.35rem] leading-[1.4] text-[#0000FF] hover:underline"
                >
                  {doc.title}
                </a>
              ) : (
                <span className="min-w-0 flex-1 break-words text-[1.35rem] leading-[1.4] text-[#000000]">{doc.title}</span>
              )}
              {doc.number && <span className="text-[1.25rem] text-[#000000]">{doc.number}</span>}
              {doc.date && <span className="text-[1.2rem] text-[#000000]">{formatIdDate(doc.date)}</span>}
              {isAdmin && !doc.systemManaged && !disabled && (
                <button
                  type="button"
                  onClick={() => void handleDelete(doc)}
                  className={ACTION_BUTTON_CLASSES.delete}
                  aria-label={`Hapus ${doc.title}`}
                >
                  <Trash2 size={13} />
                  <span>Hapus</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[1.35rem] leading-[1.4] text-[#0000FF]">Belum ada dokumen pendukung (Faktur Pajak / SPK / lainnya).</p>
      )}
    </section>
  )
}
