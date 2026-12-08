// Extract searchable text without executing document content. Scans/images need OCR.
async function extractText(file) {
  const limit = 250000
  try {
    if (file.mimetype === 'application/pdf') {
      const pdfjs = require('pdfjs-dist/legacy/build/pdf.js')
      const pdf = await pdfjs.getDocument({ data: new Uint8Array(file.buffer), isEvalSupported: false, disableFontFace: true }).promise
      try {
        let text = ''
        for (let page = 1; page <= Math.min(pdf.numPages, 200) && text.length < limit; page++) {
          const content = await (await pdf.getPage(page)).getTextContent()
          text += content.items.map(item => item.str || '').join(' ') + '\n'
        }
        return text.slice(0, limit)
      } finally { await pdf.destroy() }
    }
    if (file.mimetype.includes('wordprocessingml')) {
      const zip = await require('jszip').loadAsync(file.buffer)
      const entry = zip.file('word/document.xml')
      if (!entry || entry._data.uncompressedSize > 5 * 1024 * 1024) return ''
      return (await entry.async('string')).replace(/<\/w:p>/g, '\n').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').slice(0, limit)
    }
    if (file.mimetype.includes('spreadsheetml')) {
      const XLSX = require('xlsx')
      const book = XLSX.read(file.buffer, { type: 'buffer', sheetRows: 1000 })
      return book.SheetNames.slice(0, 20).map(name => XLSX.utils.sheet_to_csv(book.Sheets[name])).join('\n').slice(0, limit)
    }
  } catch { /* Unsupported/corrupt text does not prevent storing an otherwise allowed file. */ }
  return ''
}
module.exports = { extractText }
