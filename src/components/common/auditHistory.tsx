import { useCallback, useEffect, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { billingRequest } from '@/utils/billingApi'
import { closeNotification, showConfirm, showError, showLoading, showSuccess } from '@/utils/notifications'

type AuditEntry = {
  id: string
  action: string
  actor: string
  actorRole: string
  createdAt: string
  changes: Record<string, unknown> | null
}

const ACTION_LABELS: Record<string, string> = {
  CREATE: 'Dibuat',
  UPDATE: 'Diubah',
  DELETE: 'Dihapus',
  RESTORE: 'Dipulihkan',
  STATUS: 'Status diubah',
  ISSUE: 'Diterbitkan',
  CANCEL: 'Dibatalkan',
  VERIFY: 'Diverifikasi',
  ATTACHMENT_ADD: 'Lampiran ditambahkan',
  ATTACHMENT_DELETE: 'Lampiran dihapus',
}

const FIELD_LABELS: Record<string, string> = {
  number: 'Nomor', poNumber: 'Nomor PO', recipient: 'Penerima', customerName: 'Pelanggan', date: 'Tanggal', status: 'Status', notes: 'Catatan',
  amount: 'Nilai', total: 'Total', subtotal: 'Subtotal', taxAmount: 'Pajak', dueDate: 'Jatuh tempo', issueDate: 'Tanggal invoice', items: 'Rincian item',
  direction: 'Jenis (In/Out)', title: 'Judul', quotationId: 'Quotation', purchaseOrderId: 'PO',
}

const formatValue = (value: unknown) => (value === null || value === undefined || value === '' ? '—' : String(value).replace(/\n/g, '; ').slice(0, 120))

function describe(entry: AuditEntry) {
  const changes = entry.changes || {}
  if ('_created' in changes || '_deleted' in changes || '_note' in changes) return ''
  const fields = Object.entries(changes).filter(([key, value]) => !key.startsWith('_') && value && typeof value === 'object' && 'to' in (value as object))
  return fields
    .slice(0, 8)
    .map(([key, value]) => {
      const change = value as { from: unknown; to: unknown }
      return `${FIELD_LABELS[key] || key}: ${formatValue(change.from)} → ${formatValue(change.to)}`
    })
    .join(' · ')
}

function canRestore(entry: AuditEntry) {
  if (entry.action !== 'UPDATE' && entry.action !== 'STATUS') return false
  const changes = entry.changes || {}
  if (changes._invoiceVersion) return true
  if ('_created' in changes || '_deleted' in changes || '_note' in changes) return false
  return Object.entries(changes).some(
    ([key, value]) => key !== 'items' && value && typeof value === 'object' && 'from' in (value as object),
  )
}

/** Change history (who, when, what) for one document, with version restore support. */
export default function AuditHistory({
  entityId,
  refreshKey,
  onRestored,
}: {
  entityId: string
  refreshKey?: string | number
  onRestored?: () => void
}) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null)

  const loadEntries = useCallback(() => {
    return billingRequest<AuditEntry[]>(`/audit-logs?entityId=${encodeURIComponent(entityId)}&limit=50`)
  }, [entityId])

  useEffect(() => {
    let active = true
    loadEntries()
      .then((rows) => { if (active) setEntries(rows) })
      .catch(() => { if (active) setEntries([]) })
    return () => { active = false }
  }, [loadEntries, refreshKey])

  const handleRestore = async (entry: AuditEntry) => {
    const detail = describe(entry)
    if (!(await showConfirm('Pulihkan versi sebelumnya?', detail || 'Kembalikan nilai sebelum perubahan ini.', 'Ya, pulihkan'))) return
    showLoading('Memulihkan versi dokumen...')
    try {
      await billingRequest(`/audit-logs/${entry.id}/restore`, { method: 'POST', body: '{}' })
      closeNotification()
      const fresh = await loadEntries()
      setEntries(fresh)
      onRestored?.()
      await showSuccess('Versi dokumen berhasil dipulihkan')
    } catch (error) {
      closeNotification()
      await showError('Gagal memulihkan versi', error instanceof Error ? error.message : 'Periksa status dokumen.')
    }
  }

  return (
    <section className="mt-16 rounded-xl border border-[#E2E8F0] p-16" aria-label="Riwayat perubahan dokumen">
      <h3 className="mb-8 font-semibold leading-[1.4] text-[#000000]">Riwayat Perubahan</h3>
      {entries === null ? (
        <p className="text-[1.35rem] leading-[1.45] text-[#000000]">Memuat riwayat…</p>
      ) : entries.length === 0 ? (
        <p className="text-[1.35rem] leading-[1.45] text-[#000000]">Belum ada riwayat perubahan.</p>
      ) : (
        <ul className="space-y-6 text-[1.35rem] leading-[1.45] text-[#000000]">
          {entries.map((entry) => {
            const detail = describe(entry)
            const restorable = canRestore(entry)
            return (
              <li key={entry.id} data-testid="audit-entry" className="flex flex-wrap items-center justify-between gap-8">
                <span>
                  {new Date(entry.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })} · {entry.actor} ({entry.actorRole}) · {ACTION_LABELS[entry.action] || entry.action}
                  {detail ? ` — ${detail}` : ''}
                </span>
                {restorable && (
                  <button
                    type="button"
                    onClick={() => void handleRestore(entry)}
                    className="inline-flex items-center gap-4 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-8 py-3 text-[1.2rem] font-semibold text-[#0000FF] transition-colors hover:bg-[#F8FAFC]"
                  >
                    <RotateCcw size={12} />
                    <span>Pulihkan</span>
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
