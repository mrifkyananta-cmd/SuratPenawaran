import JSZip from 'jszip'
import {
  calculateTotals,
  getPrintedItems,
  type QuotationData,
  type QuotationItem,
} from './quotationShared'
import { readTemplateBytes } from './templateSource'
import { countLines } from './textMetrics'
import { COLUMN_WIDTHS_PT, TABLE_WIDTH_PT } from './documentLayout'
import {
  getIntroduction,
  getTermRows,
  loadTemplateModel,
  validityText,
} from './templateModel'

export type { QuotationData, QuotationItem }

const SHEET_NS =
  'http://schemas.openxmlformats.org/spreadsheetml/2006/main'

function parseXml(source: string): XMLDocument {
  const xml = new DOMParser().parseFromString(source, 'application/xml')
  if (xml.getElementsByTagName('parsererror').length) {
    throw new Error('Template Excel tidak dapat dibaca.')
  }
  return xml
}

/** Mengubah logo hasil pemilih file (data URL) ke byte PNG untuk template Excel. */
function dataUrlToBytes(dataUrl: string): Uint8Array {
  const commaIndex = dataUrl.indexOf(',')
  if (commaIndex < 0 || !dataUrl.slice(0, commaIndex).includes('base64')) {
    throw new Error('Format logo tidak valid.')
  }
  const binary = atob(dataUrl.slice(commaIndex + 1))
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

function xmlElement(xml: XMLDocument, name: string): Element {
  return xml.createElementNS(SHEET_NS, name)
}

function cell(xml: XMLDocument, address: string): Element {
  const cells = xml.getElementsByTagNameNS(SHEET_NS, 'c')
  for (const candidate of Array.from(cells)) {
    if (candidate.getAttribute('r') === address) return candidate
  }
  throw new Error(`Sel ${address} tidak ditemukan di template.`)
}

function clearCell(target: Element): void {
  for (const child of Array.from(target.children)) {
    if (['v', 'f', 'is'].includes(child.localName)) {
      target.removeChild(child)
    }
  }
}

function setText(
  xml: XMLDocument,
  address: string,
  value: string,
): void {
  const target = cell(xml, address)
  clearCell(target)
  target.setAttribute('t', 'inlineStr')

  const inline = xmlElement(xml, 'is')
  const text = xmlElement(xml, 't')
  text.setAttributeNS(
    'http://www.w3.org/XML/1998/namespace',
    'xml:space',
    'preserve',
  )
  text.textContent = value
  inline.appendChild(text)
  target.appendChild(inline)
}

function setNumber(
  xml: XMLDocument,
  address: string,
  value: number,
  formula?: string,
): void {
  if (!Number.isFinite(value)) {
    throw new Error(`Angka untuk ${address} tidak valid.`)
  }

  const target = cell(xml, address)
  clearCell(target)
  target.setAttribute('t', 'n')

  if (formula) {
    const expression = xmlElement(xml, 'f')
    expression.textContent = formula
    target.appendChild(expression)
  }

  const cached = xmlElement(xml, 'v')
  cached.textContent = String(value)
  target.appendChild(cached)
}

/** Lebar teks deskripsi dan paragraf pembuka, dikurangi padding sel. */
const DESCRIPTION_WIDTH_PT = COLUMN_WIDTHS_PT[1] - 4
const INTRODUCTION_WIDTH_PT = TABLE_WIDTH_PT - 4
const TEXT_SIZE_PT = 12
const LINE_HEIGHT = 15.5

/** Batas tinggi baris Excel adalah 409 pt. */
const MAX_LINES = 26

/** Gandakan gaya sel dengan perataan atas dan opsi pembungkus teks. */
function alignedStyle(
  styles: XMLDocument,
  base: number,
  wrapText: boolean,
  cache: Map<string, number>,
): number {
  const key = `${base}:${wrapText}`
  const known = cache.get(key)
  if (known !== undefined) return known

  const cellXfs = styles.getElementsByTagNameNS(
    SHEET_NS,
    'cellXfs',
  )[0]

  if (!cellXfs) {
    throw new Error('Daftar gaya template Excel tidak lengkap.')
  }

  const formats = Array.from(cellXfs.children)
  const source = formats[base]

  if (!source) {
    throw new Error('Gaya sel template Excel tidak ditemukan.')
  }

  const clone = source.cloneNode(true) as Element
  clone.setAttribute('applyAlignment', '1')

  let alignment = Array.from(clone.children).find(
    (child) => child.localName === 'alignment',
  )

  if (!alignment) {
    alignment = xmlElement(styles, 'alignment')
    clone.appendChild(alignment)
  }

  alignment.setAttribute('vertical', 'top')

  if (wrapText) {
    alignment.setAttribute('wrapText', '1')
  }

  cellXfs.appendChild(clone)
  cellXfs.setAttribute('count', String(formats.length + 1))
  cache.set(key, formats.length)

  return formats.length
}

function applyStyle(
  xml: XMLDocument,
  styles: XMLDocument,
  address: string,
  wrapText: boolean,
  cache: Map<string, number>,
): void {
  const target = cell(xml, address)
  const base = Number(target.getAttribute('s') ?? 0)

  target.setAttribute(
    's',
    String(alignedStyle(styles, base, wrapText, cache)),
  )
}

function setRowLines(
  xml: XMLDocument,
  rowNumber: number,
  lines: number,
): void {
  const rows = xml.getElementsByTagNameNS(SHEET_NS, 'row')
  const target = Array.from(rows).find(
    (row) => row.getAttribute('r') === String(rowNumber),
  )

  if (!target) {
    throw new Error(`Baris ${rowNumber} tidak ditemukan di template.`)
  }

  target.setAttribute(
    'ht',
    String(Math.min(Math.max(lines, 1), MAX_LINES) * LINE_HEIGHT),
  )
  target.setAttribute('customHeight', '1')
}

function mergeCells(xml: XMLDocument, range: string): void {
  let container = xml.getElementsByTagNameNS(
    SHEET_NS,
    'mergeCells',
  )[0]

  if (!container) {
    container = xmlElement(xml, 'mergeCells')
    const sheetData = xml.getElementsByTagNameNS(
      SHEET_NS,
      'sheetData',
    )[0]
    sheetData.parentNode?.insertBefore(
      container,
      sheetData.nextSibling,
    )
  }

  const exists = Array.from(container.children).some(
    (node) => node.getAttribute('ref') === range,
  )

  if (!exists) {
    const merge = xmlElement(xml, 'mergeCell')
    merge.setAttribute('ref', range)
    container.appendChild(merge)
  }

  container.setAttribute('count', String(container.children.length))
}

const FIRST_ITEM_ROW = 13
/** Baris rincian terakhir pada template. */
const TEMPLATE_LAST_ITEM_ROW = 14

function rowElements(xml: XMLDocument): Element[] {
  return Array.from(xml.getElementsByTagNameNS(SHEET_NS, 'row'))
}

function findRow(xml: XMLDocument, rowNumber: number): Element {
  const target = rowElements(xml).find(
    (row) => row.getAttribute('r') === String(rowNumber),
  )

  if (!target) {
    throw new Error(`Baris ${rowNumber} tidak ditemukan di template.`)
  }

  return target
}

/** Pindahkan baris dan alamat semua selnya ke nomor baris baru. */
function renumberRow(row: Element, newNumber: number): void {
  row.setAttribute('r', String(newNumber))

  for (const cellElement of Array.from(row.children)) {
    const address = cellElement.getAttribute('r')

    if (address) {
      cellElement.setAttribute(
        'r',
        address.replace(/\d+$/, String(newNumber)),
      )
    }
  }
}

/**
 * Sesuaikan jumlah baris rincian dengan jumlah produk.
 * Template awal mempunyai dua baris rincian, yaitu baris 13 dan 14.
 */
function resizeItemRows(xml: XMLDocument, count: number): number {
  const delta =
    count - (TEMPLATE_LAST_ITEM_ROW - FIRST_ITEM_ROW + 1)

  const middleRow = findRow(xml, FIRST_ITEM_ROW)
  const lastRow = findRow(xml, TEMPLATE_LAST_ITEM_ROW)
  const middleTemplate = middleRow.cloneNode(true) as Element
  const lastTemplate = lastRow.cloneNode(true) as Element
  const parent = middleRow.parentNode as Element

  parent.removeChild(middleRow)
  parent.removeChild(lastRow)

  // Geser baris di bawah rincian.
  for (const row of rowElements(xml)) {
    const number = Number(row.getAttribute('r'))

    if (number > TEMPLATE_LAST_ITEM_ROW) {
      renumberRow(row, number + delta)
    }
  }

  // Sisipkan baris rincian sesuai jumlah produk.
  const anchor =
    rowElements(xml).find(
      (row) => Number(row.getAttribute('r')) > FIRST_ITEM_ROW,
    ) ?? null

  for (let index = 0; index < count; index++) {
    const template =
      index === count - 1 ? lastTemplate : middleTemplate
    const row = template.cloneNode(true) as Element

    renumberRow(row, FIRST_ITEM_ROW + index)
    parent.insertBefore(row, anchor)
  }

  return delta
}

/** Perbarui metadata lembar kerja setelah baris bergeser. */
function updateSheetMetadata(
  xml: XMLDocument,
  delta: number,
): void {
  const dimension = xml.getElementsByTagNameNS(
    SHEET_NS,
    'dimension',
  )[0]
  const ref = dimension?.getAttribute('ref')

  if (dimension && ref) {
    dimension.setAttribute(
      'ref',
      ref.replace(/(\d+)$/, (last) =>
        String(Number(last) + delta),
      ),
    )
  }

  // Buka lembar kerja dari bagian atas.
  const view = xml.getElementsByTagNameNS(
    SHEET_NS,
    'sheetView',
  )[0]
  view?.removeAttribute('topLeftCell')

  const selection = xml.getElementsByTagNameNS(
    SHEET_NS,
    'selection',
  )[0]

  selection?.setAttribute('activeCell', 'A1')
  selection?.setAttribute('sqref', 'A1')
}

/** Hapus calcChain lama karena referensi rumus dapat berubah. */
async function dropCalcChain(zip: JSZip): Promise<void> {
  zip.remove('xl/calcChain.xml')

  const types = zip.file('[Content_Types].xml')

  if (types) {
    const source = await types.async('string')

    zip.file(
      '[Content_Types].xml',
      source.replace(
        /<Override\b[^>]*calcChain[^>]*\/>/g,
        '',
      ),
    )
  }

  const rels = zip.file('xl/_rels/workbook.xml.rels')

  if (rels) {
    const source = await rels.async('string')

    zip.file(
      'xl/_rels/workbook.xml.rels',
      source.replace(
        /<Relationship\b[^>]*calcChain[^>]*\/>/g,
        '',
      ),
    )
  }
}

/**
 * Logo template hanya berupa gambar header cetak (VML) yang tidak tampil di
 * banyak aplikasi/tampilan Excel. Pindahkan menjadi gambar nyata di lembar
 * kerja (kiri atas) supaya logo selalu terlihat.
 */
async function embedLogoInSheet(
  zip: JSZip,
  xml: XMLDocument,
): Promise<void> {
  const mediaName = Object.keys(zip.files).find((name) =>
    /^xl\/media\/[^/]+\.png$/i.test(name),
  )
  const relsFile = zip.file('xl/worksheets/_rels/sheet1.xml.rels')
  const typesFile = zip.file('[Content_Types].xml')
  const legacy = xml.getElementsByTagNameNS(SHEET_NS, 'legacyDrawingHF')[0]

  if (!mediaName || !relsFile || !typesFile || !legacy) return

  const relId = legacy.getAttribute('r:id')
  if (!relId) return

  // Ganti referensi VML header menjadi referensi drawing.
  const drawingEl = xml.createElementNS(SHEET_NS, 'drawing')
  drawingEl.setAttributeNS(
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'r:id',
    relId,
  )
  legacy.parentNode?.replaceChild(drawingEl, legacy)

  // Hilangkan gambar header (&G) agar logo tidak dobel saat dicetak.
  const oddHeader = xml.getElementsByTagNameNS(SHEET_NS, 'oddHeader')[0]
  if (oddHeader?.textContent) {
    oddHeader.textContent = oddHeader.textContent.replace('&L&G', '&L')
  }

  // Beri ruang pada baris 1 untuk logo (sebelumnya hanya garis tipis).
  const firstRow = rowElements(xml).find(
    (row) => Number(row.getAttribute('r')) === 1,
  )
  firstRow?.setAttribute('ht', '58')
  firstRow?.setAttribute('customHeight', '1')

  const rels = await relsFile.async('string')
  zip.file(
    'xl/worksheets/_rels/sheet1.xml.rels',
    rels.replace(
      /(<Relationship\b[^>]*Id="[^"]*"[^>]*)Type="[^"]*vmlDrawing"([^>]*)Target="[^"]*"/,
      (_m, before: string, after: string) =>
        `${before}Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing"${after}Target="../drawings/drawing1.xml"`,
    ),
  )

  zip.remove('xl/drawings/vmlDrawing1.vml')
  zip.remove('xl/drawings/_rels/vmlDrawing1.vml.rels')

  const imageTarget = `../media/${mediaName.split('/').pop()}`

  zip.file(
    'xl/drawings/_rels/drawing1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${imageTarget}"/></Relationships>`,
  )

  // Ukuran logo mengikuti template: 67,5 x 56,5 pt (12700 EMU per pt).
  zip.file(
    'xl/drawings/drawing1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>38100</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="857250" cy="717550"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo Perusahaan"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="857250" cy="717550"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`,
  )

  const types = await typesFile.async('string')
  if (!types.includes('/xl/drawings/drawing1.xml')) {
    zip.file(
      '[Content_Types].xml',
      types.replace(
        '</Types>',
        '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>',
      ),
    )
  }
}

/** Isi template Excel bawaan; gaya, logo, dan syarat tetap dari template. */
export async function createQuotationExcel(
  data: QuotationData & { ppnAmount?: number },
): Promise<Blob> {
  const items = getPrintedItems(data)

  if (items.length === 0) {
    throw new Error('Isi minimal satu produk di tabel rincian.')
  }

  const [templateBytes, model] = await Promise.all([
    readTemplateBytes(),
    loadTemplateModel(),
  ])

  let zip: JSZip

  try {
    zip = await JSZip.loadAsync(templateBytes)
  } catch {
    throw new Error('File template Excel tidak valid.')
  }

  // Gambar dari formulir selalu dikonversi menjadi PNG. Menimpa media logo
  // bawaan mempertahankan seluruh tata letak workbook/template.
  if (data.logoImage) {
    const mediaName = Object.keys(zip.files).find((name) => /^xl\/media\/[^/]+\.png$/i.test(name))
    if (mediaName) zip.file(mediaName, dataUrlToBytes(data.logoImage))
  }

  const sheetFile = zip.file('xl/worksheets/sheet1.xml')
  const workbookFile = zip.file('xl/workbook.xml')
  const stylesFile = zip.file('xl/styles.xml')

  if (!sheetFile || !workbookFile || !stylesFile) {
    throw new Error('Isi template Excel tidak lengkap.')
  }

  const xml = parseXml(await sheetFile.async('string'))
  const styles = parseXml(await stylesFile.async('string'))
  const styleCache = new Map<string, number>()

  // Bagian atas surat.
  setText(xml, 'A3', data.recipient ?? '')
  setText(xml, 'A4', data.address ?? '')
  setText(xml, 'A5', data.city ?? '')
  setText(xml, 'F2', `: ${data.date ?? ''}`)
  setText(xml, 'F3', `: ${data.number ?? ''}`)
  setText(xml, 'F4', validityText(data, model))

  // Paragraf pembuka.
  const introduction = getIntroduction(data, model)

  setText(xml, 'A9', introduction)
  mergeCells(xml, 'A9:F9')
  applyStyle(xml, styles, 'A9', true, styleCache)

  setRowLines(
    xml,
    9,
    countLines(
      introduction,
      TEXT_SIZE_PT,
      INTRODUCTION_WIDTH_PT,
    ),
  )

  // Buat baris rincian sebanyak jumlah produk.
  const delta = resizeItemRows(xml, items.length)
  const lastItemRow = FIRST_ITEM_ROW + items.length - 1
  const totalRow = 15 + delta
  const taxRow = 16 + delta
  const grandRow = 17 + delta

  items.forEach((item: QuotationItem, index) => {
    const row = FIRST_ITEM_ROW + index
    const amount = item.quantity * item.unitPrice

    setNumber(xml, `A${row}`, index + 1)
    setText(xml, `B${row}`, item.description ?? '')
    setNumber(xml, `C${row}`, item.quantity)
    setText(xml, `D${row}`, item.unit ?? '')
    setNumber(xml, `E${row}`, item.unitPrice)
    setNumber(
      xml,
      `F${row}`,
      amount,
      `C${row}*E${row}`,
    )

    // Bungkus teks deskripsi dan sesuaikan tinggi baris.
    const lines = countLines(
      item.description ?? '',
      TEXT_SIZE_PT,
      DESCRIPTION_WIDTH_PT,
    )

    if (lines > 1) {
      applyStyle(xml, styles, `B${row}`, true, styleCache)

      for (const column of ['A', 'C', 'D', 'E', 'F']) {
        applyStyle(
          xml,
          styles,
          `${column}${row}`,
          false,
          styleCache,
        )
      }

      setRowLines(xml, row, lines)
    }
  })

  const { subtotal, tax, grandTotal } = calculateTotals(items, data)

  setNumber(
    xml,
    `F${totalRow}`,
    subtotal,
    `SUM(F${FIRST_ITEM_ROW}:F${lastItemRow})`,
  )

  // PPN manual: tidak memakai rumus persentase tetap.
  setNumber(xml, `F${taxRow}`, tax)

  setNumber(
    xml,
    `F${grandRow}`,
    grandTotal,
    `SUM(F${totalRow}:F${taxRow})`,
  )

  // Term and Condition / Persyaratan (opsional: dapat diisi atau dikosongkan).
  const termRows = getTermRows(data, model)
  if (termRows.length === 0) {
    setText(xml, `A${20 + delta}`, '')
    for (let i = 0; i < 4; i += 1) {
      setText(xml, `A${21 + i + delta}`, '')
      setText(xml, `B${21 + i + delta}`, '')
    }
  } else if (data.termsText !== undefined) {
    setText(xml, `A${20 + delta}`, model.termsTitle || 'Term and Condition')
    for (let i = 0; i < 4; i += 1) {
      const r = 21 + i + delta
      if (i < 3) {
        const entry = termRows[i]
        setText(xml, `A${r}`, entry?.no ?? '')
        setText(xml, `B${r}`, entry?.text ?? '')
      } else {
        const remaining = termRows.slice(3)
        if (remaining.length === 0) {
          setText(xml, `A${r}`, '')
          setText(xml, `B${r}`, '')
        } else if (remaining.length === 1) {
          setText(xml, `A${r}`, remaining[0].no)
          setText(xml, `B${r}`, remaining[0].text)
        } else {
          setText(xml, `A${r}`, remaining[0].no)
          setText(
            xml,
            `B${r}`,
            [remaining[0].text, ...remaining.slice(1).map((t) => `${t.no} ${t.text}`)].join(' | '),
          )
        }
      }
    }
  }

  // Informasi perusahaan dan penandatangan.
  setText(xml, `A${29 + delta}`, data.senderCompany ?? '')
  setText(xml, `A${36 + delta}`, data.signer ?? '')
  setText(xml, `A${37 + delta}`, data.position ?? '')
  setText(xml, `A${39 + delta}`, data.email ?? '')
  setText(xml, `A${40 + delta}`, data.phone ?? '')

  updateSheetMetadata(xml, delta)
  await embedLogoInSheet(zip, xml)

  zip.file(
    'xl/worksheets/sheet1.xml',
    new XMLSerializer().serializeToString(xml),
  )

  zip.file(
    'xl/styles.xml',
    new XMLSerializer().serializeToString(styles),
  )

  await dropCalcChain(zip)

  const workbook = parseXml(await workbookFile.async('string'))

  let calculation = workbook.getElementsByTagNameNS(
    SHEET_NS,
    'calcPr',
  )[0]

  if (!calculation) {
    calculation = xmlElement(workbook, 'calcPr')
    workbook.documentElement.appendChild(calculation)
  }

  calculation.setAttribute('fullCalcOnLoad', '1')
  calculation.setAttribute('forceFullCalc', '1')

  zip.file(
    'xl/workbook.xml',
    new XMLSerializer().serializeToString(workbook),
  )

  return zip.generateAsync({
    type: 'blob',
    mimeType:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

