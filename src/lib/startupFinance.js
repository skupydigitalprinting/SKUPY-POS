import { readBookRows } from './completeReads.js'
import { readReceivables } from './receivableReads.js'

const collections = ['transactions', 'customers', 'debts', 'debt_payments', 'credibook_income']

export async function startupFinance(client, bookId, dashboard) {
  if (dashboard) {
    const { data, error } = await client.rpc('pos_startup_finance', { p_book: bookId })
    if (!error) {
      if (!collections.every(key => Array.isArray(data?.[key]))) throw new Error('Data dashboard belum lengkap.')
      return collections.map(key => ({ data: data[key], summaryOnly: key === 'transactions' }))
    }
    // An older server can still provide the original, fully paginated reads.
    if (!['PGRST202', '42883'].includes(error.code)) throw error
  }
  return Promise.all([
    readBookRows(client, 'transactions', bookId),
    readBookRows(client, 'customers', bookId),
    readReceivables(client, bookId),
    readBookRows(client, 'debt_payments', bookId,
      'id, debt_id, invoice_no, amount, payment_method, paid_at, recorded_at, cashier_id, deleted_at', 'paid_at'),
    readBookRows(client, 'credibook_income', bookId,
      'id, name, transaction_date, amount, payment_method, note, income_type, book_id', 'transaction_date'),
  ])
}
