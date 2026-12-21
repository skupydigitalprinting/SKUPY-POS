export function invoiceCustomerName(transaction, fallback = 'Pelanggan Umum') {
  const name = String(transaction.customer ?? '')
  return !name.trim() || /^umum$/i.test(name.trim()) ? fallback : name
}

// A translator can replace text nodes with its own markup. Restore the
// transaction value on the export copy, leaving React's live DOM alone.
export function restoreInvoiceCustomer(clone, name) {
  const field = clone?.querySelector('[data-invoice-customer]')
  if (!field) throw new Error('Nama pelanggan tidak ditemukan. Buka ulang invoice.')
  field.textContent = name
}
