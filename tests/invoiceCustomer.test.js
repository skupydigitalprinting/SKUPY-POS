import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer as httpServer } from 'node:http'
import { createServer } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { invoiceCustomerName, restoreInvoiceCustomer } from '../src/utils/invoiceCustomer.js'
import { invoiceMessage } from '../src/utils/invoiceShare.js'

const order = { invoiceNo: 'TEST-NAME', date: '2026-12-21T04:55:00Z', items: [],
  status: 'pending', paymentMethod: 'hutang', subtotal: 100, total: 100, remaining: 100 }

test('invoice previews and background WhatsApp images opt out of translation', async () => {
  const vite = await createServer({ configFile: false, envFile: false,
    cacheDir: '/private/tmp/skupy-invoice-customer-test',
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null } })
  try {
    const { default: Invoice } = await vite.ssrLoadModule('/src/components/Invoice.jsx')
    for (const background of [false, true]) {
      for (const [paymentMethod, label] of [['cash', 'Tunai'], ['transfer', 'Transfer Bank']]) {
        const transaction = { ...order, paymentMethod, customer: 'lucklig',
          items: [{ name: 'Full Print & Press', qty: 1, price: 100, unit: 'pcs' }] }
        const storeInfo = { name: 'SKUPY', tagline: 'CUSTOMIZE YOUR PRODUCT HERE' }
        const html = renderToStaticMarkup(React.createElement(Invoice, { transaction, storeInfo, background }))
        const text = html.replace(/<[^>]+>/g, ' ')
        assert.match(text, /Pratinjau Invoice\s+TEST-NAME/)
        assert.equal(text.match(/\bINVOICE\b/g)?.length, 1)
        for (const expected of ['Ditagihkan Kepada', 'lucklig', 'Belum lunas',
          'Full Print &amp; Press', 'Jumlah', 'Buah', label, 'Diterbitkan oleh SKUPY']) {
          assert.ok(text.includes(expected), expected)
        }
        assert.doesNotMatch(text, /\bFAKTUR\b/)
        assert.doesNotMatch(text.replace('Pratinjau Invoice', '').replace('INVOICE', ''), /\b(Invoice|Qty|Pending|Cash|Powered by|Customize|Preview|PCS)\b|Bank Transfer/i)
      }
      for (const customer of ['Mawar', 'Rose', 'UMUM', '']) {
        const transaction = { ...order, customer }
        const html = renderToStaticMarkup(React.createElement(Invoice, { transaction, background }))
        const documentTag = html.match(/<div[^>]*\btranslate="no"[^>]*>/)?.[0] || ''
        assert.match(documentTag, /class="notranslate"/)
        assert.equal(documentTag.includes('id="invoice-print"'), !background)
        const billedTo = html.match(/<div[^>]*data-invoice-customer[^>]*>([^<]*)<\/div>/)?.[1]
        const named = customer && customer !== 'UMUM'
        assert.equal(billedTo, named ? customer : 'Pelanggan Umum')
        assert.equal(invoiceMessage(transaction).split('\n')[0], `Halo ${named ? billedTo : 'Kak'} 👋`)
      }
    }
  } finally { await vite.close() }
})

test('export restores the original name as plain text even if a translator changed the preview', () => {
  const field = { textContent: 'Rose' }
  const clone = { querySelector: selector => selector === '[data-invoice-customer]' ? field : null }
  for (const customer of ['Mawar', 'Li & Co <Studio>', 'Rose']) {
    restoreInvoiceCustomer(clone, invoiceCustomerName({ customer }))
    assert.equal(field.textContent, customer)
  }
})

test('export stops when the customer field has been removed', () => {
  assert.throws(() => restoreInvoiceCustomer({ querySelector: () => null }, 'Mawar'), /Nama pelanggan/)
})
