export type QuotationItem = {

  id:string

  description:string

  quantity:number

  unit:string

  unitPrice:number

  discount?:number

  taxRate?:number

}



export type TaxMode =
'percent'
|
'manual'



export type QuotationData = {


recipient:string

address:string

city:string


date:string

number:string

validityDays:string


senderCompany:string

introduction:string


signer:string

position:string

email:string

phone:string


items:QuotationItem[]



taxEnabled?:boolean

taxMode?:TaxMode

taxRate?:number

taxManualAmount?:number



signatureImage?:string

stampImage?:string

/** Logo khusus untuk surat ini. Kosong berarti memakai logo bawaan template. */
logoImage?:string

termsEnabled?:boolean

termsText?:string

/** Keterangan tambahan dari vendor untuk Quotation In */
info?:string

}



export type ExportFormat =
'xlsx'
|
'pdf'
|
'docx'



export const MAX_ITEMS = 50

export const MAX_INTRODUCTION_LENGTH = 1500

export const MAX_ITEM_DESCRIPTION_LENGTH = 600

export const MAX_TERMS_LENGTH = 2000

export const DEFAULT_TERMS_LINES = [
  'The Price above include VAT/PPN and any other government tax;',
  'Payment Term : 100% after PO/SPK',
  'The Purchase Order (PO) cannot be canceled, good delivered is non-returnable and customer payment is non- refundable;',
]

export const DEFAULT_TERMS_TEXT = DEFAULT_TERMS_LINES.join('\n')

const TERMS_META_REGEX = /<!--LUMA_TERMS:([\s\S]*?)-->\s*$/

export function parseQuotationNotes(rawNotes: string | null | undefined): {
  internalNotes: string
  termsEnabled: boolean
  termsText: string
} {
  const raw = rawNotes ?? ''
  const match = TERMS_META_REGEX.exec(raw)
  if (!match) {
    return {
      internalNotes: raw,
      termsEnabled: true,
      termsText: DEFAULT_TERMS_TEXT,
    }
  }
  const internalNotes = raw.slice(0, match.index).trimEnd()
  try {
    const parsed = JSON.parse(match[1]) as { enabled?: boolean; text?: string }
    const termsText = typeof parsed.text === 'string' ? parsed.text : DEFAULT_TERMS_TEXT
    const termsEnabled = parsed.enabled !== false && termsText.trim().length > 0
    return {
      internalNotes,
      termsEnabled,
      termsText,
    }
  } catch {
    return {
      internalNotes,
      termsEnabled: true,
      termsText: DEFAULT_TERMS_TEXT,
    }
  }
}

export function serializeQuotationNotes(params: {
  internalNotes?: string | null
  termsEnabled?: boolean
  termsText?: string
}): string {
  const cleanInternal = (params.internalNotes ?? '').replace(TERMS_META_REGEX, '').trim()
  const text = typeof params.termsText === 'string' ? params.termsText : DEFAULT_TERMS_TEXT
  const enabled = params.termsEnabled !== false && text.trim().length > 0
  const meta = `<!--LUMA_TERMS:${JSON.stringify({ enabled, text: enabled ? text : '' })}-->`
  return cleanInternal ? `${cleanInternal}\n${meta}` : meta
}



export const TAX_RATE = 11



export const rupiahFormatter =
new Intl.NumberFormat(
'id-ID',
{
style:'currency',
currency:'IDR',
maximumFractionDigits:0
}
)



export function calculateItemLine(item: Pick<QuotationItem, 'quantity' | 'unitPrice' | 'discount' | 'taxRate'>, taxEnabled = true) {
  const qty = Math.max(0, Number(item.quantity) || 0)
  const price = Math.max(0, Number(item.unitPrice) || 0)
  const discount = Math.max(0, Number(item.discount) || 0)
  const base = Math.max(0, qty * price - discount)
  const rate = taxEnabled ? Math.max(0, Number(item.taxRate) || 0) : 0
  const tax = base * (rate / 100)
  return {
    base,
    tax,
    total: base + tax,
  }
}

export function calculateTotals(
  items: QuotationItem[],
  data?: Pick<QuotationData, 'taxEnabled' | 'taxMode' | 'taxRate' | 'taxManualAmount'>,
) {
  const taxEnabled = data?.taxEnabled !== false
  const subtotal = items.reduce((sum, item) => sum + calculateItemLine(item, taxEnabled).base, 0)
  const hasItemTax = items.some((item) => (Number(item.taxRate) || 0) > 0)

  let tax = 0
  if (taxEnabled) {
    if (hasItemTax) {
      tax = items.reduce((sum, item) => sum + calculateItemLine(item, true).tax, 0)
    } else if (data?.taxMode === 'manual') {
      tax = Math.max(0, Number(data.taxManualAmount) || 0)
    } else {
      tax = subtotal * (Math.max(0, Number(data?.taxRate ?? TAX_RATE)) / 100)
    }
  }

  return {
    subtotal,
    tax,
    grandTotal: subtotal + tax,
  }
}





let itemCounter=1


export function createEmptyItem():QuotationItem{


return{

id:
`item-${itemCounter++}`,

description:"",

quantity:1,

unit:"pcs",

unitPrice:0

}


}





export function getPrintedItems(
data:QuotationData
){

return data.items.filter(
item =>
item.description.trim() !== ''
)

}





export function validateQuotation(
  data: QuotationData,
) {
  if (
    !data.recipient ||
    !data.number ||
    !data.date ||
    !data.senderCompany
  ) {
    return 'Data surat belum lengkap'
  }

  if (getPrintedItems(data).length === 0) {
    return 'Minimal satu produk harus diisi'
  }

  if (
    (data.taxRate !== undefined && (!Number.isFinite(Number(data.taxRate)) || Number(data.taxRate) < 0)) ||
    (data.taxManualAmount !== undefined && (!Number.isFinite(Number(data.taxManualAmount)) || Number(data.taxManualAmount) < 0))
  ) {
    return 'Nilai pajak tidak boleh negatif'
  }

  for (let i = 0; i < data.items.length; i++) {
    const item = data.items[i]
    const qty = Number(item.quantity)
    const price = Number(item.unitPrice)
    const discount = Number(item.discount ?? 0)
    const taxRate = Number(item.taxRate ?? 0)
    if (!Number.isFinite(qty) || qty < 0 || !Number.isFinite(price) || price < 0 || !Number.isFinite(discount) || discount < 0 || !Number.isFinite(taxRate) || taxRate < 0) {
      return `Nilai angka pada item ${i + 1} tidak boleh negatif (minimal 0)`
    }
    if (discount > qty * price) {
      return `Diskon pada item ${i + 1} tidak boleh melebihi nilai item`
    }
  }

  return ''
}





export function quotationFileName(
  data: QuotationData,
  format: ExportFormat,
) {

  const recipient =
    data.recipient
      ? data.recipient
          .trim()
          .replace(/[^a-zA-Z0-9]/g, '-')
          .toLowerCase()
      : 'tanpa-nama'


  const number =
    data.number
      ? data.number
          .trim()
          .replace(/[^a-zA-Z0-9]/g, '-')
      : 'tanpa-nomor'


  return `Surat-Penawaran-${number}-${recipient}.${format}`

}





export function downloadBlob(
blob:Blob,
name:string
){

const url =
URL.createObjectURL(blob)


const a=document.createElement('a')

a.href=url

a.download=name

a.click()


URL.revokeObjectURL(url)

}
