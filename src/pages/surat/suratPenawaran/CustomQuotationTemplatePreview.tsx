import { useEffect, useMemo, useState } from 'react'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { apiUrl, billingRequest, formatIdr, formatIdDate } from '@/utils/billingApi'
import { calculateTotals, type QuotationData } from './quotationShared'
import { fillDocxTemplate } from '../utils/docxTemplateFiller'
import type { UploadedTemplateRecord } from '../components/UploadTemplateModal'

type PreviewBlock = { kind: 'paragraph'; text: string } | { kind: 'table'; rows: string[][] }

function valueMap(data: QuotationData) {
  const totals = calculateTotals(data.items, data)
  const items = data.items.map((item, index) =>
    `${index + 1}. ${item.description || '-'} — ${item.quantity} ${item.unit} @ ${formatIdr(item.unitPrice)}`,
  ).join('\n')
  return {
    nomor_surat: data.number,
    nama_penerima: data.recipient,
    perusahaan_penerima: data.recipient,
    alamat_penerima: [data.address, data.city].filter(Boolean).join(', '),
    tanggal_surat: data.date,
    perihal: data.introduction || 'Surat Penawaran Harga',
    nama_pengirim: data.signer,
    jabatan_pengirim: data.position,
    perusahaan_pengirim: data.senderCompany,
    email_pengirim: data.email,
    telepon_pengirim: data.phone,
    items,
    subtotal: formatIdr(totals.subtotal),
    pajak: formatIdr(totals.tax),
    total: formatIdr(totals.grandTotal),
  }
}

async function readDocxBlocks(blob: Blob): Promise<PreviewBlock[]> {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer())
  const file = zip.file('word/document.xml')
  if (!file) throw new Error('Isi template DOCX tidak dapat dibaca.')
  const xml = new DOMParser().parseFromString(await file.async('string'), 'application/xml')
  if (xml.getElementsByTagName('parsererror').length) throw new Error('Isi template DOCX tidak valid.')
  const body = xml.getElementsByTagNameNS('http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'body')[0]
  if (!body) throw new Error('Isi template DOCX tidak memiliki badan dokumen.')

  return Array.from(body.children).flatMap((element): PreviewBlock[] => {
    if (element.localName === 'p') {
      const text = element.textContent?.trim() || ''
      return text ? [{ kind: 'paragraph', text }] : []
    }
    if (element.localName === 'tbl') {
      const rows = Array.from(element.children)
        .filter((row) => row.localName === 'tr')
        .map((row) => Array.from(row.children)
          .filter((cell) => cell.localName === 'tc')
          .map((cell) => (cell.textContent || '').trim()))
      return rows.length ? [{ kind: 'table', rows }] : []
    }
    return []
  })
}

function replaceSheetPlaceholders(value: unknown, values: Record<string, string>) {
  if (typeof value !== 'string') return value == null ? '' : String(value)
  return value.replace(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g, (match, key: string) =>
    values[key.toLowerCase()] ?? match,
  )
}

export default function CustomQuotationTemplatePreview({
  templateId,
  data,
}: {
  templateId: string
  data: QuotationData
}) {
  const [template, setTemplate] = useState<UploadedTemplateRecord | null>(null)
  const [source, setSource] = useState<Blob | null>(null)
  const [pdfUrl, setPdfUrl] = useState('')
  const [docxBlocks, setDocxBlocks] = useState<PreviewBlock[]>([])
  const [sheetRows, setSheetRows] = useState<unknown[][]>([])
  const [error, setError] = useState('')
  const values = useMemo(() => valueMap(data), [data])
  const totals = calculateTotals(data.items, data)

  useEffect(() => {
    let active = true
    setTemplate(null)
    setSource(null)
    setPdfUrl('')
    setDocxBlocks([])
    setSheetRows([])
    setError('')

    void (async () => {
      try {
        const [record, response] = await Promise.all([
          billingRequest<UploadedTemplateRecord>(`/letter-templates/${templateId}`),
          fetch(apiUrl(`/letter-templates/${templateId}/download`)),
        ])
        if (!response.ok) throw new Error('File template tidak dapat dimuat.')
        const blob = await response.blob()
        if (!active) return
        setTemplate(record)
        setSource(blob)
        if (record.fileFormat.toLowerCase() === 'pdf') setPdfUrl(URL.createObjectURL(blob))
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Preview template tidak dapat dimuat.')
      }
    })()

    return () => { active = false }
  }, [templateId])

  useEffect(() => () => {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl)
  }, [pdfUrl])

  useEffect(() => {
    if (!source || !template || template.fileFormat.toLowerCase() === 'pdf') return
    let active = true
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          if (template.fileFormat.toLowerCase() === 'docx') {
            const filled = await fillDocxTemplate(await source.arrayBuffer(), values)
            const blocks = await readDocxBlocks(filled)
            if (active) setDocxBlocks(blocks)
          } else if (template.fileFormat.toLowerCase() === 'xlsx') {
            const workbook = XLSX.read(await source.arrayBuffer(), { type: 'array' })
            const firstSheet = workbook.Sheets[workbook.SheetNames[0]]
            const rows = firstSheet
              ? XLSX.utils.sheet_to_json<unknown[]>(firstSheet, { header: 1, raw: false, blankrows: false })
              : []
            if (active) setSheetRows(rows.slice(0, 150).map((row) => row.map((cell) => replaceSheetPlaceholders(cell, values))))
          }
          if (active) setError('')
        } catch (cause) {
          if (active) setError(cause instanceof Error ? cause.message : 'Isi template tidak dapat dipratinjau.')
        }
      })()
    }, 250)
    return () => { active = false; window.clearTimeout(timer) }
  }, [source, template, values])

  return (
    <section className="max-h-[75vh] overflow-y-auto rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-16" aria-label="Pratinjau template quotation">
      <div className="mb-12 flex flex-wrap items-center justify-between gap-8">
        <div>
          <h3 className="text-[1.6rem] font-semibold text-[#000000]">Pratinjau Template Pribadi</h3>
          <p className="mt-4 text-[1.25rem] text-[#64748B]">{template?.name || 'Memuat template…'}{template ? ` · ${template.fileFormat.toUpperCase()}` : ''}</p>
        </div>
        <span className="text-[1.2rem] text-[#64748B]">Data preview mengikuti perubahan form</span>
      </div>

      {error && <p role="alert" className="mb-12 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-10 text-[1.3rem] text-[#991B1B]">{error}</p>}
      {pdfUrl && <iframe title="File template PDF" src={pdfUrl} className="mb-16 h-[48rem] w-full rounded-lg border border-[#E2E8F0]" />}

      {template?.fileFormat.toLowerCase() === 'docx' && (
        <div className="mb-16 space-y-8 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-20 text-[1.3rem] leading-[1.6] text-[#000000]">
          {docxBlocks.map((block, index) => block.kind === 'paragraph'
            ? <p key={index} className="whitespace-pre-wrap">{block.text}</p>
            : <div key={index} className="overflow-x-auto"><table className="w-full border-collapse"><tbody>{block.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex} className="border border-[#CBD5E1] px-8 py-6">{cell}</td>)}</tr>)}</tbody></table></div>)}
          {!docxBlocks.length && !error && <p>Memuat isi dokumen template…</p>}
        </div>
      )}

      {template?.fileFormat.toLowerCase() === 'xlsx' && (
        <div className="mb-16 overflow-x-auto rounded-lg border border-[#E2E8F0]">
          <table className="w-full border-collapse text-[1.2rem] text-[#000000]">
            <tbody>{sheetRows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex} className="border border-[#E2E8F0] px-8 py-6">{String(cell ?? '')}</td>)}</tr>)}</tbody>
          </table>
          {!sheetRows.length && !error && <p className="p-12 text-[1.3rem]">Memuat isi spreadsheet template…</p>}
        </div>
      )}

      <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-16">
        <h4 className="mb-10 text-[1.4rem] font-semibold text-[#000000]">Data Quotation saat ini</h4>
        <div className="grid gap-8 text-[1.25rem] text-[#000000] sm:grid-cols-2">
          <p><strong>Nomor:</strong> {data.number || '—'}</p><p><strong>Tanggal:</strong> {formatIdDate(data.date)}</p>
          <p><strong>Pemasok / penerima:</strong> {data.recipient || '—'}</p><p><strong>Alamat:</strong> {[data.address, data.city].filter(Boolean).join(', ') || '—'}</p>
          <p className="sm:col-span-2"><strong>Perihal:</strong> {data.introduction || '—'}</p>
        </div>
        <div className="mt-12 overflow-x-auto">
          <table className="w-full min-w-[48rem] border-collapse text-left text-[1.2rem] text-[#000000]">
            <thead><tr>{['Deskripsi', 'Jumlah', 'Satuan', 'Harga', 'Total'].map((label) => <th key={label} className="border-b border-[#CBD5E1] px-8 py-6">{label}</th>)}</tr></thead>
            <tbody>{data.items.map((item, index) => <tr key={item.id || index}><td className="border-b border-[#E2E8F0] px-8 py-6">{item.description || '—'}</td><td className="border-b border-[#E2E8F0] px-8 py-6">{item.quantity}</td><td className="border-b border-[#E2E8F0] px-8 py-6">{item.unit}</td><td className="border-b border-[#E2E8F0] px-8 py-6">{formatIdr(item.unitPrice)}</td><td className="border-b border-[#E2E8F0] px-8 py-6">{formatIdr(Number(item.quantity) * Number(item.unitPrice))}</td></tr>)}</tbody>
            <tfoot><tr><th colSpan={4} className="px-8 py-6 text-right">Subtotal</th><td className="px-8 py-6">{formatIdr(totals.subtotal)}</td></tr><tr><th colSpan={4} className="px-8 py-6 text-right">Pajak</th><td className="px-8 py-6">{formatIdr(totals.tax)}</td></tr><tr><th colSpan={4} className="px-8 py-6 text-right">Total</th><td className="px-8 py-6 font-semibold">{formatIdr(totals.grandTotal)}</td></tr></tfoot>
          </table>
        </div>
      </div>
    </section>
  )
}
