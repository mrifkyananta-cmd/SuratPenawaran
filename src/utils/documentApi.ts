import { useEffect, useState } from 'react'
import { billingRequest } from '@/utils/billingApi'

export type DocumentType = 'QUOTATION' | 'PURCHASE_ORDER' | 'INVOICE'
export type Direction = 'IN' | 'OUT'

export type Party = { id: string; type: 'CUSTOMER' | 'SUPPLIER'; name: string; address?: string | null; city?: string | null; email?: string | null; phone?: string | null; taxId?: string | null; notes?: string | null }
export type PriceItem = { id: string; description: string; unit: string; unitPrice: string; taxRate: string; isActive: boolean }
export type CalculationRules = { defaultTaxRate: number; defaultValidityDays: number; retentionYears: { FAKTUR_PAJAK: number; DEFAULT: number } }

/** Next automatic document number (preview; consumed when the document is saved). */
export async function fetchNextNumber(type: DocumentType, direction: Direction, date?: string): Promise<string> {
  const params = new URLSearchParams({ type, direction })
  if (date) params.set('date', date)
  const result = await billingRequest<{ number: string }>(`/numbering/next?${params.toString()}`)
  return result.number
}

/** Master data (customers/suppliers, price list, and calculation rules) used to avoid retyping the same data. */
export function useMasterData() {
  const [parties, setParties] = useState<Party[]>([])
  const [priceItems, setPriceItems] = useState<PriceItem[]>([])
  const [calculationRules, setCalculationRules] = useState<CalculationRules>({ defaultTaxRate: 11, defaultValidityDays: 30, retentionYears: { FAKTUR_PAJAK: 10, DEFAULT: 5 } })
  useEffect(() => {
    let active = true
    Promise.all([
      billingRequest<Party[]>('/parties'),
      billingRequest<PriceItem[]>('/price-items?active=true'),
      billingRequest<CalculationRules>('/calculation-rules').catch(() => null),
    ])
      .then(([partyRows, priceRows, rules]) => {
        if (!active) return
        setParties(partyRows)
        setPriceItems(priceRows)
        if (rules) setCalculationRules(rules)
      })
      .catch(() => {
        // Master data is a convenience: forms keep working when it cannot be loaded.
      })
    return () => {
      active = false
    }
  }, [])
  return { parties, priceItems, calculationRules }
}

export const directionLabel = (type: DocumentType, direction?: string | null) => {
  const base = type === 'QUOTATION' ? 'Quotation' : type === 'PURCHASE_ORDER' ? 'PO' : 'Invoice'
  return `${base} ${direction === 'IN' ? 'In' : 'Out'}`
}
