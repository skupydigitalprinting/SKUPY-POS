import { formatRupiah } from './helpers.js'
import { invoiceCustomerName } from './invoiceCustomer.js'
import { buildWaLink, isValidWA } from './whatsapp.js'

export function progressUrl(token, origin = window.location.origin) {
  if (typeof token !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(token)) {
    throw new Error('Tautan progres tidak valid. Muat ulang faktur.')
  }
  return new URL('/#track/' + token, origin).href
}

export async function invoiceLink(client, t, origin) {
  const { data, error } = await client.rpc('production_invoice_link', {
    oid: t.id, expected_invoice: t.invoiceNo, expected_customer: t.customerId ?? null,
    expected_phone: t.customerPhone || '', expected_version: t.version ?? null,
  })
  if (error) throw new Error(error.code === '42501'
    ? 'Faktur berubah atau tidak dapat diakses. Buka ulang dari daftar pesanan.'
    : 'Tautan progres belum bisa dimuat. Periksa koneksi dan coba lagi.')
  // Invoices from before the rollout may have no production record.
  return data === null ? null : progressUrl(data, origin)
}

export function progressWhatsAppUrl(order, link) {
  if (!link) return null
  const name = invoiceCustomerName(order, 'Kak').trim()
  const greeting = /^(kak|pak|bu|bapak|ibu)\b/i.test(name) ? name : `Kak ${name}`
  const shop = order.storeNameSnapshot?.trim() || 'SKUPY'
  const message = [
    `Halo ${greeting} 👋`,
    `Kabar baik! 🎉 Pesanan Anda di *${shop}* kini bisa dipantau secara langsung.`,
    `🧾 Invoice *${order.invoiceNo}*`,
    '📦 *Pantau progres dan foto produksi melalui tautan berikut*',
    link,
    'Setiap kali tim kami memperbarui progres produksi, Anda bisa melihatnya di tautan yang sama.',
    `Terima kasih atas kepercayaannya kepada ${shop} 🙏`,
  ].join('\n\n')
  return buildWaLink(order.customerPhone, message)
}

export function invoiceMessage(t, link, shop = 'SKUPY') {
  const name = invoiceCustomerName(t, 'Kak')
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
    case 'caption': return 'WhatsApp + teks'
    case 'clipboard': return 'Salin gambar & buka WhatsApp'
    case 'manual': return 'Pilihan WhatsApp'
    case 'retry': return 'Coba siapkan faktur lagi'
    default: return 'Menyiapkan faktur…'
  }
}

// Opening the generic contact picker can forward just the text, leaving
// nowhere to paste the image. Require an Indonesian mobile number here.
function captionPhone(value) {
  const number = String(value ?? '').replace(/[\s().-]/g, '')
  return /^(?:\+?62|0)?8\d{8,11}$/.test(number) ? number : ''
}

// Only prepare in memory. The actual share or clipboard write must start
// directly inside the cashier's click, before any asynchronous work.
export function prepareInvoiceShare(t, blob, link, shop, api = navigator, Item = globalThis.ClipboardItem) {
  const text = invoiceMessage(t, link, shop)
  const waUrl = buildWaLink(isValidWA(t.customerPhone) ? t.customerPhone : '', text, api)
  const filename = `Faktur-${t.invoiceNo}.png`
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
  // canShare describes the browser, not whether WhatsApp retains text on Apple.
  // Put the caption in the chat first. Pasting the PNG promotes it to a caption.
  const apple = /Mac|iPhone|iPad|iPod/i.test([api.userAgentData?.platform, api.platform, api.userAgent].join(' '))
  const captionUrl = link && copyImage ? value => {
    const phone = captionPhone(value)
    return phone ? buildWaLink(phone, text, api) : null
  } : null
  const mode = captionUrl && (apple || !share) ? 'caption'
    : share ? 'native' : copyImage ? 'clipboard' : 'manual'
  return {
    mode, captionUrl, phone: captionPhone(t.customerPhone), text,
    share, copyImage, waUrl, link, blob, filename,
  }
}
