/**
 * WhatsApp utilities — phone normalization + message templates.
 */

import { formatRupiah } from './helpers.js'

/**
 * Normalize an Indonesian phone number to international format (62...).
 * - strips spaces, dashes, parentheses, dots
 * - leading "08" becomes "628"
 * - leading "+62" becomes "62"
 * - leading "8" (already missing the 0) becomes "628"
 */
export function normalizePhone(raw) {
  if (!raw) return ''
  let s = String(raw).replace(/[^\d+]/g, '')
  if (s.startsWith('+')) s = s.slice(1)
  if (s.startsWith('0')) s = '62' + s.slice(1)
  else if (s.startsWith('8')) s = '62' + s
  else if (!s.startsWith('62')) s = '62' + s
  return s
}

/** Returns true if a string is a usable WA number (after normalization). */
export function isValidWA(raw) {
  const n = normalizePhone(raw)
  return /^62\d{8,14}$/.test(n)
}

export function usesMobileWhatsApp(api) {
  const platform = api.userAgentData?.platform || api.platform || ''
  return api.userAgentData?.mobile === true ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(`${platform} ${api.userAgent || ''}`) ||
    (/Mac/i.test(platform) && api.maxTouchPoints > 1) // iPadOS in desktop mode
}

/** Skip wa.me on desktop: its redirect can replace emoji with U+FFFD. */
export function buildWaLink(phone, text, api = globalThis.navigator ?? {}) {
  const n = normalizePhone(phone)
  const t = encodeURIComponent(text || '')
  if (!usesMobileWhatsApp(api)) {
    const recipient = n ? `phone=${n}&` : ''
    return `https://web.whatsapp.com/send/?${recipient}text=${t}`
  }
  return n ? `https://wa.me/${n}?text=${t}` : `https://wa.me/?text=${t}`
}

// ---------- TEMPLATES ----------

export const TEMPLATES = {
  chat: ({ name }) =>
    `Halo ${name || 'Pelanggan'}, terima kasih sudah berbelanja di Skupy Printing. Semoga selalu puas dengan layanan kami 🙏`,

  reminder: ({ name, remaining, invoiceNo, dueDate }) => {
    const lines = [
      `Halo ${name || 'Pelanggan'},`,
      ``,
      `Kami ingin mengingatkan bahwa masih terdapat sisa pembayaran sebesar *${formatRupiah(remaining)}*${invoiceNo ? ` untuk invoice ${invoiceNo}` : ''}.`,
      dueDate ? `Jatuh tempo: *${dueDate}*` : null,
      ``,
      `Mohon segera dilakukan pembayaran. Terima kasih atas perhatiannya 🙏`,
    ].filter(Boolean)
    return lines.join('\n')
  },

  invoice: ({ name, invoiceNo, total, link, storeName = 'Skupy Printing' }) => {
    const lines = [
      `Halo ${name || 'Pelanggan'}, berikut invoice pesanan Anda.`,
      ``,
      `*Invoice* ${invoiceNo || '-'}`,
      `*Total* ${formatRupiah(total || 0)}`,
      link ? `*Tautan* ${link}` : null,
      ``,
      `Terima kasih telah berbelanja di ${storeName} 🙏`,
    ].filter(Boolean)
    return lines.join('\n')
  },

  thanks: ({ name, invoiceNo, total }) =>
    `Halo ${name || 'Pelanggan'}, terima kasih atas pembayaran sebesar *${formatRupiah(total || 0)}*${invoiceNo ? ` untuk invoice ${invoiceNo}` : ''}. Pesanan Anda sedang kami proses 🚀`,
}

/** Copy text to clipboard (with fallback). */
export async function copyToClipboard(text, api = globalThis.navigator) {
  let ta
  try {
    if (api?.clipboard?.writeText) {
      await api.clipboard.writeText(text)
      return true
    }
    ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.left = '-9999px'
    document.body.appendChild(ta)
    ta.select()
    return document.execCommand('copy') === true
  } catch {
    return false
  } finally {
    ta?.remove()
  }
}
