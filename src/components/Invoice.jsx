import React, { useRef, useState, useEffect } from 'react'
import { X, Printer, FileText, MessageCircle, Loader2, Download, Plus, Minus, Maximize2 } from 'lucide-react'
import html2canvas from 'html2canvas'
import { formatRupiah, formatDateTime, STATUS_MAP, downloadFile } from '../utils/helpers'
import { STORE_INFO as DEFAULT_STORE } from '../data/dummyData'
import { copyToClipboard } from '../utils/whatsapp'
import { useInvoiceShare } from '../hooks/useInvoiceShare'
import { invoiceShareLabel } from '../utils/invoiceShare'
import { invoiceCustomerName, restoreInvoiceCustomer } from '../utils/invoiceCustomer'
import { drawTrackingFooter, trackingFooterHeight } from '../utils/invoiceTrackingQR'
import Logo from './Logo'

const PAYMENT_LABEL = {
  cash: 'Tunai', transfer: 'Transfer Bank', qris: 'QRIS', hutang: 'Hutang / Tempo',
}

export default function Invoice({ transaction: t, onClose, storeInfo, background = false, onShareAction }) {
  const STORE_INFO = storeInfo || DEFAULT_STORE
  // Rekening bank: pakai SNAPSHOT pada transaksi (rekening admin pembuat saat
  // invoice dibuat) agar histori aman; fallback ke rekening toko bila kosong.
  const bank = (t.bankName || t.bankNumber || t.bankHolder)
    ? { name: t.bankName || '', number: t.bankNumber || '', holder: t.bankHolder || '' }
    : (STORE_INFO.bank || {})
  // Identitas toko: snapshot dari profil admin pembuat (master data), fallback toko.
  const issuerName = t.storeNameSnapshot || STORE_INFO.name
  const issuerAddress = t.addressSnapshot || STORE_INFO.address
  const issuerPhone = t.phoneSnapshot || STORE_INFO.phone
  const customerName = invoiceCustomerName(t)
  const printRef = useRef(null)
  const [downloading, setDownloading] = useState(false)
  const status = STATUS_MAP[t.status]
  const statusLabel = t.status === 'pending' ? 'Belum lunas' : status?.label || t.status
  const tagline = /^customize your product here[.!]?$/i.test(STORE_INFO.tagline?.trim())
    ? 'Buat produk sesuai keinginan Anda' : STORE_INFO.tagline
  const isHutang = t.paymentMethod === 'hutang' || (t.remaining || 0) > 0

  // ─── Preview responsif (auto-scale) ───────────────────────────
  // Invoice TETAP 720px (untuk print/PNG/PDF). Hanya TAMPILAN preview yang
  // di-scale agar muat di layar HP. printRef tidak diberi transform supaya
  // outerHTML untuk print & html2canvas tetap ukuran asli.
  const INVOICE_W = 720
  const viewportRef = useRef(null)
  const [fitScale, setFitScale] = useState(1)
  const [manualScale, setManualScale] = useState(null) // null = ikut fit-width
  const [contentH, setContentH] = useState(0)
  const scale = manualScale != null ? manualScale : fitScale

  useEffect(() => {
    const measure = () => {
      const vp = viewportRef.current, node = printRef.current
      if (node && node.scrollHeight) setContentH(node.scrollHeight)
      if (vp) {
        const cs = getComputedStyle(vp)
        const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
        const avail = vp.clientWidth - padX
        if (avail > 0) setFitScale(Math.min(1, Math.max(0.2, avail / INVOICE_W)))
      }
    }
    measure()
    const raf = requestAnimationFrame(measure)
    const t1 = setTimeout(measure, 400)
    let ro
    if (window.ResizeObserver) {
      ro = new ResizeObserver(measure)
      if (viewportRef.current) ro.observe(viewportRef.current)
      if (printRef.current) ro.observe(printRef.current)
    }
    window.addEventListener('resize', measure)
    try { document.fonts?.ready?.then(measure).catch(() => {}) } catch {}
    return () => {
      cancelAnimationFrame(raf); clearTimeout(t1)
      ro?.disconnect(); window.removeEventListener('resize', measure)
    }
  }, [])

  // Pinch-to-zoom (mobile)
  useEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    let active = false, startDist = 0, startScale = 1
    const dist = (tt) => Math.hypot(tt[0].clientX - tt[1].clientX, tt[0].clientY - tt[1].clientY)
    const onStart = (e) => { if (e.touches.length === 2) { active = true; startDist = dist(e.touches) || 1; startScale = (manualScale != null ? manualScale : fitScale) } }
    const onMove = (e) => {
      if (active && e.touches.length === 2) {
        e.preventDefault()
        const ns = Math.min(3, Math.max(0.2, startScale * (dist(e.touches) / startDist)))
        setManualScale(ns)
      }
    }
    const onEnd = (e) => { if (e.touches.length < 2) active = false }
    vp.addEventListener('touchstart', onStart, { passive: true })
    vp.addEventListener('touchmove', onMove, { passive: false })
    vp.addEventListener('touchend', onEnd, { passive: true })
    return () => {
      vp.removeEventListener('touchstart', onStart)
      vp.removeEventListener('touchmove', onMove)
      vp.removeEventListener('touchend', onEnd)
    }
  }, [manualScale, fitScale])

  const zoomIn = () => setManualScale(Math.min(3, (manualScale != null ? manualScale : fitScale) * 1.2))
  const zoomOut = () => setManualScale(Math.max(0.2, (manualScale != null ? manualScale : fitScale) * 0.83))
  const fitWidth = () => setManualScale(null)

  /** Render the invoice DOM to a PNG blob — fully captured (no clipping). */
  const renderInvoicePNG = React.useCallback(async (trackingLink = null, active = () => true) => {
    const node = printRef.current
    if (!node) throw new Error('Faktur belum siap')

    // Wait for fonts to load before capture (prevents reflow during render).
    // Muat eksplisit semua bobot Open Sans yang dipakai invoice agar PNG tidak
    // jatuh ke fallback (yang bikin badge & teks bergeser).
    try {
      if (document.fonts?.load) {
        await Promise.all([
          document.fonts.load('400 12px "Open Sans"'),
          document.fonts.load('600 12px "Open Sans"'),
          document.fonts.load('700 12px "Open Sans"'),
          document.fonts.load('800 22px "Open Sans"'),
        ])
      }
      if (document.fonts?.ready) await document.fonts.ready
    } catch {}
    // Tunggu semua gambar (logo) selesai dimuat sebelum capture.
    try {
      const imgs = Array.from(node.querySelectorAll('img'))
      await Promise.all(imgs.map(img => img.complete
        ? Promise.resolve()
        : img.decode().catch(() => {})))
    } catch {}
    // Capture after layout. A closed menu must not render an obsolete invoice.
    await new Promise(r => requestAnimationFrame(r))
    await new Promise(r => requestAnimationFrame(r))
    if (!active() || node !== printRef.current) return null

    // CRITICAL — use scrollWidth/scrollHeight to capture the ENTIRE invoice content,
    // not just what's currently visible inside the modal's scrollable preview area.
    // offsetHeight would be wrong if a parent uses overflow:hidden, but scrollHeight
    // always reflects the natural content height of the element.
    const width = Math.max(node.offsetWidth, node.scrollWidth, 720)
    const height = Math.max(node.offsetHeight, node.scrollHeight)

    const captureScale = 3
    const canvas = await html2canvas(node, {
      backgroundColor: '#ffffff',
      scale: captureScale,
      useCORS: true,
      allowTaint: true,
      logging: false,
      width,
      height: height + (trackingLink ? trackingFooterHeight : 0),
      // Window dimensions must be at least as big as the element so layout fits
      windowWidth: Math.max(width, window.innerWidth, document.documentElement.scrollWidth),
      windowHeight: Math.max(height, window.innerHeight, document.documentElement.scrollHeight),
      scrollX: 0,
      scrollY: -window.scrollY,
      onclone: (clonedDoc, clone) => {
        // Use the cloned target, even when the offscreen invoice has no print id.
        restoreInvoiceCustomer(clone, customerName)
        clone.style.width = width + 'px'
        clone.style.minWidth = width + 'px'
        clone.style.maxWidth = 'none'
        clone.style.height = 'auto'
        clone.style.maxHeight = 'none'
        clone.style.overflow = 'visible'
        clone.style.boxShadow = 'none'
        clone.style.margin = '0'
        clone.style.transform = 'none'
        // Also relax constraints on parent containers in the cloned doc so
        // nothing clips the invoice from above.
        let parent = clone.parentElement
        while (parent && parent !== clonedDoc.body) {
          parent.style.overflow = 'visible'
          parent.style.maxHeight = 'none'
          parent.style.height = 'auto'
          parent.style.animation = 'none'
          parent.style.transform = 'none'   // netralkan scale preview → PNG full size
          parent.style.width = 'auto'
          parent = parent.parentElement
        }
      },
    })

    if (trackingLink) drawTrackingFooter(canvas, trackingLink, captureScale)
    const blob = await new Promise((resolve) => {
      canvas.toBlob(b => resolve(b), 'image/png')
    })
    if (!blob) throw new Error('Gagal membuat PNG')
    return blob
  }, [customerName])

  const { file, mode, run, busy, info: shareInfo, setInfo: setShareInfo } =
    useInvoiceShare(t, issuerName, renderInvoicePNG, onShareAction)
  const [testPhone, setTestPhone] = useState(null)
  useEffect(() => { setTestPhone(null) }, [file, background])
  const recipient = testPhone ?? file?.phone ?? ''
  const showCaption = file?.captionUrl && (mode === 'caption' || shareInfo?.caption || shareInfo?.fallback)
  const destination = showCaption ? file.captionUrl(recipient) : null
  const sharing = busy || downloading
  const shareTitle = invoiceShareLabel(showCaption ? 'caption' : mode, file?.link
    ? 'Bagikan faktur dan progres lewat WhatsApp' : 'Bagikan faktur lewat WhatsApp')
  const copyText = async part => {
    const ok = await copyToClipboard(part === 'caption' ? file.text : file.link)
    if (!file.job.active) return
    setShareInfo(prev => ({
      ...prev, copied: ok ? part : null, manualCopy: ok ? null : part,
      text: !ok ? 'Pilih lalu salin teks di bawah.'
        : part === 'caption' ? 'Tempel teks ini di kolom keterangan foto WhatsApp.' : 'Tautan progres disalin.',
      kind: ok ? 'success' : 'error',
    }))
  }

  const handlePrint = () => {
    const clone = printRef.current?.cloneNode(true)
    try {
      restoreInvoiceCustomer(clone, customerName)
    } catch (err) {
      setShareInfo({ kind: 'error', text: err.message })
      return
    }
    const content = clone.outerHTML
    const win = window.open('', '_blank', 'width=900,height=1200')
    if (!win) return
    win.document.write(`
      <!DOCTYPE html>
      <html lang="id" translate="no" class="notranslate"><head>
      <meta charset="UTF-8" /><meta name="google" content="notranslate" />
      <title>Faktur ${t.invoiceNo}</title>
      <style>
        @import url('https://fonts.googleapis.com/css2?family=Syne:wght@500;600;700;800&family=DM+Sans:wght@400;500;600;700&family=Bree+Serif&family=Sora:wght@600;700;800&family=Space+Grotesk:wght@500;600;700&family=Inter:wght@500;600;700&family=Open+Sans:wght@400;600;700;800&display=swap');
        * { margin: 0; padding: 0; box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        html, body { background: #f1f1f5; }
        body { font-family: 'DM Sans', sans-serif; color: #1a1a25; padding: 24px; display: flex; justify-content: center; }
        @media print { @page { size: A4; margin: 12mm; } body { background: #fff; padding: 0; } }
      </style></head><body>${content}</body></html>
    `)
    win.document.close()
    win.focus()
    setTimeout(() => { win.print(); win.close() }, 600)
  }

  const handleDownloadPNG = async () => {
    if (sharing) return
    setDownloading(true)
    try {
      const blob = file?.blob || await renderInvoicePNG()
      if (!blob) return
      downloadFile(`Faktur-${t.invoiceNo}.png`, blob, 'image/png')
      setShareInfo({ kind: 'success', text: 'PNG berhasil diunduh', fallback: shareInfo?.fallback, caption: showCaption })
    } catch (err) {
      setShareInfo({ kind: 'error', text: err.message || 'Gagal mengunduh faktur.' })
    } finally {
      setDownloading(false)
    }
  }

  // Status badge color
  const badgeBg = status?.color === 'green' ? 'rgba(16,217,138,0.12)'
    : status?.color === 'accent' ? 'rgba(139,92,246,0.12)'
    : status?.color === 'amber' ? 'rgba(245,158,11,0.12)'
    : 'rgba(59,130,246,0.12)'

  return (
    <div aria-hidden={background || undefined} inert={background ? '' : undefined}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      style={background
        ? { left: '-10000px', right: 'auto', width: 780, pointerEvents: 'none' }
        : { background: 'rgba(0,0,0,0.78)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)' }}>
      <div className="animate-scaleIn rounded-2xl overflow-hidden w-full flex flex-col" style={{
        background: 'var(--bg-elevated)',
        border: '1px solid var(--border-strong)',
        boxShadow: '0 24px 80px rgba(0,0,0,0.6)',
        maxWidth: 760, maxHeight: '94dvh',
      }}>
        {/* Toolbar */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 flex-shrink-0 gap-2"
          style={{ borderBottom: '1px solid var(--border)' }}>
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
              style={{ background: 'rgba(139,92,246,0.15)', border: '1px solid rgba(139,92,246,0.25)' }}>
              <FileText size={16} style={{ color: 'var(--accent-light)' }} />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm truncate" style={{ fontFamily: 'Syne', color: 'var(--text-primary)' }}>
                Pratinjau Faktur
              </div>
              <div className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                {t.invoiceNo}
              </div>
            </div>
          </div>
          <div className="flex gap-2 flex-shrink-0">
            <button onClick={() => showCaption ? run('caption', recipient) : run()} disabled={!mode || sharing}
              className="flex items-center gap-2 px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold btn-press disabled:opacity-70"
              style={{
                background: 'linear-gradient(135deg, #25d366, #128c7e)',
                color: '#fff', fontFamily: 'Syne',
                boxShadow: '0 4px 14px rgba(37,211,102,0.3)',
              }}
              title={shareTitle} aria-label={shareTitle}>
              {!mode || sharing ? <Loader2 size={13} className="animate-spin" /> : <MessageCircle size={13} />}
              <span className="hidden sm:inline">{!mode || sharing ? 'Memproses…' : mode === 'retry' ? 'Coba lagi' : showCaption ? 'WA + teks' : 'WhatsApp'}</span>
            </button>
            <button onClick={handleDownloadPNG} disabled={sharing || !mode}
              className="flex items-center justify-center w-9 h-9 rounded-xl btn-press disabled:opacity-70"
              style={{ background: 'var(--bg-card)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
              title="Unduh PNG">
              <Download size={14} />
            </button>
            <button onClick={handlePrint}
              className="flex items-center gap-2 px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold btn-press"
              style={{
                background: 'linear-gradient(135deg, var(--accent), #6366f1)',
                color: '#fff', fontFamily: 'Syne',
                boxShadow: '0 4px 14px rgba(139,92,246,0.3)',
              }}>
              <Printer size={13} />
              <span className="hidden sm:inline">Cetak</span>
            </button>
            <button onClick={onClose} aria-label="Tutup invoice"
              className="w-9 h-9 flex items-center justify-center rounded-xl btn-press flex-shrink-0"
              style={{ background: 'var(--bg-card)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}>
              <X size={14} />
            </button>
          </div>
        </div>

        {(shareInfo || (file && (mode !== 'native' || file.captionUrl))) && (
          <div className="px-4 py-3 flex-shrink-0 text-xs leading-relaxed max-h-[40dvh] overflow-y-auto"
            style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg-card)', color: 'var(--text-primary)' }}>
            {showCaption && <>
              <label htmlFor="invoice-wa-phone" className="font-semibold">Nomor WhatsApp tujuan</label>
              <div className="flex gap-2 my-1.5">
                <input id="invoice-wa-phone" type="tel" autoComplete="off" placeholder="08… atau +62…"
                  className="flex-1 min-w-0 rounded-lg px-3 py-2 text-base sm:text-sm"
                  style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)' }}
                  value={recipient} disabled={sharing}
                  onChange={e => { setTestPhone(e.target.value); setShareInfo({ caption: true }) }} />
                <button type="button" disabled={sharing || !destination}
                  onClick={() => run('caption', recipient)}
                  className="bg-emerald-700 text-white rounded-lg px-3 font-semibold disabled:opacity-50">
                  Buka WhatsApp
                </button>
              </div>
              {recipient && !destination && <p className="text-amber-400">Periksa nomor HP Indonesia.</p>}
              {!shareInfo?.destination && <p style={{ color: 'var(--text-secondary)' }}>
                Bisa pakai nomor sendiri untuk tes. Nomor pelanggan tidak berubah.
              </p>}
            </>}
            <p role="status" style={shareInfo?.kind === 'error' ? { color: '#ff7286' } : undefined}>
              {shareInfo?.text || (showCaption
                ? 'Tunggu tautan progres muncul di percakapan. Tempel gambar sekali (⌘V, Ctrl+V, atau Tempel) agar teks menjadi keterangan gambar.'
                : mode === 'native' ? 'Jika teks tidak ikut saat berbagi, gunakan WhatsApp + teks.'
                : mode === 'clipboard' ? 'Klik WhatsApp lalu tempel gambar di percakapan sebelum mengirim.'
                : 'Peramban ini hanya dapat membuka pesan WhatsApp dan mengunduh gambar secara terpisah.')}
            </p>
            {file && !file.link && <p>Faktur ini belum memiliki tautan progres.</p>}
            {file && (shareInfo?.fallback || mode === 'manual' || file.link) &&
              <div className="flex items-center flex-wrap gap-x-4 gap-y-2 pt-2 font-semibold">
                {file.captionUrl && !showCaption &&
                  <button className="text-emerald-400" disabled={sharing} onClick={() => setShareInfo({ caption: true })}>WhatsApp + teks</button>}
                {showCaption && file.share &&
                  <button disabled={sharing} onClick={() => run('native')}>Bagikan lewat perangkat</button>}
                {!file.captionUrl && shareInfo?.fallback && file.copyImage && mode === 'native' &&
                  <button disabled={sharing} onClick={() => run('clipboard')}>Salin gambar &amp; buka WhatsApp</button>}
                {(shareInfo?.fallback || mode === 'manual') && <>
                  {(!showCaption || destination) && <a className="text-emerald-400" href={destination || file.waUrl}
                    target="_blank" rel="noopener noreferrer">{showCaption ? 'Buka ulang percakapan' : 'Buka percakapan WhatsApp'}</a>}
                  <button disabled={sharing} onClick={handleDownloadPNG}>Unduh gambar</button>
                </>}
                {file.link && <button type="button" disabled={sharing} onClick={() => copyText('caption')}>
                  {shareInfo?.copied === 'caption' ? 'Teks disalin' : 'Salin teks'}</button>}
                {file.link && <button className="text-violet-300" type="button" disabled={sharing} onClick={() => copyText('link')}>
                  {shareInfo?.copied === 'link' ? 'Tautan disalin' : 'Salin tautan progres'}</button>}
                {shareInfo?.manualCopy === 'link' && <input aria-label="Tautan progres" readOnly className="w-full"
                  value={file.link} onFocus={event => event.target.select()}/>}
                {shareInfo?.manualCopy === 'caption' && <textarea aria-label="Teks WhatsApp" readOnly className="w-full"
                  value={file.text} onFocus={event => event.target.select()}/>}
              </div>}
          </div>
        )}

        {/* Zoom controls — hanya mobile/tablet (desktop tidak berubah) */}
        <div className="md:hidden flex items-center justify-center gap-2 px-4 py-2 flex-shrink-0"
          style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg-elevated)' }}>
          <button onClick={zoomOut} className="w-8 h-8 rounded-lg flex items-center justify-center btn-press"
            style={{ background: 'var(--bg-card)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
            title="Perkecil">
            <Minus size={14} />
          </button>
          <span className="text-xs font-bold tabular-nums" style={{ color: 'var(--text-secondary)', fontFamily: 'Syne', minWidth: 44, textAlign: 'center' }}>
            {Math.round(scale * 100)}%
          </span>
          <button onClick={zoomIn} className="w-8 h-8 rounded-lg flex items-center justify-center btn-press"
            style={{ background: 'var(--bg-card)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
            title="Perbesar">
            <Plus size={14} />
          </button>
          <button onClick={fitWidth} className="flex items-center gap-1.5 px-3 h-8 rounded-lg text-xs font-semibold btn-press"
            style={{ background: 'rgba(139,92,246,0.12)', color: 'var(--accent-light)', border: '1px solid rgba(139,92,246,0.3)', fontFamily: 'Syne' }}
            title="Paskan ke lebar layar">
            <Maximize2 size={12} /> Fit
          </button>
        </div>

        {/* Invoice render area — viewport yang men-scale preview */}
        <div
          ref={viewportRef}
          className="overflow-auto p-4 sm:p-8"
          style={{
            background: '#1c1c28',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-x pan-y pinch-zoom',
          }}
        >
          {/* Sizing wrapper: mengambil dimensi TER-SCALE supaya tidak ada
              overflow & scroll sesuai ukuran tampil. */}
          <div style={{
            width: Math.round(INVOICE_W * scale),
            // fallback tinggi sebelum diukur supaya tidak collapse 1 frame
            height: Math.round(((contentH || INVOICE_W * 1.4) + (file?.link ? trackingFooterHeight : 0)) * scale),
            margin: '0 auto',
            position: 'relative',
          }}>
            {/* Scale wrapper — transform DI SINI, bukan di printRef, supaya
                print & html2canvas tetap ukuran asli 720px. */}
            <div style={{
              position: 'absolute', top: 0, left: 0,
              width: INVOICE_W,
              transformOrigin: 'top left',
              transform: `scale(${scale})`,
            }}>
          {/* IMPORTANT: this is the node captured by html2canvas.
              No `overflow: hidden`, no absolute decorations, plenty of padding. */}
          <div
            ref={printRef}
            id={background ? undefined : 'invoice-print'}
            lang="id" translate="no" className="notranslate"
            style={{
              // FIXED desktop width — invoice must look identical on PC, Android, iPhone
              width: 720,
              minWidth: 720,
              background: '#ffffff',
              color: '#1a1a25',
              borderRadius: 16,
              padding: '0 40px 64px',
              fontFamily: 'DM Sans, sans-serif',
              boxShadow: '0 16px 48px rgba(0,0,0,0.25)',
              position: 'relative',
              boxSizing: 'border-box',
              wordBreak: 'normal',
              overflowWrap: 'break-word',
              flexShrink: 0,
            }}
          >
            {/* Top gradient strip — always desktop */}
            <div style={{
              height: 8,
              margin: '0 -40px 36px',
              background: 'linear-gradient(90deg, #a3ff3a 0%, #06d6f5 35%, #6e3aff 65%, #ff2dbe 100%)',
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
            }} />

            {/* Header: Logo + Invoice meta — always desktop layout */}
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 24,
              marginBottom: 32,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <Logo size={68} customSrc={STORE_INFO.invoiceLogo} onLight />
                <div>
                  <div style={{
                    fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 24,
                    color: '#0a0a0f', letterSpacing: '-0.02em', lineHeight: 1.1,
                  }}>
                    {issuerName}
                  </div>
                  <div style={{ fontSize: 12, color: '#6b6b80', marginTop: 3, fontStyle: 'italic' }}>
                    {tagline}
                  </div>
                </div>
              </div>

              <div style={{ textAlign: 'right' }}>
                <div style={{
                  fontFamily: 'Syne, sans-serif', fontWeight: 800, fontSize: 36,
                  color: '#0a0a0f', letterSpacing: '-0.03em', lineHeight: 1,
                }}>
                  INVOICE
                </div>
                <div style={{
                  fontSize: 13, fontWeight: 700, color: '#8b5cf6',
                  marginTop: 6, fontFamily: 'DM Sans',
                }}>
                  #{t.invoiceNo}
                </div>
                <div style={{ marginTop: 8 }}>
                  <StatusBadge label={statusLabel} hex={status?.hex || '#3b82f6'} bg={badgeBg} />
                </div>
              </div>
            </div>

            {/* From / To / Date cards — always 3 columns */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr 1fr',
              gap: 14,
              marginBottom: 28,
            }}>
              <div style={{ padding: 16, borderRadius: 12, background: '#f8f8fb', border: '1px solid #ececf2' }}>
                <div style={infoLabel}>Dari</div>
                <div style={{ fontFamily: '"Open Sans", sans-serif', fontSize: 13, fontWeight: 700, color: '#1a1a25', marginBottom: 6 }}>
                  {issuerName}
                </div>
                <div style={{ fontFamily: '"Open Sans", sans-serif', fontWeight: 400, fontSize: 10.5, color: '#55556a', lineHeight: 1.5 }}>
                  {issuerAddress}
                </div>
                <div style={{ fontFamily: '"Open Sans", sans-serif', fontWeight: 400, fontSize: 10.5, color: '#55556a', marginTop: 6 }}>
                  {issuerPhone}
                </div>
              </div>

              <div style={{ padding: 16, borderRadius: 12, background: '#f8f8fb', border: '1px solid #ececf2' }}>
                <div style={infoLabel}>Ditagihkan Kepada</div>
                <div data-invoice-customer="" style={{ fontFamily: '"Open Sans", sans-serif', fontSize: 13, fontWeight: 700, color: '#1a1a25', marginBottom: 6 }}>
                  {customerName}
                </div>
                {t.customerPhone && (
                  <div style={{ fontFamily: '"Open Sans", sans-serif', fontWeight: 400, fontSize: 10.5, color: '#55556a' }}>{t.customerPhone}</div>
                )}
                <div style={{ fontFamily: '"Open Sans", sans-serif', fontWeight: 400, fontSize: 10.5, color: '#55556a', marginTop: 6 }}>Pelanggan</div>
              </div>

              <div style={{ padding: 16, borderRadius: 12, background: '#f8f8fb', border: '1px solid #ececf2' }}>
                <div style={infoLabel}>Detail</div>
                <DetailRow k="Tanggal" v={formatDateTime(t.date)} />
                <DetailRow k="Pembayaran" v={PAYMENT_LABEL[t.paymentMethod] || t.paymentMethod} />
                {/* Hanya tampil untuk Hutang / Tempo (cash/transfer/qris tidak butuh tempo) */}
                {isHutang && t.dueDate && (
                  <DetailRow
                    k="Jatuh Tempo"
                    v={new Date(t.dueDate).toLocaleDateString('id-ID', {
                      day: '2-digit', month: '2-digit', year: 'numeric',
                    })}
                  />
                )}
                {t.cashier && <DetailRow k="Kasir" v={t.cashier} />}
              </div>
            </div>

            {/* Items table */}
            <div style={{
              borderRadius: 12,
              overflow: 'visible',
              border: '1px solid #ececf2',
              marginBottom: 24,
              background: '#fff',
            }}>
              {/* Header — always 5 columns desktop */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: '40px 1fr 60px 120px 130px',
                gap: 12,
                padding: '14px 18px',
                background: '#f8f8fb',
                fontSize: 11,
                fontWeight: 700,
                color: '#55556a',
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                fontFamily: 'Syne',
                borderBottom: '1px solid #ececf2',
              }}>
                <span>#</span>
                <span>Produk</span>
                <span style={{ textAlign: 'center' }}>Jumlah</span>
                <span style={{ textAlign: 'right' }}>Harga</span>
                <span style={{ textAlign: 'right' }}>Subtotal</span>
              </div>
              {(t.items || []).map((item, i) => {
                const unit = (item.unit || 'pcs').toLowerCase()
                // qty formatted Indonesian (1,5 / 2,75 / 3)
                const qtyNum = Number(item.qty) || 0
                const qtyDisplay = (unit === 'meter' || unit === 'yard')
                  ? (Number.isInteger(qtyNum)
                      ? String(qtyNum)
                      : qtyNum.toFixed(2).replace(/\.?0+$/, '')).replace('.', ',')
                  : String(Math.round(qtyNum))
                const unitLabel = unit === 'meter' ? 'Meter' : unit === 'yard' ? 'yd' : 'Buah'
                return (
                  <div key={i} style={{
                    display: 'grid',
                    gridTemplateColumns: '40px 1fr 60px 120px 130px',
                    gap: 12,
                    padding: '16px 18px',
                    fontSize: 12,
                    borderBottom: i < t.items.length - 1 ? '1px solid #ececf2' : 'none',
                    alignItems: 'center',
                  }}>
                    <span style={{
                      fontSize: 11, fontWeight: 700, color: '#8b5cf6', fontFamily: 'Syne',
                    }}>
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <span style={{
                      fontWeight: 600, color: '#1a1a25', lineHeight: 1.4,
                      wordBreak: 'normal',
                      overflowWrap: 'break-word',
                      whiteSpace: 'normal',
                    }}>
                      {item.name}
                      <QtyBadge text={`${qtyDisplay} ${unitLabel}`} />
                    </span>
                    <span style={{
                      textAlign: 'center', color: '#1a1a25', fontFamily: 'Syne', fontWeight: 700,
                      fontVariantNumeric: 'tabular-nums',
                    }}>
                      {qtyDisplay}
                    </span>
                    <span style={{
                      textAlign: 'right', color: '#55556a', whiteSpace: 'nowrap',
                      fontVariantNumeric: 'tabular-nums',
                    }}>
                      {formatRupiah(item.price)}
                    </span>
                    <span style={{
                      textAlign: 'right', fontWeight: 700, color: '#1a1a25',
                      fontFamily: 'Syne', whiteSpace: 'nowrap',
                      fontVariantNumeric: 'tabular-nums',
                    }}>
                      {formatRupiah(qtyNum * item.price)}
                    </span>
                  </div>
                )
              })}
            </div>

            {/* Bank + Summary — always 2 columns desktop */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: isHutang ? '1fr 1.15fr' : '1fr 1fr',
              gap: 18,
              marginBottom: 26,
            }}>
              {/* Bank card */}
              <div style={{
                padding: 18,
                borderRadius: 12,
                background: 'linear-gradient(135deg, #f8f8fb 0%, #f1f1f5 100%)',
                border: '1px solid #ececf2',
                display: 'flex', flexDirection: 'column', justifyContent: 'center',
                minWidth: 0,
              }}>
                <div style={{ ...infoLabel, marginBottom: 10 }}>
                  Pembayaran lewat transfer
                </div>
                <div style={{
                  background: '#0a0a0f',
                  color: '#fff',
                  padding: '16px',
                  borderRadius: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  alignItems: 'flex-start',
                  gap: 6,
                  minHeight: 96,
                  fontFamily: '"Open Sans", sans-serif',
                }}>
                  <div style={{
                    fontSize: 12.5, color: '#a3ff3a', letterSpacing: '0.04em',
                    fontFamily: '"Open Sans", sans-serif', fontWeight: 700, lineHeight: 1.1,
                  }}>
                    {bank.name || '-'}
                  </div>
                  <div style={{
                    fontSize: 22, color: '#fff', letterSpacing: 2,
                    fontFamily: '"Open Sans", sans-serif', fontWeight: 800, lineHeight: 1.1,
                    wordBreak: 'break-all',
                  }}>
                    {bank.number || '-'}
                  </div>
                  <div style={{
                    fontSize: 13, color: '#e0e0e8', fontFamily: '"Open Sans", sans-serif', fontWeight: 700, lineHeight: 1.1,
                  }}>
                    a.n. {bank.holder || '-'}
                  </div>
                </div>
              </div>

              {/* Total summary — Hutang mode emphasizes SISA TAGIHAN */}
              <div style={{
                padding: 20,
                borderRadius: 12,
                background: (t.remaining || 0) > 0
                  ? 'linear-gradient(135deg, #0a0a0f 0%, #2d1a0a 100%)'   // hutang: dark + orange glow
                  : 'linear-gradient(135deg, #0a0a0f 0%, #1a0a2e 100%)',   // lunas: dark + purple
                color: '#fff',
                minWidth: 0,
                position: 'relative',
                // Use clip-path instead of overflow:hidden so html2canvas can capture full element
                clipPath: 'inset(0 round 12px)',
              }}>
                {/* Soft glow accent untuk hutang — merah halus selaras SISA TAGIHAN */}
                {(t.remaining || 0) > 0 && (
                  <div style={{
                    position: 'absolute',
                    top: -40, right: -40,
                    width: 160, height: 160,
                    borderRadius: '50%',
                    background: 'radial-gradient(circle, rgba(239,68,68,0.22), transparent 70%)',
                    pointerEvents: 'none',
                  }} />
                )}

                <div style={{ position: 'relative' }}>
                  {/* Subtotal */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 8 }}>
                    <span style={{ color: '#8888a8' }}>Subtotal</span>
                    <span style={{ color: '#f0f0f8', fontWeight: 600 }}>{formatRupiah(t.subtotal)}</span>
                  </div>

                  {/* Diskon — orange/amber (pengurang harga, bukan peringatan) */}
                  {t.discount > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 8 }}>
                      <span style={{ color: '#8888a8' }}>Diskon</span>
                      <span style={{ color: '#f59e0b', fontWeight: 600 }}>−{formatRupiah(t.discount)}</span>
                    </div>
                  )}

                  {/* Divider */}
                  <div style={{
                    height: 1,
                    background: 'rgba(255,255,255,0.1)',
                    margin: '12px 0',
                  }} />

                  {/* TOTAL — Sora ExtraBold, 10-15% smaller than before */}
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: (t.remaining || 0) > 0 ? 14 : 4,
                    gap: 6,
                  }}>
                    <span style={{
                      fontSize: 12, fontWeight: 700, color: '#a78bfa',
                      textTransform: 'uppercase', letterSpacing: '0.08em', fontFamily: 'Syne',
                    }}>
                      Total
                    </span>
                    <span style={{
                      // Hutang: tegas tapi tidak dominan
                      // Lunas: tetap dominan
                      fontSize: (t.remaining || 0) > 0 ? 19 : 26,
                      fontWeight: 800,
                      color: (t.remaining || 0) > 0 ? '#e0e0e8' : '#fff',
                      fontFamily: '"Sora", "Syne", sans-serif',
                      letterSpacing: '-0.02em',
                      whiteSpace: 'nowrap',
                      fontVariantNumeric: 'tabular-nums',
                    }}>
                      {formatRupiah(t.total)}
                    </span>
                  </div>

                  {/* HUTANG SECTION — DP + SISA TAGIHAN (focus utama) */}
                  {(t.remaining || 0) > 0 && (
                    <>
                      <div style={{
                        height: 1,
                        background: 'rgba(239,68,68,0.22)',   // ← merah halus menyatu dgn SISA TAGIHAN
                        margin: '8px 0',
                      }} />

                      {/* DP DIBAYAR — Inter SemiBold, ukuran normal */}
                      <div style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'baseline',
                        marginBottom: 10,                       // ← tighter (was 14)
                      }}>
                        <span style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: '#8888a8',
                          textTransform: 'uppercase',
                          letterSpacing: '0.08em',
                          fontFamily: 'Syne',
                        }}>
                          DP Dibayar
                        </span>
                        <span style={{
                          fontSize: 17,
                          fontWeight: 600,
                          color: '#10d98a',
                          fontFamily: '"Inter", "DM Sans", sans-serif',
                          letterSpacing: '-0.01em',
                          whiteSpace: 'nowrap',
                          fontVariantNumeric: 'tabular-nums',
                        }}>
                          {formatRupiah(t.paid ?? t.dp ?? 0)}
                        </span>
                      </div>

                      {/* Jatuh Tempo dipindah hanya ke kartu Detail (kiri atas)
                          agar panel total tetap fokus ke: Total / DP / Sisa */}

                      {/* SISA TAGIHAN — HERO BLOCK (RED EMPHASIS)
                          • Font ~ 24px = TOTAL × 1.26 (spec: 15-25% lebih besar)
                          • Warna merah agar customer langsung fokus ke nominal
                            yang harus dibayar — lebih mencolok daripada amber */}
                      <div style={{
                        background: 'linear-gradient(135deg, rgba(239,68,68,0.18), rgba(220,38,38,0.10))',
                        border: '1px solid rgba(239,68,68,0.45)',
                        borderRadius: 12,
                        padding: '20px',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'center',
                        alignItems: 'flex-start',
                        gap: 12,
                        marginTop: -2,
                        boxShadow: '0 0 24px rgba(239,68,68,0.18)',
                      }}>
                        <div style={{
                          fontSize: 11,
                          fontWeight: 800,
                          color: '#ef4444',
                          textTransform: 'uppercase',
                          letterSpacing: '0.14em',
                          fontFamily: 'Syne',
                          lineHeight: 1,
                        }}>
                          Sisa Tagihan
                        </div>
                        <div style={{
                          // ~24px = 19 × 1.26 (sesuai spec 15-25% bigger than TOTAL)
                          fontSize: 24,
                          fontWeight: 800,
                          color: '#ef4444',
                          fontFamily: '"Space Grotesk", "Sora", "Syne", sans-serif',
                          letterSpacing: '-0.02em',
                          lineHeight: 1,
                          whiteSpace: 'nowrap',
                          textShadow: '0 0 20px rgba(239,68,68,0.5)',
                          fontVariantNumeric: 'tabular-nums',
                        }}>
                          {formatRupiah(t.remaining)}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div style={{
              borderTop: '2px dashed #ececf2',
              paddingTop: 20,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-end',
              gap: 18,
              flexWrap: 'wrap',
            }}>
              <div style={{ flex: 1, minWidth: 240 }}>
                <div style={infoLabel}>Catatan</div>
                <div style={{
                  fontFamily: '"Open Sans", sans-serif', fontWeight: 700, fontSize: 11.5, color: '#1a1a25',
                  lineHeight: 1.45, letterSpacing: 0, wordSpacing: 'normal', whiteSpace: 'pre-line',
                  textTransform: 'none',
                }}>
                  {'Terima Kasih atas Kepercayaan Anda\nKami Akan Melayani Anda Dengan Sepenuh Hati'}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ ...infoLabel, marginBottom: 28 }}>Tanda Tangan</div>
                <div style={{
                  borderTop: '1px solid #c5c5d0',
                  paddingTop: 6,
                  minWidth: 160,
                  fontSize: 11, fontWeight: 600, color: '#1a1a25', fontFamily: 'Syne',
                }}>
                  {issuerName}
                </div>
              </div>
            </div>

            {/* Bottom strip */}
            <div style={{
              marginTop: 28,
              textAlign: 'center',
              fontSize: 10,
              color: '#a8a8b8',
              fontFamily: 'Syne',
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
            }}>
              ✦ Diterbitkan oleh {issuerName} ✦
            </div>
          </div>
              {file?.link && !background && <TrackingPreview link={file.link} width={INVOICE_W} />}
            </div>{/* /scale wrapper */}
          </div>{/* /sizing wrapper */}
        </div>
      </div>
    </div>
  )
}

// Keep the preview footer outside the captured node so the PNG has one QR.
function TrackingPreview({ link, width }) {
  const ref = useRef(null)
  useEffect(() => {
    drawTrackingFooter(ref.current, link, 3)
  }, [link])
  return <canvas ref={ref} width={width * 3} height={trackingFooterHeight * 3}
    aria-label="QR progres pesanan" style={{ display: 'block', width, height: trackingFooterHeight }} />
}

const infoLabel = {
  fontSize: 10,
  fontWeight: 700,
  color: '#8888a8',
  textTransform: 'uppercase',
  letterSpacing: '0.08em',
  fontFamily: 'Syne',
  marginBottom: 8,
}

function DetailRow({ k, v }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, marginBottom: 5, fontFamily: '"Open Sans", sans-serif' }}>
      <span style={{ color: '#8888a8' }}>{k}</span>
      <span style={{ color: '#1a1a25', fontWeight: 600, textAlign: 'right' }}>{v}</span>
    </div>
  )
}

// ── Badge reusable (dipakai preview & PNG yang sama) ──
// Centering pakai HEIGHT === LINE-HEIGHT (inline-block) — satu-satunya teknik
// yang dirender konsisten oleh browser DAN html2canvas. Hindari flex align-items
// (sering top-align di PNG), transform, dan absolute.
// Centering pakai PADDING SIMETRIS + line-height:1 (tanpa height tetap). Ini
// dirender konsisten browser DAN html2canvas — teks tidak naik/turun di PNG.
const _badgeBase = {
  display: 'inline-block',
  boxSizing: 'border-box',
  textAlign: 'center',
  verticalAlign: 'middle',
  whiteSpace: 'nowrap',
  lineHeight: 1,
  fontFamily: '"Open Sans", sans-serif',
  fontWeight: 700,
  textTransform: 'uppercase',
}
function StatusBadge({ label, hex, bg }) {
  return (
    <span style={{
      ..._badgeBase,
      padding: '8px 16px', borderRadius: 999, minWidth: 76,
      fontSize: 11, letterSpacing: '0.04em',
      background: bg, color: hex, border: `1px solid ${hex}33`,
    }}>{label}</span>
  )
}
function QtyBadge({ text }) {
  return (
    <span style={{
      ..._badgeBase,
      marginLeft: 8, padding: '5px 10px', borderRadius: 6,
      fontSize: 10, letterSpacing: '0.04em',
      color: '#8b5cf6', background: 'rgba(139,92,246,0.10)', border: '1px solid rgba(139,92,246,0.18)',
    }}>{text}</span>
  )
}
