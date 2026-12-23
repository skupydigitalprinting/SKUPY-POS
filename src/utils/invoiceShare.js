import { formatRupiah } from './helpers.js'
import { invoiceCustomerName } from './invoiceCustomer.js'
import { buildWaLink, copyToClipboard, usesMobileWhatsApp } from './whatsapp.js'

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
    ? 'Invoice berubah atau tidak dapat diakses. Buka ulang dari daftar pesanan.'
    : 'Tautan progres belum bisa dimuat. Periksa koneksi dan coba lagi.')
  if (data === null && t.shareProgress === true) {
    throw new Error('Tautan progres belum tersedia. Periksa status berbagi di menu Progres sebelum mengirim invoice.')
  }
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

export function invoiceShareLabel(mode, label) {
  if (!mode) return 'Menyiapkan invoice…'
  return mode === 'retry' ? 'Coba siapkan invoice lagi' : label
}

// Leave the recipient unset if the stored number is ambiguous.
function invoicePhone(value) {
  const number = String(value ?? '').replace(/[\s().-]/g, '')
  return /^(?:\+?62|0)?8\d{8,11}$/.test(number) ? number : ''
}

// Only prepare in memory. The actual share or clipboard write must start
// directly inside the cashier's click, before any asynchronous work.
export function prepareInvoiceShare(t, blob, link, shop, api = navigator, Item = globalThis.ClipboardItem) {
  const text = invoiceMessage(t, link, shop)
  const phone = invoicePhone(t.customerPhone)
  const waUrl = buildWaLink(phone, text, api)
  const filename = `Invoice-${t.invoiceNo}.png`
  // A wa.me draft carries text only. Prefer a real attachment even for a saved number.
  let payload
  if (usesMobileWhatsApp(api) &&
      typeof api.share === 'function' && typeof api.canShare === 'function' && typeof File === 'function') {
    try {
      const file = new File([blob], filename, { type: 'image/png' })
      const image = { files: [file] }
      // Test files alone first. Text can make canShare succeed on text-only browsers.
      if (api.canShare(image)) {
        payload = image
        const captioned = { ...image, text }
        if (api.canShare(captioned)) payload = captioned
      }
    } catch { /* Older browsers may reject file payloads during feature detection. */ }
  }
  // WhatsApp on iOS may consume only the image even when canShare accepts
  // both fields. Keep the caption available without switching back to POS.
  const appleMobile = /iPhone|iPad|iPod/i.test([api.platform, api.userAgent, api.userAgentData?.platform].join(' ')) ||
    (/Mac/i.test(api.platform) && api.maxTouchPoints > 1)
  const stageCaption = !!(link && payload && appleMobile)
  const mode = stageCaption ? 'caption' : payload ? 'native' : phone ? 'direct' : 'picker'
  const canCopyImage = typeof api.clipboard?.write === 'function' && typeof Item === 'function'

  async function copyImage() {
    if (!canCopyImage) return 'text'
    try {
      await api.clipboard.write([new Item({ 'image/png': blob })])
      return 'copied'
    } catch {
      return 'text'
    }
  }

  async function sharePrepared() {
    await api.share(payload)
    return payload.text ? 'shared' : 'image'
  }

  async function open(openChat = url => window.open(url, '_blank', 'noopener,noreferrer')) {
    if (stageCaption) return await copyToClipboard(text, api) ? 'caption-copied' : 'caption-manual'
    if (payload) return sharePrepared()
    // Start both within the tap. Waiting for clipboard access can block the popup.
    const copying = copyImage()
    openChat(waUrl)
    return copying
  }

  return { mode, open, sharePrepared: stageCaption ? sharePrepared : null,
    canCopyImage, hasRecipient: !!phone, text, waUrl, link, blob, filename }
}
