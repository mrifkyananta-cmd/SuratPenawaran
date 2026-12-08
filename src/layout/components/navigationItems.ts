import { ClipboardList, FileText, Home, ReceiptText, Users, type LucideProps } from 'lucide-react'
import type { ForwardRefExoticComponent, RefAttributes } from 'react'

export type NavigationItem = {
  label: string
  to: string
  icon: ForwardRefExoticComponent<Omit<LucideProps, 'ref'> & RefAttributes<SVGSVGElement>>
  end?: boolean
  adminOnly?: boolean
}

export const navigationItems: NavigationItem[] = [
  { label: 'Home', to: '/', icon: Home, end: true },
  { label: 'Quotation', to: '/quotation', icon: FileText },
  { label: 'PO', to: '/po', icon: ClipboardList },
  { label: 'Invoice & Pembayaran', to: '/invoice', icon: ReceiptText },
  { label: 'Manajemen Akun', to: '/manajemen-akun', icon: Users, adminOnly: true },
]
