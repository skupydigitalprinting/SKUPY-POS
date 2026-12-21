import test from 'node:test'
import assert from 'node:assert/strict'
import { isCancelledInvoice, visibleReceivables, readInvoiceArchive } from './invoiceArchive.js'

const cancelled = { id: 'cancelled', customerId: 'buyer', invoiceNo: 'INV-A', orderStatus: 'dibatalkan', status: 'pending' }
const active = { id: 'active', customerId: 'buyer', invoiceNo: 'INV-B', orderStatus: 'menunggu', status: 'pending' }

test('order cancellation takes precedence over pending payment status on both row formats', () => {
  for (const row of [cancelled, { order_status: 'CANCELED ' }, { status: 'batal' }, { status: 'Cancelled' }, { cancelled: true }]) {
    assert.equal(isCancelledInvoice(row), true)
  }
  assert.equal(isCancelledInvoice(active), false)
})

test('a stale active debt on a cancelled invoice cannot be collected, unlinked and unrelated notes stay visible', () => {
  const stale = { id: '1', transactionId: cancelled.id, invoiceNo: cancelled.invoiceNo, customerId: 'buyer', status: 'aktif', paid: 0, remaining: 13550000 }
  const valid = [{ ...stale, id: '2', transactionId: active.id, invoiceNo: active.invoiceNo },
    { ...stale, id: '3', transactionId: null }, { ...stale, id: '4', transactionId: 'other' }]
  assert.deepEqual(visibleReceivables([stale, ...valid, { ...stale, id: '5', status: 'dibatalkan', transactionId: null }], [active, cancelled]), valid)
  assert.equal(stale.remaining, 13550000)
})

test('archive loads only on request, scoped by book, including soft-removed cancellations across pages', async () => {
  const rows = [{ id: '1', order_status: 'dibatalkan', status: 'pending' }, { id: '2', order_status: 'dibatalkan', deleted_at: 'today' }]
  const books = []
  const client = { from(table) {
    assert.equal(table, 'transactions')
    return {
      select() { return this }, order() { return this },
      or(filter) { assert.match(filter, /order_status.*dibatalkan/); return this },
      eq(key, book) { assert.equal(key, 'book_id'); books.push(book); return this },
      range(start) { return { data: rows.slice(start, start + 1), count: rows.length } },
    }
  } }
  assert.deepEqual((await readInvoiceArchive(client, 'store')).data, rows)
  assert.deepEqual(books, ['store', 'store'])
})
