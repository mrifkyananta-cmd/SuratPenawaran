// Export helper for Invoice and Purchase Order (PDF, DOCX, XLSX).
// Uses the same libraries, font (Carlito) and company letterhead (logo + name) as the quotation export.
import { formatIdDate, formatIdr } from '@/utils/billingApi'

export type ExportItem = {
  description: string
  quantity: string | number
  unit: string
  unitPrice: string | number
  discount?: string | number
  taxRate?: string | number
  taxAmount?: string | number
  total?: string | number
}

export type ExportDocument = {
  title: string
  number: string
  directionLabel: string
  partyLabel: string
  party: string
  date?: string | null
  meta: Array<[string, string]>
  items?: ExportItem[]
  totals?: Array<[string, string]>
  notes?: string | null
}

export type ExportFormat = 'pdf' | 'docx' | 'xlsx'

export const COMPANY_NAME = 'PT Luma'
const LOGO_PATH = 'favicon/logo.png'
const FONT_FILES = { normal: 'Carlito-Regular.ttf', bold: 'Carlito-Bold.ttf' }

const safeName = (value: string) => value.replace(/[^a-zA-Z0-9._-]+/g, '_')

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function toBase64(bytes: Uint8Array) {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  return btoa(binary)
}

async function fetchBytes(file: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}${file}`)
    if (!response.ok) return null
    return new Uint8Array(await response.arrayBuffer())
  } catch {
    return null
  }
}

const money = (value: string | number | undefined) => formatIdr(value ?? 0)

function itemRows(doc: ExportDocument) {
  return (doc.items || []).map((item, index) => [
    index + 1,
    item.description,
    Number(item.quantity),
    item.unit,
    Number(item.unitPrice),
    Number(item.discount || 0),
    Number(item.taxRate || 0) === 0 && Number(item.taxAmount || 0) > 0 ? money(item.taxAmount) : `${Number(item.taxRate || 0)}%`,
    item.total === undefined ? Math.max(0, Number(item.quantity) * Number(item.unitPrice) - Number(item.discount || 0)) : Number(item.total),
  ])
}

async function buildXlsx(doc: ExportDocument): Promise<Blob> {
  const XLSX = await import('xlsx')
  const rows: Array<Array<string | number>> = [
    [COMPANY_NAME],
    [doc.title],
    [],
    ['Nomor', doc.number],
    ['Jenis', doc.directionLabel],
    [doc.partyLabel, doc.party],
    ['Tanggal', formatIdDate(doc.date)],
    ...doc.meta.map(([label, value]) => [label, value]),
    [],
  ]
  if (doc.items?.length) {
    rows.push(['No', 'Deskripsi', 'Jumlah', 'Satuan', 'Harga Satuan', 'Diskon', 'Pajak (% / Rp)', 'Total'])
    rows.push(...itemRows(doc))
    rows.push([])
  }
  for (const [label, value] of doc.totals || []) rows.push(['', '', '', '', '', '', label, value])
  if (doc.notes) rows.push([], ['Catatan', doc.notes])
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  sheet['!cols'] = [{ wch: 14 }, { wch: 46 }, { wch: 10 }, { wch: 10 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 18 }]
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, doc.title.slice(0, 30))
  const out = XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
  return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

async function buildPdf(doc: ExportDocument): Promise<Blob> {
  const pdfModule = (await import('pdfmake/build/pdfmake')) as { default?: unknown }
  const pdfMake = (pdfModule.default ?? pdfModule) as {
    createPdf: (definition: unknown, layouts?: unknown, fonts?: unknown, vfs?: unknown) => { getBlob: (cb: (blob: Blob) => void) => void }
  }
  const [normal, bold, logo] = await Promise.all([fetchBytes(`fonts/${FONT_FILES.normal}`), fetchBytes(`fonts/${FONT_FILES.bold}`), fetchBytes(LOGO_PATH)])
  if (!normal || !bold) throw new Error('File font untuk PDF tidak dapat diakses.')
  const vfs: Record<string, string> = { [FONT_FILES.normal]: toBase64(normal), [FONT_FILES.bold]: toBase64(bold) }
  const images: Record<string, string> = logo ? { logo: `data:image/png;base64,${toBase64(logo)}` } : {}

  const header = {
    columns: [
      ...(logo ? [{ image: 'logo', width: 44 }] : []),
      { stack: [{ text: COMPANY_NAME, bold: true, fontSize: 16 }, { text: doc.title, fontSize: 12, color: '#475569' }], margin: [10, 4, 0, 0] },
      { stack: [{ text: doc.number, bold: true, alignment: 'right' }, { text: doc.directionLabel, alignment: 'right', color: '#475569' }], margin: [0, 4, 0, 0] },
    ],
    margin: [0, 0, 0, 10],
  }
  const info = {
    table: {
      widths: [110, '*'],
      body: [[doc.partyLabel, doc.party], ['Tanggal', formatIdDate(doc.date)], ...doc.meta],
    },
    layout: 'noBorders',
    margin: [0, 0, 0, 10],
  }
  const content: unknown[] = [header, { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 1 }], margin: [0, 0, 0, 10] }, info]
  if (doc.items?.length) {
    content.push({
      table: {
        headerRows: 1,
        widths: [22, '*', 38, 40, 70, 55, 36, 78],
        body: [
          ['No', 'Deskripsi', 'Jml', 'Sat.', 'Harga', 'Diskon', 'Pajak', 'Total'].map((text) => ({ text, bold: true, fillColor: '#F1F5F9' })),
          ...itemRows(doc).map((row) => row.map((cell, index) => ({ text: index >= 4 && index !== 6 ? money(cell as number) : String(cell), alignment: index >= 4 ? 'right' : 'left' }))),
        ],
      },
      fontSize: 9,
      margin: [0, 0, 0, 8],
    })
  }
  if (doc.totals?.length) {
    content.push({
      table: { widths: ['*', 130], body: doc.totals.map(([label, value]) => [{ text: label, alignment: 'right', bold: true }, { text: value, alignment: 'right' }]) },
      layout: 'noBorders',
    })
  }
  if (doc.notes) content.push({ text: `Catatan: ${doc.notes}`, margin: [0, 12, 0, 0], fontSize: 10 })

  const definition = { pageSize: 'A4', pageMargins: [40, 40, 40, 40], images, defaultStyle: { font: 'Carlito', fontSize: 11 }, content }
  const fontMap = { Carlito: { normal: FONT_FILES.normal, bold: FONT_FILES.bold, italics: FONT_FILES.normal, bolditalics: FONT_FILES.bold } }
  return new Promise<Blob>((resolve, reject) => {
    try {
      pdfMake.createPdf(definition, undefined, fontMap, vfs).getBlob(resolve)
    } catch (error) {
      reject(error)
    }
  })
}

async function buildDocx(doc: ExportDocument): Promise<Blob> {
  const docx = await import('docx')
  const { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType, AlignmentType, ImageRun } = docx
  const logo = await fetchBytes(LOGO_PATH)
  const cell = (text: string, options: { bold?: boolean; right?: boolean } = {}) =>
    new TableCell({ children: [new Paragraph({ alignment: options.right ? AlignmentType.RIGHT : AlignmentType.LEFT, children: [new TextRun({ text, bold: options.bold, font: 'Carlito' })] })] })
  const kv = (label: string, value: string) => new TableRow({ children: [cell(label, { bold: true }), cell(value)] })

  const children: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = []
  if (logo) children.push(new Paragraph({ children: [new ImageRun({ type: 'png', data: logo, transformation: { width: 48, height: 48 } })] }))
  children.push(
    new Paragraph({ children: [new TextRun({ text: COMPANY_NAME, bold: true, size: 32, font: 'Carlito' })] }),
    new Paragraph({ children: [new TextRun({ text: `${doc.title} · ${doc.number} (${doc.directionLabel})`, size: 24, font: 'Carlito' })], spacing: { after: 200 } }),
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [kv(doc.partyLabel, doc.party), kv('Tanggal', formatIdDate(doc.date)), ...doc.meta.map(([label, value]) => kv(label, value))],
    }),
    new Paragraph({ text: '' }),
  )
  if (doc.items?.length) {
    const head = ['No', 'Deskripsi', 'Jumlah', 'Satuan', 'Harga', 'Diskon', 'Pajak', 'Total']
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({ tableHeader: true, children: head.map((text) => cell(text, { bold: true })) }),
          ...itemRows(doc).map((row) => new TableRow({ children: row.map((value, index) => cell(index >= 4 && index !== 6 ? money(value as number) : String(value), { right: index >= 4 })) })),
        ],
      }),
      new Paragraph({ text: '' }),
    )
  }
  for (const [label, value] of doc.totals || []) {
    children.push(new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `${label}: `, bold: true, font: 'Carlito' }), new TextRun({ text: value, font: 'Carlito' })] }))
  }
  if (doc.notes) children.push(new Paragraph({ spacing: { before: 200 }, children: [new TextRun({ text: `Catatan: ${doc.notes}`, font: 'Carlito' })] }))
  const document = new Document({ sections: [{ children }] })
  return Packer.toBlob(document)
}

export async function exportDocument(doc: ExportDocument, format: ExportFormat) {
  const blob = format === 'pdf' ? await buildPdf(doc) : format === 'docx' ? await buildDocx(doc) : await buildXlsx(doc)
  download(blob, `${safeName(doc.title)}_${safeName(doc.number)}.${format}`)
}
