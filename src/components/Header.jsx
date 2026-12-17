import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Menu, Clock, RotateCw, Settings as SettingsIcon, LogOut, BookOpen, ChevronDown, Plus, Check } from 'lucide-react'
import { useToast } from './Toast'
import Modal from './Modal'

// ── Selector Book (multi-brand) di header ──
// PENTING: dropdown & modal di-PORTAL ke document.body. <header> punya
// backdrop-filter yang membuat elemen position:fixed/absolute "terkurung" di
// dalam header (containing block) → popup terpotong & modal kepencet. Portal
// ke body melepaskannya supaya selalu tampil paling depan & bisa diklik.
function BookSelector({ books = [], activeBookId, onSelectBook, onAddBook, canManage }) {
  const [open, setOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [form, setForm] = useState({ name: '', brandName: '', prefix: '' })
  const [busy, setBusy] = useState(false)
  const [pos, setPos] = useState({ top: 56, right: 12 })
  const btnRef = useRef(null)
  const toast = useToast()
  const active = books.find(b => b.id === activeBookId)
  const label = active ? (active.name || active.brand_name) : 'Semua Book'
  // Badge brand-aware: SKUPY ungu/hijau, THEWA emas, lainnya netral.
  const brandTheme = (() => {
    const k = (active?.name || active?.brand_name || '').toUpperCase()
    if (!active) return { border: 'rgba(148,163,184,0.35)', icon: 'var(--text-muted)', text: 'var(--text-primary)', bg: 'var(--bg-card)' }
    if (k.includes('SKUPY')) return { border: 'rgba(139,92,246,0.55)', icon: '#a78bfa', text: '#c4b5fd', bg: 'rgba(139,92,246,0.10)' }
    if (k.includes('THEWA')) return { border: 'rgba(191,161,74,0.6)', icon: '#d4af37', text: '#e6c860', bg: 'rgba(191,161,74,0.10)' }
    return { border: 'rgba(99,102,241,0.5)', icon: '#818cf8', text: '#a5b4fc', bg: 'rgba(99,102,241,0.10)' }
  })()
  if (!books || books.length === 0) return null // fitur Book belum aktif (migrasi belum jalan)

  const toggle = () => {
    if (open) { setOpen(false); return }
    const r = btnRef.current?.getBoundingClientRect()
    if (r) setPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) })
    setOpen(true)
  }
  const submit = async () => {
    const name = (form.name || '').trim()
    if (!name) { toast.error('Nama book wajib'); return }
    setBusy(true)
    const r = await onAddBook?.({ name, brandName: (form.brandName || '').trim() || name, prefix: (form.prefix || '').trim() })
    setBusy(false)
    if (r?.ok) { toast.success('Book ditambahkan'); setForm({ name: '', brandName: '', prefix: '' }); setAddOpen(false); onSelectBook?.(r.data?.id || null) }
    else toast.error(r?.error || 'Gagal menambah book')
  }

  return (
    <>
      <button ref={btnRef} onClick={toggle}
        className="flex items-center gap-1.5 rounded-xl px-2.5 h-9 btn-press"
        style={{ background: brandTheme.bg, border: `1px solid ${brandTheme.border}`, color: 'var(--text-secondary)', transition: 'background .2s, border-color .2s' }}>
        <BookOpen size={14} style={{ color: brandTheme.icon }} />
        <span className="text-xs font-bold max-w-[90px] truncate" style={{ fontFamily: 'Syne', color: brandTheme.text }}>{label}</span>
        <ChevronDown size={13} style={{ color: brandTheme.icon, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
      </button>

      {open && createPortal(
        <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 99998 }}>
          <div onClick={e => e.stopPropagation()}
            className="rounded-xl py-1"
            style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 99999, minWidth: 190, maxHeight: '60vh', overflowY: 'auto', background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', boxShadow: '0 16px 40px rgba(0,0,0,0.6)' }}>
            <button onClick={() => { onSelectBook?.(null); setOpen(false) }} className="w-full text-left px-3 py-2 text-sm flex items-center justify-between" style={{ color: 'var(--text-primary)' }}>
              Semua Book {!activeBookId && <Check size={13} style={{ color: '#10d98a' }} />}
            </button>
            {books.filter(b => b.is_active !== false).map(b => (
              <button key={b.id} onClick={() => { onSelectBook?.(b.id); setOpen(false) }} className="w-full text-left px-3 py-2 text-sm flex items-center justify-between" style={{ color: 'var(--text-primary)' }}>
                <span className="truncate">{b.name || b.brand_name}{b.prefix ? ` · ${b.prefix}` : ''}</span>
                {activeBookId === b.id && <Check size={13} style={{ color: '#10d98a' }} />}
              </button>
            ))}
            {canManage && (
              <button onClick={() => { setOpen(false); setAddOpen(true) }} className="w-full text-left px-3 py-2 text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--accent-light)', borderTop: '1px solid var(--border)' }}>
                <Plus size={13} /> Tambah Book
              </button>
            )}
          </div>
        </div>,
        document.body
      )}

      {addOpen && createPortal(
        <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Tambah Book Baru" size="sm" zIndex={100000}>
          <div className="space-y-3">
            <div><label className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Nama Book *</label><input autoFocus value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="Contoh: THEWA" className="w-full mt-1 px-3 py-2 rounded-xl text-sm" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-primary)' }} /></div>
            <div><label className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Nama Brand</label><input value={form.brandName} onChange={e => setForm(f => ({ ...f, brandName: e.target.value }))} placeholder="Default = nama book" className="w-full mt-1 px-3 py-2 rounded-xl text-sm" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-primary)' }} /></div>
            <div><label className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>Prefix Invoice (opsional)</label><input value={form.prefix} onChange={e => setForm(f => ({ ...f, prefix: e.target.value.toUpperCase() }))} placeholder="Contoh: THW" maxLength={5} className="w-full mt-1 px-3 py-2 rounded-xl text-sm" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-primary)' }} /></div>
            <button onClick={submit} disabled={busy} className="w-full py-2.5 rounded-xl text-sm font-bold btn-press" style={{ background: 'linear-gradient(135deg, var(--accent), #6366f1)', color: '#fff', fontFamily: 'Syne' }}>{busy ? 'Menyimpan…' : 'Simpan Book'}</button>
          </div>
        </Modal>,
        document.body
      )}
    </>
  )
}

const PAGE_TITLES = {
  dashboard: { title: 'Dashboard', sub: 'Statistik & ringkasan toko' },
  kasir:     { title: 'Kasir',     sub: 'Transaksi POS realtime' },
  produk:    { title: 'Produk',    sub: 'Manajemen katalog produk' },
  production: { title: 'Progres Produksi', sub: 'Dokumentasi dan pelacakan pesanan' },
  order:     { title: 'Order',     sub: 'Daftar pesanan & invoice' },
  customers: { title: 'Customers', sub: 'Database pelanggan' },
  piutang:   { title: 'Piutang',   sub: 'Hutang & cicilan customer' },
}

export default function Header({
  activePage,
  onMenuToggle,
  currentUser,
  onOpenSettings,
  onLogout,
  onRefresh, // optional override; defaults to a no-op
  books, activeBookId, onSelectBook, onAddBook, // ── Book (multi-brand) ──
}) {
  const meta = PAGE_TITLES[activePage] || PAGE_TITLES.dashboard
  const isOwner = currentUser?.role === 'owner'
  const [now, setNow] = useState(new Date())
  const [refreshing, setRefreshing] = useState(false)
  const toast = useToast()
  // Prevent overlapping refresh runs (e.g. user mashing F5)
  const inFlight = useRef(false)

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])

  const initial = (currentUser?.username || 'A')[0].toUpperCase()

  // ---------- Refresh handler (button + F5 + Ctrl+R / Cmd+R) ----------
  const doRefresh = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    setRefreshing(true)
    const infoId = toast.info('Memperbarui data...', 0)
    try {
      if (typeof onRefresh === 'function') {
        await onRefresh()
      }
      toast.remove(infoId)
      toast.success('Data berhasil diperbarui')
    } catch (err) {
      toast.remove(infoId)
      // eslint-disable-next-line no-console
      console.error('[Header] refresh failed:', err)
      toast.error('Gagal memperbarui data')
    } finally {
      // Keep the spinner up for at least ~500ms so user sees motion
      setTimeout(() => setRefreshing(false), 450)
      inFlight.current = false
    }
  }, [onRefresh, toast])

  // Bind F5 + Ctrl+R / Cmd+R as soft-refresh.
  // We DON'T preventDefault inside form fields — typing should not be hijacked.
  useEffect(() => {
    const handler = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      const isEditable = tag === 'input' || tag === 'textarea' || e.target?.isContentEditable
      // F5 — always intercept (no modifier needed)
      const isF5 = e.key === 'F5'
      // Ctrl+R / Cmd+R
      const isCtrlR = (e.ctrlKey || e.metaKey) && (e.key === 'r' || e.key === 'R')
      if (isF5 || isCtrlR) {
        // If user is editing, let F5/Ctrl+R fall through to the browser
        if (isEditable && !isF5) return
        e.preventDefault()
        doRefresh()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [doRefresh])

  return (
    <header
      className="flex items-center justify-between px-4 lg:px-6 py-3.5 flex-shrink-0"
      style={{
        background: 'rgba(17, 17, 24, 0.7)',
        backdropFilter: 'blur(16px) saturate(180%)',
        WebkitBackdropFilter: 'blur(16px) saturate(180%)',
        borderBottom: '1px solid var(--border)',
      }}
    >
      {/* Left — menu + page title */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={onMenuToggle}
          className="lg:hidden flex items-center justify-center rounded-xl flex-shrink-0"
          style={{
            width: 36, height: 36,
            background: 'var(--bg-card)',
            border: '1px solid var(--border)',
            color: 'var(--text-secondary)',
          }}
        >
          <Menu size={17} />
        </button>
        <div className="min-w-0">
          <h1 className="font-bold text-base lg:text-lg leading-tight truncate"
            style={{ fontFamily: 'Syne', color: 'var(--text-primary)' }}>
            {meta.title}
          </h1>
          <p className="text-xs truncate hidden sm:block" style={{ color: 'var(--text-muted)' }}>
            {meta.sub}
          </p>
        </div>
      </div>

      {/* Right — [Book] [Refresh] [Clock] [Admin] */}
      <div className="flex items-center gap-2 flex-shrink-0">

        {/* Book selector (multi-brand) — hanya tampil bila fitur Book aktif */}
        <BookSelector books={books} activeBookId={activeBookId} onSelectBook={onSelectBook} onAddBook={onAddBook} canManage={isOwner} />

        {/* Refresh button — premium neon purple */}
        <button
          onClick={doRefresh}
          disabled={refreshing}
          aria-label="Refresh Data"
          title="Refresh Data (F5)"
          className="relative flex items-center justify-center rounded-xl btn-press transition-all"
          style={{
            width: 36, height: 36, minWidth: 36,
            background: refreshing
              ? 'rgba(139,92,246,0.15)'
              : 'var(--bg-card)',
            border: `1px solid ${refreshing ? 'rgba(139,92,246,0.5)' : 'rgba(139,92,246,0.3)'}`,
            color: refreshing ? 'var(--accent-light)' : 'var(--text-secondary)',
            boxShadow: refreshing
              ? '0 0 16px rgba(139,92,246,0.45), inset 0 0 0 1px rgba(139,92,246,0.18)'
              : '0 0 0 rgba(139,92,246,0)',
            opacity: refreshing ? 0.95 : 1,
            cursor: refreshing ? 'progress' : 'pointer',
          }}
          onMouseEnter={(e) => {
            if (!refreshing) {
              e.currentTarget.style.boxShadow = '0 0 14px rgba(139,92,246,0.35)'
              e.currentTarget.style.borderColor = 'rgba(139,92,246,0.55)'
              e.currentTarget.style.color = 'var(--accent-light)'
            }
          }}
          onMouseLeave={(e) => {
            if (!refreshing) {
              e.currentTarget.style.boxShadow = '0 0 0 rgba(139,92,246,0)'
              e.currentTarget.style.borderColor = 'rgba(139,92,246,0.3)'
              e.currentTarget.style.color = 'var(--text-secondary)'
            }
          }}
        >
          <RotateCw
            size={15}
            className={refreshing ? 'animate-spin' : ''}
            style={{ transformOrigin: 'center' }}
          />
        </button>

        {/* Clock — visible from `sm` upward so it appears on iPhone portrait too */}
        <div className="hidden sm:flex items-center gap-2 px-3 py-2 rounded-xl"
          style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', height: 36 }}>
          <Clock size={13} style={{ color: 'var(--accent-light)' }} />
          <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)', fontFamily: 'DM Sans' }}>
            {now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
          </span>
          <span className="text-xs hidden md:inline" style={{ color: 'var(--text-muted)' }}>·</span>
          <span className="text-xs hidden md:inline" style={{ color: 'var(--text-muted)' }}>
            {now.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}
          </span>
        </div>

        {/* Admin chip — desktop (initial + name + role).
            Owner: klik buka Settings. Staff: klik = no-op (display only). */}
        <button
          onClick={isOwner ? onOpenSettings : undefined}
          className="hidden md:flex items-center gap-2 px-2 py-1 rounded-xl btn-press"
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border)',
            height: 36,
            cursor: isOwner ? 'pointer' : 'default',
          }}
          title={isOwner ? 'Pengaturan' : `${currentUser?.role || 'staff'}`}
        >
          <div className="w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold"
            style={{
              background: isOwner
                ? 'linear-gradient(135deg, #f59e0b, #ea580c)'
                : 'linear-gradient(135deg, #8b5cf6, #6366f1)',
              color: '#fff', fontFamily: 'Syne',
            }}>
            {initial}
          </div>
          <div className="hidden lg:block pr-1 text-left">
            <div className="text-xs font-semibold leading-tight"
              style={{ color: 'var(--text-primary)', fontFamily: 'Syne' }}>
              {currentUser?.name || currentUser?.username || 'Staff'}
            </div>
            <div className="text-xs leading-tight" style={{ color: 'var(--text-muted)' }}>
              {currentUser?.role || 'staff'}
            </div>
          </div>
        </button>

        {/* Logout button — selalu tampil untuk staff; owner punya via Settings/Sidebar */}
        {!isOwner && onLogout && (
          <button
            onClick={() => {
              if (window.confirm('Keluar dari aplikasi?')) onLogout()
            }}
            className="flex items-center justify-center rounded-xl"
            style={{
              width: 36, height: 36,
              background: 'var(--bg-card)',
              border: '1px solid rgba(255,77,106,0.3)',
              color: 'var(--red)',
            }}
            title="Logout"
            aria-label="Logout"
          >
            <LogOut size={15} />
          </button>
        )}

        {/* Settings gear (mobile) — owner ONLY */}
        {isOwner && (
          <button
            onClick={onOpenSettings}
            className="md:hidden flex items-center justify-center rounded-xl"
            style={{
              width: 36, height: 36,
              background: 'var(--bg-card)',
              border: '1px solid var(--border)',
              color: 'var(--text-secondary)',
            }}
            title="Pengaturan"
          >
            <SettingsIcon size={15} />
          </button>
        )}
      </div>
    </header>
  )
}
