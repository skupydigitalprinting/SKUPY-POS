import { formatRupiah } from './helpers.js'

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
