const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '..', '.env') })
const { PrismaClient } = require('../generated/prisma')
const p = new PrismaClient()

async function main() {
  try {
    // 1. Check InvoiceItem data
    const total = await p.invoiceItem.count()
    console.log('=== InvoiceItem Data ===')
    console.log('Total InvoiceItems:', total)

    if (total > 0) {
      // Check actual column type in database
      const colInfo = await p.$queryRaw`
        SELECT column_name, data_type, udt_name, numeric_precision, numeric_scale
        FROM information_schema.columns
        WHERE table_name = 'InvoiceItem' AND column_name = 'quantity'
      `
      console.log('Current quantity column type:', JSON.stringify(colInfo))

      const items = await p.invoiceItem.findMany({
        select: { id: true, quantity: true, invoiceId: true, description: true }
      })

      const fractional = items.filter(i => {
        const v = Number(i.quantity)
        return !Number.isInteger(v)
      })
      console.log('Fractional quantity items:', fractional.length)
      if (fractional.length > 0) {
        fractional.forEach(i => console.log('  id=' + i.id + ' qty=' + i.quantity + ' invoice=' + i.invoiceId + ' desc=' + i.description))
      }

      const invalid = items.filter(i => {
        const v = Number(i.quantity)
        return !Number.isFinite(v) || v < 1
      })
      console.log('Invalid (non-positive/non-finite) items:', invalid.length)
      if (invalid.length > 0) {
        invalid.forEach(i => console.log('  id=' + i.id + ' qty=' + i.quantity))
      }
    }

    // 2. Check QuotationItem data 
    const qiTotal = await p.quotationItem.count()
    console.log('\n=== QuotationItem Data ===')
    console.log('Total QuotationItems:', qiTotal)

    // 3. Check PO data
    console.log('\n=== PurchaseOrder Data ===')
    const poCount = await p.purchaseOrder.count()
    console.log('Total POs:', poCount)
    const pos = await p.purchaseOrder.findMany({
      select: { id: true, poNumber: true, direction: true, amount: true, quotationId: true, status: true }
    })
    console.log('POs with amount:', pos.filter(po => po.amount != null).length)
    console.log('POs with quotationId:', pos.filter(po => po.quotationId != null).length)
    const dirCounts = pos.reduce((a, po) => { a[po.direction || 'null'] = (a[po.direction || 'null'] || 0) + 1; return a }, {})
    console.log('PO directions:', JSON.stringify(dirCounts))
    pos.forEach(po => console.log('  ' + po.poNumber + ' dir=' + po.direction + ' amount=' + po.amount + ' quotId=' + (po.quotationId || 'null') + ' status=' + po.status))

    // 4. Check migration state
    console.log('\n=== Migration State ===')
    const migrations = await p.$queryRaw`
      SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY finished_at DESC LIMIT 5
    `
    migrations.forEach(m => console.log('  ' + m.migration_name + ' at ' + m.finished_at))

    // 5. Check if schema is in sync
    console.log('\n=== Schema Check ===')
    const invoiceItemCols = await p.$queryRaw`
      SELECT column_name, data_type, udt_name, numeric_precision, numeric_scale
      FROM information_schema.columns
      WHERE table_name = 'InvoiceItem'
      ORDER BY ordinal_position
    `
    console.log('InvoiceItem columns:')
    invoiceItemCols.forEach(c => console.log('  ' + c.column_name + ': ' + c.data_type + (c.udt_name !== c.data_type ? ' (' + c.udt_name + ')' : '') + (c.numeric_precision ? ' p=' + c.numeric_precision + ' s=' + c.numeric_scale : '')))

    // 6. Check Invoice data
    console.log('\n=== Invoice Data ===')
    const invCount = await p.invoice.count()
    console.log('Total Invoices:', invCount)
    const invoices = await p.invoice.findMany({
      select: { id: true, number: true, direction: true, status: true, subtotal: true, taxAmount: true, total: true }
    })
    invoices.forEach(inv => console.log('  ' + inv.number + ' dir=' + (inv.direction || 'null') + ' status=' + inv.status + ' total=' + inv.total))

  } catch (e) {
    console.error('ERROR:', e.message)
  } finally {
    await p.$disconnect()
  }
}

main()
