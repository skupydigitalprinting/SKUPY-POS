import { formatRupiah } from './helpers.js'
import { buildWaLink, isValidWA } from './whatsapp.js'

export function progressUrl(token, origin = window.location.origin) {
  if (typeof token !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(token)) {
    throw new Error('Tautan progres tidak valid. Muat ulang invoice.')
  }
  return new URL('/#track/' + token, origin).href
}

export async function invoiceLink(client, t, origin) {
  const { data, error } = await client.rpc('production_invoice_link', {
    oid: t.id, expected_invoice: t.invoiceNo, expected_customer: t.customerId ?? null,
    expected_phone: t.customerPhone || '', expected_version: t.version ?? null,
  })
  if (error) throw new Error(error.code === '42501'
    ? 'Invoice berubah atau tidak dapat diakses. Buka ulang dari menu Order.'
    : 'Tautan progres belum bisa dimuat. Periksa koneksi dan coba lagi.')
  // Invoices from before the rollout may have no production record.
  return data === null ? null : progressUrl(data, origin)
}

export function invoiceMessage(t, link, shop = 'SKUPY') {
  const name = t.customer && !/^umum$/i.test(t.customer.trim()) ? t.customer : 'Kak'
  return [
    `Halo ${name} 👋`, `Berikut invoice pesanan Anda di *${shop}*.`, '',
    `🧾 Invoice *${t.invoiceNo}*`, `Total *${formatRupiah(t.total)}*`,
    ...(t.remaining > 0 ? [`Sisa tagihan *${formatRupiah(t.remaining)}*`] :
      t.remaining === 0 || t.status === 'lunas' ? ['✅ Lunas'] : []),
    ...(link ? ['', '📦 *Pantau progres pesanan dan foto produksi*', link] : []),
    '', 'Terima kasih 🙏',
  ].join('\n')
}

export function invoiceShareLabel(mode, nativeLabel) {
  switch (mode) {
    case 'native': return nativeLabel
    case 'clipboard': return 'Salin gambar & buka WhatsApp'
    case 'manual': return 'Pilihan WhatsApp'
    case 'retry': return 'Coba siapkan invoice lagi'
    default: return 'Menyiapkan invoice…'
  }
}

// Only prepare in memory. The actual share or clipboard write must start
// directly inside the cashier's click, before any asynchronous work.
export function prepareInvoiceShare(t, blob, link, shop, api = navigator, Item = globalThis.ClipboardItem) {
  const text = invoiceMessage(t, link, shop)
  const waUrl = buildWaLink(isValidWA(t.customerPhone) ? t.customerPhone : '', text)
  const filename = `Invoice-${t.invoiceNo}.png`
  let share
  if (typeof api.share === 'function' && typeof api.canShare === 'function' && typeof File === 'function') {
    try {
      const file = new File([blob], filename, { type: 'image/png' })
      const payload = { files: [file], text }
      if (api.canShare(payload)) share = () => api.share(payload)
    } catch { /* Older browsers may reject file payloads during feature detection. */ }
  }
  const copyImage = typeof api.clipboard?.write === 'function' && typeof Item === 'function'
    ? () => api.clipboard.write([new Item({ 'image/png': blob })])
    : null
  return {
    mode: share ? 'native' : copyImage ? 'clipboard' : 'manual',
    share, copyImage, waUrl, link, blob, filename,
  }
}
