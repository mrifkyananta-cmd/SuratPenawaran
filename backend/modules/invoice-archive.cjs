const path = require('node:path')
const fs = require('node:fs/promises')
const crypto = require('node:crypto')
const PdfPrinter = require('pdfmake')
const { retentionDate } = require('./documents.cjs')
const uploads = path.join(__dirname, '..', 'uploads')
const publicDir = path.join(__dirname, '..', '..', 'public')
const money = value => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value))
const date = value => new Date(value).toLocaleDateString('id-ID', { timeZone: 'UTC' })

async function prepareInvoiceArchive(invoice, actor) {
  const normal = path.join(publicDir, 'fonts', 'Carlito-Regular.ttf')
  const bold = path.join(publicDir, 'fonts', 'Carlito-Bold.ttf')
  const printer = new PdfPrinter({ Carlito: { normal, bold, italics: normal, bolditalics: bold } })
  const direction = invoice.direction === 'IN' ? 'Invoice In' : 'Invoice Out'
  const meta = [[invoice.direction === 'IN' ? 'Pemasok' : 'Pelanggan', invoice.customerName], ['Tanggal', date(invoice.issueDate)], ['Jatuh tempo', date(invoice.dueDate)], ['Status', 'Issued']]
  const rows = invoice.items.map((item, index) => [String(index + 1), item.description, String(item.quantity), item.unit, money(item.unitPrice), money(item.discount), Number(item.taxRate) === 0 && Number(item.taxAmount) > 0 ? money(item.taxAmount) : `${item.taxRate}%`, money(item.total)])
  const definition = {
    pageSize: 'A4', pageMargins: [40, 40, 40, 40], defaultStyle: { font: 'Carlito', fontSize: 11 },
    content: [
      { columns: [{ image: path.join(publicDir, 'favicon', 'logo.png'), width: 44 }, { stack: [{ text: 'PT Luma', bold: true, fontSize: 16 }, { text: 'INVOICE', fontSize: 12 }], margin: [10, 4, 0, 0] }, { stack: [{ text: invoice.number, bold: true }, direction], alignment: 'right' }], margin: [0, 0, 0, 10] },
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 1 }], margin: [0, 0, 0, 10] },
      { table: { widths: [110, '*'], body: meta }, layout: 'noBorders', margin: [0, 0, 0, 10] },
      { table: { headerRows: 1, widths: [22, '*', 38, 40, 70, 55, 36, 78], body: [['No', 'Deskripsi', 'Jml', 'Sat.', 'Harga', 'Diskon', 'Pajak', 'Total'].map(text => ({ text, bold: true, fillColor: '#F1F5F9' })), ...rows] }, fontSize: 9 },
      { table: { widths: ['*', 130], body: [['Subtotal', money(invoice.subtotal)], ['Pajak', money(invoice.taxAmount)], ['Total', money(invoice.total)]].map(([label, value]) => [{ text: label, alignment: 'right', bold: true }, { text: value, alignment: 'right' }]) }, layout: 'noBorders' },
      ...(invoice.notes ? [{ text: `Catatan: ${invoice.notes}`, margin: [0, 12, 0, 0], fontSize: 10 }] : []),
    ],
  }
  const buffer = await new Promise((resolve, reject) => {
    const stream = printer.createPdfKitDocument(definition)
    const chunks = []
    stream.on('data', chunk => chunks.push(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(Buffer.concat(chunks)))
    stream.end()
  })
  const filename = `${crypto.randomUUID()}.pdf`
  const filePath = path.join(uploads, filename)
  await fs.mkdir(uploads, { recursive: true })
  await fs.writeFile(filePath, buffer, { flag: 'wx' })
  return {
    filePath,
    data: {
      category: 'INVOICE', direction: invoice.direction, title: `Invoice ${invoice.number} (arsip terbit)`, number: invoice.number,
      partyName: invoice.customerName, documentDate: invoice.issueDate, status: 'Terbit', invoiceId: invoice.id,
      systemManaged: true, searchText: [invoice.number, invoice.customerName, invoice.notes || '', ...invoice.items.map(item => item.description)].join('\n'),
      originalName: `INVOICE_${invoice.number.replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`, filename, mimeType: 'application/pdf', size: buffer.length,
      url: `/uploads/${filename}`, uploadedBy: actor, retainUntil: await retentionDate('INVOICE', invoice.issueDate), tags: ['arsip-terbit'],
    },
  }
}
module.exports = { prepareInvoiceArchive }
