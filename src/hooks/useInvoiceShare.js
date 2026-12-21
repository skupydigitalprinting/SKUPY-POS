import { useCallback, useEffect, useState } from 'react'
import { getDataClient, onDataSessionReset, secureAuthEnabled } from '../lib/supabase'
import { invoiceLink, prepareInvoiceShare } from '../utils/invoiceShare'

// The checkout and Order buttons use the same prepared file as the preview.
// Keep it local to the mounted invoice and discard it on a session change.
export function useInvoiceShare(transaction, issuer, renderPNG, onShareAction) {
  const [attempt, setAttempt] = useState(0)
  const [prepared, setPrepared] = useState(null)
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState(null)

  useEffect(() => {
    const job = { active: true, busy: false }
    let expiry
    setPrepared(null)
    setInfo(null)
    setBusy(false)

    function fail(text) {
      job.active = false
      clearTimeout(expiry)
      clearTimeout(timeout)
      setPrepared({ transaction, error: true })
      setInfo({ kind: 'error', text })
      setBusy(false)
    }
    const timeout = setTimeout(() => fail('Persiapan faktur terlalu lama. Coba lagi.'), 25000)
    const unsubscribe = onDataSessionReset(() => fail('Sesi berubah. Buka ulang faktur.'))
    const start = setTimeout(async () => {
      try {
        const link = secureAuthEnabled ? await invoiceLink(getDataClient(), transaction) : null
        if (!job.active) return
        const blob = await renderPNG(link, () => job.active)
        if (!job.active) return
        const file = prepareInvoiceShare(transaction, blob, link, issuer)
        setPrepared({ transaction, job, ...file })
        // A menu left open must not retain a previously verified customer link indefinitely.
        if (secureAuthEnabled) expiry = setTimeout(() => {
          fail('Faktur sudah lama terbuka. Siapkan ulang untuk memeriksa data terbaru.')
        }, 120000)
      } catch (err) {
        if (job.active) fail(err.message || 'Gagal menyiapkan faktur. Coba lagi.')
      } finally {
        clearTimeout(timeout)
      }
    }, 0)
    return () => {
      job.active = false
      clearTimeout(start)
      clearTimeout(timeout)
      clearTimeout(expiry)
      unsubscribe?.()
    }
  }, [transaction, issuer, renderPNG, attempt])

  const current = prepared?.transaction === transaction ? prepared : null
  const file = current?.job?.active ? current : null
  const mode = current?.error ? 'retry' : file?.mode
  const run = useCallback(async (method = mode, recipient = file?.phone) => {
    if (method === 'retry') {
      setAttempt(n => n + 1)
      return
    }
    if (!file?.job.active || file.job.busy) return
    if (method === 'manual') {
      setInfo({ kind: 'info', fallback: true, text: 'Peramban ini belum mendukung berbagi atau menyalin gambar. Buka percakapan dan unduh gambar faktur jika diperlukan.' })
      return
    }
    const caption = method === 'caption'
    const destination = caption ? file.captionUrl?.(recipient) : file.waUrl
    if (caption && !destination) {
      setInfo({ caption, text: 'Masukkan nomor tujuan untuk membuka percakapan dengan teks yang sudah disiapkan.' })
      return
    }
    const { job } = file
    job.busy = true
    setBusy(true)
    setInfo(caption ? { caption, text: 'Menyalin gambar faktur…' } : null)
    try {
      if (method === 'native') {
        // Nothing asynchronous may precede this call in the click handler.
        await file.share()
        if (job.active) setInfo({ kind: 'success', text: file.captionUrl
          ? 'Periksa keterangan gambar di WhatsApp. Jika kosong, gunakan WhatsApp + teks.'
          : file.link ? 'Jika keterangan gambar kosong, salin teks ke WhatsApp sebelum mengirim.'
          : 'Periksa gambar dan penerima di WhatsApp.' })
      } else {
        await file.copyImage()
        if (!job.active) return
        setInfo({ kind: 'success', fallback: true, caption, destination, text: caption
          ? 'Gambar disalin. Tunggu teks dan tautan muncul di percakapan, lalu tempel gambar satu kali. Periksa keterangan gambar sebelum menekan Kirim.'
          : 'Gambar disalin. Tempel di percakapan WhatsApp, lalu periksa pesan sebelum mengirim.' })
        window.open(destination, '_blank', 'noopener,noreferrer')
      }
    } catch (err) {
      if (!job.active) return
      if (method === 'native' && err?.name === 'AbortError') {
        setInfo({ kind: 'info', fallback: true, text: 'Berbagi dibatalkan. Jika WhatsApp tidak muncul di daftar aplikasi, gunakan pilihan di bawah.' })
        return
      }
      setInfo({ kind: 'error', fallback: true, caption, text: method === 'native'
        ? 'Menu berbagi gagal dibuka. Coba lagi atau gunakan pilihan di bawah.'
        : 'Gambar belum disalin. Izinkan akses papan klip atau unduh gambar faktur.' })
    } finally {
      job.busy = false
      if (job.active) setBusy(false)
    }
  }, [file, mode])

  useEffect(() => {
    if (!onShareAction || !mode || busy) return
    onShareAction({ transaction, mode, run, hasProgress: !!file?.link })
    return () => onShareAction(null)
  }, [onShareAction, transaction, mode, run, busy, file])

  return { file, mode, run, busy, info, setInfo }
}
