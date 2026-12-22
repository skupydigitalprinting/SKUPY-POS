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
    let verifying = secureAuthEnabled
    const timeout = setTimeout(() => fail(verifying
      ? 'Verifikasi invoice belum selesai. Periksa koneksi internet.'
      : 'PNG invoice belum siap. Ulangi pembuatan gambar.'), 25000)
    const unsubscribe = onDataSessionReset(() => fail('Sesi berubah. Buka ulang invoice.'))
    const start = setTimeout(async () => {
      try {
        const link = secureAuthEnabled ? await invoiceLink(getDataClient(), transaction) : null
        if (!job.active) return
        verifying = false
        const blob = await renderPNG(link, () => job.active)
        if (!job.active) return
        if (!blob) throw new Error('Tampilan invoice berubah. Siapkan ulang gambar.')
        const file = prepareInvoiceShare(transaction, blob, link, issuer)
        setPrepared({ transaction, job, ...file })
        // A menu left open must not retain a previously verified customer link indefinitely.
        if (secureAuthEnabled) expiry = setTimeout(() => {
          fail('Invoice sudah lama terbuka. Siapkan ulang untuk memeriksa data terbaru.')
        }, 120000)
      } catch (err) {
        if (job.active) fail(err.message || 'Gagal menyiapkan invoice. Coba lagi.')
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
  const run = useCallback(async () => {
    if (mode === 'retry') {
      setAttempt(n => n + 1)
      return
    }
    if (!file?.job.active || file.job.busy) return
    const { job } = file
    job.busy = true
    setBusy(true)
    setInfo(null)
    try {
      const result = await file.open()
      if (!job.active) return
      if (result === 'shared') {
        setInfo({ kind: 'success', text: 'Jika teks tidak ikut di WhatsApp, gunakan Salin teks.' })
      } else if (result === 'image') {
        setInfo({ kind: 'info', text: 'Perangkat hanya mendukung berbagi gambar. Gunakan Salin teks untuk pesan WhatsApp.' })
      } else {
        setInfo({ kind: result === 'copied' ? 'success' : 'info', fallback: true,
          text: result === 'copied'
            ? 'Gambar disalin. Tunggu teks muncul di chat, lalu tempel gambar sekali sebelum mengirim.'
            : 'Pesan sudah disiapkan. Unduh gambar untuk melampirkannya di WhatsApp.' })
      }
    } catch (err) {
      if (!job.active) return
      const cancelled = mode === 'native' && err?.name === 'AbortError'
      setInfo({ kind: cancelled ? 'info' : 'error', fallback: true,
        text: cancelled ? 'Berbagi dibatalkan.' : 'Gagal membuka menu berbagi. Coba lagi atau gunakan tautan di bawah.' })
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
