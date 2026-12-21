import { readCompleteRows } from './completeReads.js'

const cancelled = ['dibatalkan', 'cancelled', 'canceled', 'batal']
const hasCancelledStatus = value => cancelled.includes(String(value ?? '').trim().toLowerCase())

// A legacy cancellation may leave payment status pending. Neither that flag
// nor an unpaid amount is evidence that the invoice is still collectible.
export function isCancelledInvoice(row) {
  return row?.cancelled === true || hasCancelledStatus(row?.orderStatus ?? row?.order_status)
    || hasCancelledStatus(row?.status)
}

export function inactiveFinancialInvoice(row) {
  return !!(row?.deleted_at || row?.deletedAt) || isCancelledInvoice(row)
}

export function visibleReceivables(debts, transactions) {
  const cancelledIds = new Set(transactions.filter(inactiveFinancialInvoice).map(t => t.id).filter(Boolean))
  // Missing orders are possible with limited cashier access or opening debts.
  // Never infer a link from the customer name or just the invoice number.
  return debts.filter(d => !inactiveFinancialInvoice(d) && !cancelledIds.has(d.transactionId))
}

// The regular order feed excludes soft-removed rows. Read only summaries on
// opening the owner's archive, with the same book scope and RLS as orders.
export function readInvoiceArchive(client, bookId) {
  const filter = ['order_status', 'status'].flatMap(field =>
    cancelled.map(value => `${field}.ilike.${value}`)).join(',')
  return readCompleteRows(() => {
    let query = client.from('transactions')
      .select('id,invoice_no,customer,created_at,cashier,total,order_status,status,deleted_at', { count: 'exact' })
      .or(filter).order('created_at', { ascending: false })
    if (bookId) query = query.eq('book_id', bookId)
    return query
  })
}
