import React, { useMemo, useState, useEffect, useRef } from 'react'
import PaymentRecoveryPanel from '../components/PaymentRecoveryPanel'
import PaymentDateInput, { getWIBDate, isValidPaymentDate } from '../components/PaymentDateInput'
import InvoiceWorkflowDialog from '../components/InvoiceWorkflowDialog'
import InvoiceArchive from '../components/InvoiceArchive'
import ReceivablePaymentHistory from '../components/ReceivablePaymentHistory'
import CustomerReceivableDownload from '../components/CustomerReceivableDownload'
import { retainUnresolvedPaymentIssues } from '../lib/paymentIssues'
import {
  Search, Wallet, Trash2, AlertTriangle, CalendarDays, Crown,
  CheckCircle2, History, Loader2, TrendingDown, ChevronRight,
  Receipt, Layers, UserCog, Check, ArrowLeft, Users, UserCircle2, Download,
} from 'lucide-react'
import { Button, Badge, EmptyState, CustomerPicker } from '../components/ui'
import Modal from '../components/Modal'
import WhatsAppButton from '../components/WhatsAppButton'
import WhatsAppReminder from '../components/WhatsAppReminder'
import { formatRupiah, formatDate, timeAgo, parseCurrency, toMoney } from '../utils/helpers'
import { TEMPLATES } from '../utils/whatsapp'
import { useToast } from '../components/Toast'
import { useInvoicePreview } from '../components/InvoicePreview'
import { secureAuthEnabled } from '../lib/supabase'
import { buildReceivableReport } from '../utils/receivableReport'

const STATUS_OPTIONS = [
  { id: 'all', label: 'Semua' },
  { id: 'aktif', label: 'Aktif' },
  { id: 'lunas', label: 'Lunas' },
]

const remOf = (d) => Math.max(0, toMoney(d.totalDebt) - toMoney(d.paid))

// Alokasi pembayaran FIFO: invoice paling lama (urut ASC) dilunasi dulu.
// Mengembalikan tiap invoice + { before, pay, after }.
function allocateFIFO(invoicesAsc, amount) {
  let left = Math.max(0, toMoney(amount))
  return invoicesAsc.map((inv) => {
    const before = remOf(inv)
    const pay = Math.min(left, before)
    left -= pay
    const after = before - pay
    return { inv, before, pay, after }
  })
}

export default function Piutang({
  debts, customers, transactions, admins = [], currentUser,
  payDebt, payCustomerDebtsFIFO, deleteDebt, getDebtPayments, getReceivablePayments, editPaymentDate,
  reassignReceivableCustomer, getReceivableCustomerChanges,
  paymentWorkflow, pendingPayments = [], invoiceRevision,
  invoiceWorkflow, pendingInvoiceChanges = [], products = [],
  storeInfo, activeBookId = null, bookName = 'Semua Book',
}) {
  const toast = useToast()
  const { openInvoice } = useInvoicePreview()
  const [recvChanges, setRecvChanges] = useState([])
  const isOwner = currentUser?.role === 'owner'
  const canEditCustomer = !secureAuthEnabled && (currentUser?.role === 'owner' || currentUser?.role === 'admin')
  const [reassign, setReassign] = useState(null) // { group } | null
  const [reassignNewId, setReassignNewId] = useState('')
  const [reassignBusy, setReassignBusy] = useState(false)
  const submitReassign = async () => {
    if (!reassign || reassignBusy) return
    if (!reassignNewId) return toast.error('Pilih customer baru dulu')
    const g = reassign
    if (g.customerId && g.customerId === reassignNewId) return toast.error('Customer tujuan sama dengan customer saat ini.')
    setReassignBusy(true)
    const r = await reassignReceivableCustomer({
      debtIds: g.invoices.map(i => i.id).filter(Boolean),
      invoiceNos: g.invoices.map(i => i.invoiceNo).filter(Boolean),
      oldCustomerId: g.customerId || null,
      oldCustomerName: g.customer?.name || 'Customer dihapus',
      newCustomerId: reassignNewId,
    })
    setReassignBusy(false)
    if (r.ok) { toast.success('Piutang dipindahkan ke customer baru'); setReassign(null); setReassignNewId('') }
    else toast.error(r.error || 'Gagal memindahkan')
  }
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('aktif')
  // ── PIC (penanggung jawab customer) ──
  // Owner & Staff Admin melihat overview semua PIC lalu klik untuk masuk detail.
  // Staff Kasir hanya melihat PIC dirinya → langsung daftar piutangnya.
  const canSeeAllPics = currentUser?.role === 'owner' || currentUser?.role === 'admin'
  const [exporting, setExporting] = useState(false)
  const exportPending = useRef(false)
  const exportMounted = useRef(true)
  const exportScope = useRef(null)
  const scopeKey = `${currentUser?.id || ''}|${currentUser?.role || ''}|${activeBookId || 'all'}`
  exportScope.current = scopeKey
  useEffect(() => { exportMounted.current = true; return () => { exportMounted.current = false } }, [])
  const handleDownloadPDF = async () => {
    if (exportPending.current) return
    exportPending.current = true
    setExporting(true)
    const issuedScope = scopeKey
    try {
      const report = buildReceivableReport(debts, customers, admins)
      const options = { storeName: storeInfo?.name || 'SKUPY', bookName,
        accountScope: canSeeAllPics ? 'Semua PIC' : `PIC: ${currentUser?.name || currentUser?.username || 'Saya'}`,
        generatedAt: new Date() }
      const { downloadReceivablePDF, loadReceivablePdfFont } = await import('../utils/receivablePdf')
      options.fontData = await loadReceivablePdfFont(report, options)
      if (!exportMounted.current || exportScope.current !== issuedScope) return
      downloadReceivablePDF(report, options)
    } catch (error) {
      if (exportMounted.current && exportScope.current === issuedScope) toast.error(error.message || 'PDF gagal dibuat. Silakan coba lagi.')
    } finally {
      exportPending.current = false
      if (exportMounted.current) setExporting(false)
    }
  }
  const [selectedPicKey, setSelectedPicKey] = useState(null)
  const [detailTarget, setDetailTarget] = useState(null)  // group
  useEffect(() => { setDetailTarget(null) }, [scopeKey])
  const [detailTab, setDetailTab] = useState('invoices')
  useEffect(() => { setDetailTab('invoices') }, [detailTarget])
  const [payTarget, setPayTarget] = useState(null)        // group (Bayar Gabungan)
  const [payAmount, setPayAmount] = useState('')
  const [payMethod, setPayMethod] = useState('transfer')
  const [payDate, setPayDate] = useState('')
  const [paying, setPaying] = useState(false)
  const paymentPending = useRef(false)
  const [paymentIssues, setPaymentIssues] = useState({})
  const paymentIssue = payTarget && paymentIssues[payTarget.key]
  useEffect(() => { if (paymentWorkflow) setPayTarget(null) }, [invoiceRevision, paymentWorkflow])
  useEffect(() => { if (paymentWorkflow) setPaymentIssues(prev => retainUnresolvedPaymentIssues(prev, pendingPayments)) }, [invoiceRevision, pendingPayments, paymentWorkflow])
  const [deleteIssues, setDeleteIssues] = useState({})
  const [deleting, setDeleting] = useState(false)
  const deletionPending = useRef(false)
  const [delTarget, setDelTarget] = useState(null)        // single debt
  const [invoiceAction, setInvoiceAction] = useState(null)
  const [historyTarget, setHistoryTarget] = useState(null) // group
  useEffect(() => { setHistoryTarget(null); setPayTarget(null) }, [scopeKey])

  // Riwayat perubahan customer (audit) untuk grup yang dibuka di modal Riwayat.
  useEffect(() => {
    let alive = true
    if (historyTarget?.customerId && getReceivableCustomerChanges) {
      getReceivableCustomerChanges(historyTarget.customerId).then(rows => { if (alive) setRecvChanges(rows || []) })
    } else setRecvChanges([])
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyTarget])

  // ── Enrich tiap hutang dengan customer + sisa yang diderivasi ──
  const enriched = useMemo(() => debts.map(d => ({
    ...d,
    remaining: remOf(d),
    customer: customers.find(c => c.id === d.customerId)
      || { name: 'Customer dihapus', phone: '', whatsapp: '' },
  })), [debts, customers])

  // ── PIC dari customer (owner_user_id / owner_name). Piutang mengikuti PIC customer. ──
  const picInfo = useMemo(() => (d) => {
    const id = d.customer?.ownerUserId || null
    let name = d.customer?.ownerName || ''
    if (!name && id) { const a = admins.find(x => x.id === id); name = a?.name || a?.username || '' }
    if (!name) name = 'Tanpa PIC'
    return { id, name, key: id || `name:${name.toLowerCase()}` }
  }, [admins])

  // Ringkasan per PIC (untuk overview cards). Selalu dari seluruh data terlihat.
  const picGroups = useMemo(() => {
    const map = new Map()
    enriched.forEach(d => {
      const p = picInfo(d)
      if (!map.has(p.key)) map.set(p.key, { key: p.key, picId: p.id, picName: p.name, debts: [], custSet: new Set(), activeCustSet: new Set() })
      const g = map.get(p.key)
      g.debts.push(d)
      if (d.customerId) { g.custSet.add(d.customerId); if (remOf(d) > 0) g.activeCustSet.add(d.customerId) }
    })
    return [...map.values()].map(g => {
      const totalDebt = g.debts.reduce((s, d) => s + toMoney(d.totalDebt), 0)
      const totalPaid = g.debts.reduce((s, d) => s + toMoney(d.paid), 0)
      const totalRemaining = g.debts.reduce((s, d) => s + remOf(d), 0)
      return {
        ...g, notaCount: g.debts.length,
        customerCount: g.custSet.size, activeCustomerCount: g.activeCustSet.size,
        totalDebt, totalPaid, totalRemaining,
      }
    }).sort((a, b) => b.totalRemaining - a.totalRemaining || b.totalDebt - a.totalDebt)
  }, [enriched, picInfo])

  // PIC yang sedang dibuka (objek ringkasan) — untuk judul detail.
  const activePic = useMemo(() => picGroups.find(g => g.key === selectedPicKey) || null, [picGroups, selectedPicKey])

  // Data untuk tampilan DETAIL (daftar customer): difilter PIC terpilih.
  // Kasir: debts sudah di-scope App → tampilkan semua (PIC dirinya).
  const scopedEnriched = useMemo(() => {
    if (!canSeeAllPics) return enriched
    if (!selectedPicKey) return enriched
    return enriched.filter(d => picInfo(d).key === selectedPicKey)
  }, [enriched, canSeeAllPics, selectedPicKey, picInfo])

  // Apakah sedang menampilkan daftar detail (vs overview PIC)?
  const showingList = !canSeeAllPics || !!selectedPicKey

  // ── Ringkasan piutang (dari data yang SUDAH di-scope) ──
  //   Piutang Aktif = Σ sisa (remaining > 0)
  //   Sudah Bayar   = Σ paid  (DP + cicilan + pelunasan) — bukan hanya invoice lunas
  const summary = useMemo(() => {
    let piutangAktif = 0, sudahBayar = 0, totalTagihan = 0
    const activeCust = new Set()
    scopedEnriched.forEach(d => {
      const rem = remOf(d)
      piutangAktif += rem
      sudahBayar += toMoney(d.paid)
      totalTagihan += toMoney(d.totalDebt)
      if (rem > 0 && d.customerId) activeCust.add(d.customerId)
    })
    // Top debtors (per customer, sisa terbesar)
    const map = new Map()
    scopedEnriched.forEach(d => {
      const rem = remOf(d)
      if (rem <= 0) return
      const cur = map.get(d.customer.name) || { name: d.customer.name, totalRemaining: 0 }
      cur.totalRemaining += rem
      map.set(d.customer.name, cur)
    })
    const topDebtors = [...map.values()].sort((a, b) => b.totalRemaining - a.totalRemaining).slice(0, 5)
    return { piutangAktif, sudahBayar, totalTagihan, activeCount: activeCust.size, topDebtors }
  }, [scopedEnriched])

  // ── Grouping per customer (fallback ke nama kalau customerId kosong) ──
  const groups = useMemo(() => {
    const map = new Map()
    scopedEnriched.forEach(d => {
      const key = d.customerId || `name:${(d.customer.name || '').toLowerCase()}`
      if (!map.has(key)) {
        map.set(key, { key, customerId: d.customerId, customer: d.customer, invoices: [] })
      }
      map.get(key).invoices.push(d)
    })
    return [...map.values()].map(g => {
      const invoices = g.invoices.slice()
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      const totalDebt = invoices.reduce((s, d) => s + toMoney(d.totalDebt), 0)
      const totalPaid = invoices.reduce((s, d) => s + toMoney(d.paid), 0)
      const totalRemaining = invoices.reduce((s, d) => s + remOf(d), 0)
      const activeInvoices = invoices.filter(d => remOf(d) > 0)
      const dueList = activeInvoices.map(d => d.dueDate).filter(Boolean).sort()
      const nearestDue = dueList[0] || null
      const status = totalRemaining > 0 ? 'aktif' : 'lunas'
      const overdue = nearestDue && new Date(nearestDue) < new Date() && totalRemaining > 0
      return {
        ...g, invoices, activeInvoices,
        count: invoices.length, activeCount: activeInvoices.length,
        totalDebt, totalPaid, totalRemaining, nearestDue, status, overdue,
      }
    }).sort((a, b) => b.totalRemaining - a.totalRemaining || b.totalDebt - a.totalDebt)
  }, [scopedEnriched])

  const detailGroup = groups.find(g => g.key === detailTarget?.key)
  const historyGroup = groups.find(g => g.key === historyTarget?.key)

  const filteredGroups = useMemo(() => {
    const q = search.toLowerCase()
    return groups.filter(g => {
      const matchQ = !q
        || (g.customer.name || '').toLowerCase().includes(q)
        || g.invoices.some(d => (d.invoiceNo || '').toLowerCase().includes(q))
      const matchFilter = filter === 'all' ? true : g.status === filter
      return matchQ && matchFilter
    })
  }, [groups, search, filter])

  // Keep detail/pay modal data fresh after a payment (groups recomputes).
  const liveGroup = (g) => groups.find(x => x.key === g?.key) || g

  // ── Bayar Gabungan ──
  const openPay = (g) => {
    if (paymentPending.current) return
    setPayTarget(g)
    setPayAmount(paymentIssues[g.key]?.amount ?? String(g.totalRemaining))
    setPayMethod(paymentIssues[g.key]?.method ?? 'transfer')
    setPayDate(getWIBDate())
  }

  const handlePayCombined = async () => {
    if (paying || paymentPending.current || !payTarget || paymentIssue?.needsReconciliation) return
    if (!isValidPaymentDate(payDate)) return toast.error('Pilih tanggal pembayaran yang valid, maksimal hari ini WIB.')
    const g = liveGroup(payTarget)
    if (!payAmount || String(payAmount).trim() === '') return toast.error('Masukkan nominal pembayaran')
    let amount = parseCurrency(payAmount)
    if (amount <= 0) return toast.error('Nominal pembayaran harus lebih dari 0')
    if (amount > g.totalRemaining) amount = g.totalRemaining   // clamp
    if (amount <= 0) return toast.error('Tidak ada sisa hutang untuk dibayar')

    paymentPending.current = true
    setPaying(true)
    let paid = 0
    try {
      let res
      if (g.customerId && payCustomerDebtsFIFO) {
        res = await payCustomerDebtsFIFO({ customerId: g.customerId, amount, paymentMethod: payMethod, paymentDate: payDate })
      } else {
        // Fallback (customerId kosong): loop payDebt sesuai alokasi FIFO
        const alloc = allocateFIFO(g.activeInvoices, amount).filter(a => a.pay > 0)
        res = { ok: true, paid: 0 }
        for (const a of alloc) {
          const r = await payDebt(a.inv.id, a.pay, payMethod, 'Pembayaran gabungan (FIFO)', payDate)
          if (r?.ok !== true || r.needsReconciliation) {
            res = { ...r, ok: false, paid, needsReconciliation: paid > 0 || r?.ok !== false || !!r?.needsReconciliation }
            break
          }
          paid += a.pay
          res.paid = paid
        }
      }
      if (res?.ok === true && !res.needsReconciliation) {
        toast.success('Pembayaran gabungan tercatat')
        setPaymentIssues(prev => { const next = { ...prev }; delete next[payTarget.key]; return next })
        setPayTarget(null); setPayAmount('')
      } else {
        const issue = {
          error: res?.error || 'Hasil pembayaran belum terkonfirmasi.',
          needsReconciliation: res?.ok !== false || !!res?.needsReconciliation, invoiceNo: res?.invoiceNo,
          paid: res?.paid ?? paid, amount: payAmount, method: payMethod,
        }
        setPaymentIssues(prev => ({ ...prev, [payTarget.key]: issue }))
        toast.error(issue.error)
      }
    } catch {
      const issue = { error: 'Koneksi terputus. Sebagian pembayaran mungkin sudah tersimpan.',
        needsReconciliation: true, paid, amount: payAmount, method: payMethod }
      setPaymentIssues(prev => ({ ...prev, [payTarget.key]: issue }))
      toast.error(issue.error)
    } finally { paymentPending.current = false; setPaying(false) }
  }

  const openDelete = (debt) => {
    if (invoiceWorkflow) {
      const matches = transactions.filter(t => debt.invoiceNo && t.invoiceNo === debt.invoiceNo)
      const invoiceId = debt.transactionId || (matches.length === 1 ? matches[0].id : null)
      if (!invoiceId) {
        toast.error('Piutang ini belum memiliki invoice terkait yang dapat dihapus. Periksa data invoice terlebih dahulu.')
        return
      }
      setDetailTarget(null)
      setInvoiceAction({ id: invoiceId, mode: 'delete' })
    } else if (secureAuthEnabled) {
      toast.error('Sesi invoice belum siap. Muat ulang halaman dan login kembali sebelum menghapus.')
    } else setDelTarget(debt)
  }

  const handleDelete = async () => {
    if (invoiceWorkflow || secureAuthEnabled) return
    if (!delTarget || deletionPending.current || deleteIssues[delTarget.id]?.needsReconciliation) return
    deletionPending.current = true
    setDeleting(true)
    try {
      const res = await deleteDebt(delTarget.id)
      if (res?.ok === true && !res.needsReconciliation) {
        toast.success('Hutang dihapus'); setDelTarget(null)
      } else {
        const issue = { error: res?.error || 'Hasil penghapusan belum terkonfirmasi.',
          needsReconciliation: res?.ok !== false || !!res?.needsReconciliation }
        setDeleteIssues(prev => ({ ...prev, [delTarget.id]: issue }))
        toast.error(issue.error)
      }
    } catch {
      setDeleteIssues(prev => ({ ...prev, [delTarget.id]: { error: 'Koneksi terputus. Penghapusan mungkin sudah tersimpan.', needsReconciliation: true } }))
    } finally { deletionPending.current = false; setDeleting(false) }
  }

  const openHistory = g => setHistoryTarget(g)

  return (
    <div className="flex-1 overflow-y-auto mesh-bg">
      <div className="p-4 sm:p-6 max-w-7xl mx-auto">
        {/* Header */}
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
          {showingList && canSeeAllPics && (
            <button onClick={() => setSelectedPicKey(null)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold btn-press mb-2"
              style={{ background: 'rgba(139,92,246,0.1)', color: 'var(--accent-light)', border: '1px solid rgba(139,92,246,0.2)', fontFamily: 'Syne' }}>
              <ArrowLeft size={13} /> Kembali ke Semua PIC
            </button>
          )}
          <div className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            {!showingList ? 'Kelola piutang per penanggung jawab' : 'Piutang Pelanggan'}
          </div>
          <h2 className="text-xl sm:text-2xl font-bold mt-0.5"
            style={{ fontFamily: 'Syne', color: 'var(--text-primary)' }}>
            {!showingList
              ? `Piutang per PIC · ${picGroups.length} PIC`
              : canSeeAllPics
                ? `Piutang Pelanggan — ${activePic?.picName || 'PIC'}`
                : `${groups.length} customer · ${debts.length} nota hutang`}
          </h2>
          {showingList && canSeeAllPics && (
            <div className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
              {groups.length} customer · {scopedEnriched.length} nota hutang
            </div>
          )}
          </div>
          <div className="flex flex-wrap gap-2">
            <InvoiceArchive bookId={activeBookId} currentUser={currentUser} />
            <Button variant="secondary" onClick={handleDownloadPDF} disabled={exporting || !debts.length}
              title="Unduh seluruh piutang dalam Book ini sesuai akses akun" aria-label="Unduh semua piutang PDF"
              className="shrink-0">
              {exporting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
              {exporting ? 'Menyiapkan PDF...' : 'Unduh PDF'}
            </Button>
          </div>
        </div>

        {/* ─── PIC OVERVIEW (Owner/Admin, sebelum pilih PIC) ─── */}
        {!showingList && (
          picGroups.length === 0 ? (
            <EmptyState icon={Users} title="Belum ada PIC piutang"
              description="Belum ada customer dengan piutang yang punya penanggung jawab" />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
              {picGroups.map((p, idx) => (
                <button key={p.key} onClick={() => setSelectedPicKey(p.key)}
                  className="text-left rounded-2xl p-4 btn-press animate-fadeIn hover-lift"
                  style={{
                    background: 'var(--bg-card)',
                    border: `1px solid ${p.totalRemaining > 0 ? 'rgba(245,158,11,0.3)' : 'var(--border)'}`,
                    animationDelay: `${idx * 30}ms`,
                  }}>
                  <div className="flex items-center gap-3 mb-3">
                    <div className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 text-sm font-bold"
                      style={{ background: 'linear-gradient(135deg, var(--accent), #6366f1)', color: '#fff', fontFamily: 'Syne' }}>
                      {(p.picName || '?')[0]?.toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)', fontFamily: 'Syne' }}>{p.picName}</p>
                      <p className="text-xs flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                        <UserCircle2 size={10} /> {p.activeCustomerCount} customer aktif · <Receipt size={10} /> {p.notaCount} nota
                      </p>
                    </div>
                    <ChevronRight size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <p className="text-[9px] uppercase tracking-wider" style={{ color: 'var(--text-muted)', letterSpacing: '0.06em' }}>Total Piutang</p>
                      <p className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)', fontFamily: 'Syne', fontVariantNumeric: 'tabular-nums' }}>{formatRupiah(p.totalDebt)}</p>
                    </div>
                    <div>
                      <p className="text-[9px] uppercase tracking-wider" style={{ color: 'var(--text-muted)', letterSpacing: '0.06em' }}>Sudah Bayar</p>
                      <p className="text-xs font-bold truncate" style={{ color: '#10d98a', fontFamily: 'Syne', fontVariantNumeric: 'tabular-nums' }}>{formatRupiah(p.totalPaid)}</p>
                    </div>
                    <div>
                      <p className="text-[9px] uppercase tracking-wider font-bold" style={{ color: p.totalRemaining > 0 ? '#ef4444' : '#10d98a', letterSpacing: '0.06em' }}>Sisa Hutang</p>
                      <p className="text-xs font-extrabold truncate" style={{ color: p.totalRemaining > 0 ? '#ef4444' : '#10d98a', fontFamily: 'Syne', fontVariantNumeric: 'tabular-nums' }}>{formatRupiah(p.totalRemaining)}</p>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )
        )}

        {/* ─── DETAIL PIC: daftar customer piutang (atau kasir langsung) ─── */}
        {showingList && (<>
        {/* Stat strips */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 mb-5">
          <div className="rounded-2xl p-4" style={{
            background: 'linear-gradient(135deg, rgba(245,158,11,0.08), rgba(234,88,12,0.04))',
            border: '1px solid rgba(245,158,11,0.25)',
          }}>
            <div className="flex items-center gap-2 mb-1">
              <TrendingDown size={13} style={{ color: '#f59e0b' }} />
              <p className="text-xs font-semibold" style={{ color: '#f59e0b', fontFamily: 'Syne' }}>
                Piutang Aktif
              </p>
            </div>
            <p className="text-base sm:text-lg font-bold truncate"
              style={{ color: '#f59e0b', fontFamily: 'Syne' }}>
              {formatRupiah(summary.piutangAktif)}
            </p>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              {summary.activeCount} customer aktif
            </p>
          </div>
          <div className="rounded-2xl p-4" style={{
            background: 'linear-gradient(135deg, rgba(16,217,138,0.08), rgba(5,150,105,0.04))',
            border: '1px solid rgba(16,217,138,0.25)',
          }}>
            <div className="flex items-center gap-2 mb-1">
              <CheckCircle2 size={13} style={{ color: '#10d98a' }} />
              <p className="text-xs font-semibold" style={{ color: '#10d98a', fontFamily: 'Syne' }}>
                Sudah Bayar
              </p>
            </div>
            <p className="text-base sm:text-lg font-bold truncate"
              style={{ color: '#10d98a', fontFamily: 'Syne' }}>
              {formatRupiah(summary.sudahBayar)}
            </p>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Total uang yang sudah dibayar customer
            </p>
          </div>
          <div className="rounded-2xl p-4"
            style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <div className="flex items-center gap-2 mb-1">
              <Crown size={13} style={{ color: 'var(--accent-light)' }} />
              <p className="text-xs font-semibold" style={{ color: 'var(--accent-light)', fontFamily: 'Syne' }}>
                Top Debtors
              </p>
            </div>
            <div className="space-y-1">
              {summary.topDebtors.slice(0, 2).map(d => (
                <div key={d.name} className="flex justify-between text-xs">
                  <span className="truncate" style={{ color: 'var(--text-secondary)' }}>{d.name}</span>
                  <span className="font-bold ml-2" style={{ color: '#f59e0b', fontFamily: 'Syne' }}>
                    {formatRupiah(d.totalRemaining)}
                  </span>
                </div>
              ))}
              {summary.topDebtors.length === 0 && (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Belum ada</p>
              )}
            </div>
          </div>
        </div>

        {/* Search + Filter */}
        <div className="flex gap-3 mb-5 flex-wrap">
          <div className="relative flex-1 min-w-48">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
            <input value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari customer atau invoice..."
              className="w-full pl-9 pr-4 py-2.5 rounded-xl text-sm"
              style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', color: 'var(--text-primary)' }} />
          </div>
          <div className="flex gap-2">
            {STATUS_OPTIONS.map(s => (
              <button key={s.id} onClick={() => setFilter(s.id)}
                className="px-3 py-2 rounded-xl text-xs font-semibold transition-all"
                style={{
                  background: filter === s.id
                    ? 'linear-gradient(135deg, var(--accent), #6366f1)' : 'var(--bg-card)',
                  color: filter === s.id ? '#fff' : 'var(--text-secondary)',
                  border: `1px solid ${filter === s.id ? 'transparent' : 'var(--border)'}`,
                  fontFamily: 'Syne',
                }}>
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Grouped customer list */}
        {filteredGroups.length === 0 ? (
          <EmptyState icon={Wallet} title="Tidak ada piutang"
            description="Tidak ada data yang sesuai dengan filter saat ini" />
        ) : (
          <div className="space-y-3">
            {filteredGroups.map((g, idx) => {
              const phoneForWA = g.customer.whatsapp || g.customer.phone
              return (
                <div key={g.key}
                  className="rounded-2xl p-4 animate-fadeIn"
                  style={{
                    background: 'var(--bg-card)',
                    border: `1px solid ${g.overdue ? 'rgba(255,77,106,0.35)' : 'var(--border)'}`,
                    animationDelay: `${idx * 30}ms`,
                  }}>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    {/* Avatar + name */}
                    <button onClick={() => setDetailTarget(g)}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left">
                      <div className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 text-sm font-bold"
                        style={{
                          background: g.status === 'lunas'
                            ? 'linear-gradient(135deg, #10d98a, #059669)'
                            : g.overdue
                            ? 'linear-gradient(135deg, #ff4d6a, #c2185b)'
                            : 'linear-gradient(135deg, #f59e0b, #ea580c)',
                          color: '#fff', fontFamily: 'Syne',
                        }}>
                        {g.customer.name[0]?.toUpperCase() || '?'}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                          <p className="text-sm font-bold truncate"
                            style={{ color: 'var(--text-primary)', fontFamily: 'Syne' }}>
                            {g.customer.name}
                          </p>
                          {g.status === 'lunas'
                            ? <Badge color="green">LUNAS</Badge>
                            : <Badge color="amber">AKTIF</Badge>}
                          {g.overdue && <Badge color="red">JATUH TEMPO</Badge>}
                        </div>
                        <p className="text-xs flex items-center gap-1 flex-wrap" style={{ color: 'var(--text-muted)' }}>
                          <Receipt size={10} /> {g.count} nota
                          {g.activeCount > 0 && <> · {g.activeCount} aktif</>}
                          {g.nearestDue && <> · <CalendarDays size={9} className="inline" /> Tempo {formatDate(g.nearestDue)}</>}
                        </p>
                      </div>
                      <ChevronRight size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} className="hidden sm:block" />
                    </button>

                    {/* Totals — responsif: desktop 3 kolom, iPhone portrait vertikal */}
                    <div className="debt-summary-grid gap-3 sm:gap-4 flex-shrink-0">
                      <div className="debt-cell text-right">
                        <p className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)', letterSpacing: '0.08em' }}>Total</p>
                        <p className="text-xs font-bold" style={{ color: 'var(--text-primary)', fontFamily: 'Syne', fontVariantNumeric: 'tabular-nums' }}>
                          {formatRupiah(g.totalDebt)}
                        </p>
                      </div>
                      <div className="debt-cell text-right">
                        <p className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)', letterSpacing: '0.08em' }}>Dibayar</p>
                        <p className="text-xs font-bold" style={{ color: '#10d98a', fontFamily: 'Syne', fontVariantNumeric: 'tabular-nums' }}>
                          {formatRupiah(g.totalPaid)}
                        </p>
                      </div>
                      <div className="debt-remaining-card text-right rounded-xl px-3 py-2"
                        style={{
                          minWidth: 0,
                          background: g.totalRemaining > 0 ? 'rgba(239,68,68,0.10)' : 'rgba(16,217,138,0.10)',
                          border: `1px solid ${g.totalRemaining > 0 ? 'rgba(239,68,68,0.35)' : 'rgba(16,217,138,0.35)'}`,
                        }}>
                        <p className="text-[10px] uppercase tracking-widest font-bold"
                          style={{ color: g.totalRemaining > 0 ? '#ef4444' : '#10d98a', fontFamily: 'Syne', letterSpacing: '0.12em' }}>
                          {g.totalRemaining > 0 ? 'Sisa Hutang' : 'Lunas'}
                        </p>
                        <p className="debt-remaining-amount text-base font-extrabold"
                          style={{
                            color: g.totalRemaining > 0 ? '#ef4444' : '#10d98a',
                            fontFamily: '"Space Grotesk", "Syne", sans-serif',
                          }}>
                          {formatRupiah(g.totalRemaining)}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Action buttons — mobile 2 kolom rapi */}
                  <div className="debt-actions flex gap-2 mt-3 flex-wrap">
                    <button onClick={() => setDetailTarget(g)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold btn-press"
                      style={{
                        background: 'rgba(139,92,246,0.1)', color: 'var(--accent-light)',
                        border: '1px solid rgba(139,92,246,0.2)', fontFamily: 'Syne',
                      }}>
                      <Layers size={11} /> Lihat Rincian
                    </button>
                    {g.totalRemaining > 0 && (
                      <button onClick={() => openPay(g)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold btn-press"
                        style={{
                          background: 'linear-gradient(135deg, #10d98a, #059669)',
                          color: '#fff', boxShadow: '0 2px 12px rgba(16,217,138,0.3)', fontFamily: 'Syne',
                        }}>
                        <Wallet size={11} /> Bayar Gabungan
                      </button>
                    )}
                    {g.totalRemaining > 0 && (
                      <WhatsAppReminder
                        customer={g.customer}
                        remaining={g.totalRemaining}
                        invoiceNo={`${g.activeCount} nota`}
                        dueDate={g.nearestDue ? formatDate(g.nearestDue) : null}
                        size="sm"
                        label="Kirim Reminder"
                      />
                    )}
                    <WhatsAppButton
                      phone={phoneForWA}
                      text={TEMPLATES.chat({ name: g.customer.name })}
                      size="sm" variant="icon" tooltip="Chat Customer"
                    />
                    <button onClick={() => openHistory(g)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold btn-press"
                      style={{
                        background: 'rgba(139,92,246,0.1)', color: 'var(--accent-light)',
                        border: '1px solid rgba(139,92,246,0.2)', fontFamily: 'Syne',
                      }}>
                      <History size={11} /> Riwayat
                    </button>
                    {canEditCustomer && (
                      <button onClick={() => { setReassign(g); setReassignNewId('') }}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold btn-press"
                        style={{
                          background: 'rgba(56,189,248,0.1)', color: '#38BDF8',
                          border: '1px solid rgba(56,189,248,0.2)', fontFamily: 'Syne',
                        }}>
                        <UserCog size={11} /> Edit Customer
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
        </>)}
      </div>

      {/* ─── DETAIL MODAL — daftar invoice hutang customer ─── */}
      <Modal open={!!detailGroup} onClose={() => setDetailTarget(null)}
        title={detailGroup?.customer?.name || 'Rincian Hutang'}
        subtitle={detailGroup ? `${detailGroup.count} nota hutang` : ''} size="lg">
        {detailGroup && (() => {
          const g = detailGroup
          return (
            <div className="space-y-4">
              <div className="flex justify-end">
                <CustomerReceivableDownload key={`${scopeKey}|${g.key}`} invoices={g.invoices} customer={g.customer}
                  admins={admins} getDebtPayments={getDebtPayments} getReceivablePayments={getReceivablePayments}
                  storeInfo={storeInfo} bookName={bookName}
                  accountScope={canSeeAllPics ? 'Semua PIC' : `PIC: ${currentUser?.name || currentUser?.username || 'Saya'}`} />
              </div>
              <div role="tablist" aria-label="Detail piutang" className="flex gap-4" style={{ borderBottom: '1px solid var(--border)' }}>
                {[['invoices', 'Daftar Nota'], ['payments', 'Riwayat Pembayaran']].map(([id, label]) => <button
                  key={id} role="tab" aria-selected={detailTab === id} aria-controls={`receivable-${id}`} id={`receivable-tab-${id}`}
                  onClick={() => setDetailTab(id)} className="py-3 text-sm font-semibold"
                  style={{ color: detailTab === id ? 'var(--accent-light)' : 'var(--text-secondary)', borderBottom: `2px solid ${detailTab === id ? 'var(--accent-light)' : 'transparent'}` }}>{label}</button>)}
              </div>
              {detailTab === 'payments' ? <div role="tabpanel" id="receivable-payments" aria-labelledby="receivable-tab-payments">
                <ReceivablePaymentHistory key={`${scopeKey}|${g.key}`} invoices={g.invoices} getDebtPayments={getDebtPayments}
                  getReceivablePayments={getReceivablePayments} openInvoice={openInvoice} onEditPaymentDate={editPaymentDate} revision={invoiceRevision} />
              </div> : <div role="tabpanel" id="receivable-invoices" aria-labelledby="receivable-tab-invoices" className="space-y-4">
              <div className="overflow-x-auto -mx-1">
                <table className="w-full text-xs" style={{ borderCollapse: 'collapse', minWidth: 560 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border)' }}>
                      {['Invoice', 'Tanggal', 'Total', 'Dibayar', 'Sisa', 'Status', ''].map((h, i) => (
                        <th key={i}
                          className={`px-2 py-2 font-bold uppercase tracking-wider ${i >= 2 && i <= 4 ? 'text-right' : 'text-left'}`}
                          style={{ color: 'var(--text-muted)', fontFamily: 'Syne', fontSize: 10, letterSpacing: '0.06em' }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {g.invoices.map(d => {
                      const rem = remOf(d)
                      const lunas = rem <= 0
                      return (
                        <tr key={d.id} style={{ borderBottom: '1px solid var(--border)' }}>
                          <td className="px-2 py-2.5 font-semibold" style={{ fontFamily: 'Syne' }}>
                            {d.invoiceNo
                              ? <button onClick={() => openInvoice(d.invoiceNo)} className="underline decoration-dotted hover:opacity-80" style={{ color: 'var(--accent-light)' }} title="Lihat preview invoice">{d.invoiceNo}</button>
                              : <span style={{ color: 'var(--text-primary)' }}>—</span>}
                          </td>
                          <td className="px-2 py-2.5" style={{ color: 'var(--text-secondary)' }}>
                            {formatDate(d.createdAt)}
                          </td>
                          <td className="px-2 py-2.5 text-right" style={{ color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                            {formatRupiah(toMoney(d.totalDebt))}
                          </td>
                          <td className="px-2 py-2.5 text-right" style={{ color: '#10d98a', fontVariantNumeric: 'tabular-nums' }}>
                            {formatRupiah(toMoney(d.paid))}
                          </td>
                          <td className="px-2 py-2.5 text-right font-bold" style={{ color: lunas ? '#10d98a' : '#ef4444', fontVariantNumeric: 'tabular-nums' }}>
                            {formatRupiah(rem)}
                          </td>
                          <td className="px-2 py-2.5">
                            <Badge color={lunas ? 'green' : 'amber'}>{lunas ? 'Lunas' : 'Aktif'}</Badge>
                          </td>
                          <td className="px-2 py-2.5 text-right">
                            <button onClick={() => openDelete(d)} aria-label={`Hapus invoice ${d.invoiceNo}`}
                              className="w-7 h-7 rounded-lg inline-flex items-center justify-center btn-press"
                              style={{ background: 'rgba(255,77,106,0.08)', color: 'var(--red)', border: '1px solid rgba(255,77,106,0.15)' }}
                              title="Hapus nota">
                              <Trash2 size={11} />
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* Footer totals */}
              <div className="rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3"
                style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
                <div>
                  <p className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Total Hutang</p>
                  <p className="text-sm font-bold" style={{ color: 'var(--text-primary)', fontFamily: 'Syne' }}>{formatRupiah(g.totalDebt)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Sudah Dibayar</p>
                  <p className="text-sm font-bold" style={{ color: '#10d98a', fontFamily: 'Syne' }}>{formatRupiah(g.totalPaid)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>Sisa Hutang</p>
                  <p className="text-sm font-bold" style={{ color: g.totalRemaining > 0 ? '#ef4444' : '#10d98a', fontFamily: 'Syne' }}>{formatRupiah(g.totalRemaining)}</p>
                </div>
              </div>

              {g.totalRemaining > 0 && (
                <Button variant="success" className="w-full"
                  onClick={() => { setDetailTarget(null); openPay(g) }}>
                  <Wallet size={14} /> Bayar Gabungan
                </Button>
              )}
              </div>}
            </div>
          )
        })()}
      </Modal>

      {/* ─── BAYAR GABUNGAN MODAL — FIFO simulation ─── */}
      <Modal open={!!payTarget} onClose={() => !paymentPending.current && setPayTarget(null)}
        title="Bayar Hutang Customer"
        subtitle={payTarget?.customer?.name} size="md">
        {payTarget && (() => {
          const g = liveGroup(payTarget)
          const totalRemaining = g.totalRemaining
          const currentPayment = parseCurrency(payAmount)
          const effective = Math.min(currentPayment, totalRemaining)
          const exceeds = currentPayment > totalRemaining
          const isEmpty = !payAmount || String(payAmount).trim() === ''
          const isZero = !isEmpty && currentPayment === 0
          const alloc = allocateFIFO(g.activeInvoices, effective)
          const totalPay = alloc.reduce((s, a) => s + a.pay, 0)
          const remainingAfter = Math.max(0, totalRemaining - totalPay)
          const formattedAmt = currentPayment > 0 ? new Intl.NumberFormat('id-ID').format(currentPayment) : ''
          const canSubmit = !paying && !paymentIssue?.needsReconciliation && currentPayment > 0 && !isEmpty && isValidPaymentDate(payDate)

          return (
            <div className="space-y-4">
              {/* Total sisa */}
              {paymentIssue && <div role="alert" className="p-3 text-sm rounded-lg" style={{ background: 'rgba(239,68,68,0.1)', color: 'var(--text-primary)', overflowWrap: 'anywhere' }}>
                {paymentIssue.error}
                {paymentIssue.needsReconciliation && (paymentWorkflow
                  ? <PaymentRecoveryPanel workflow={paymentWorkflow} pending={pendingPayments} />
                  : <p className="mt-2 font-semibold">Perlu rekonsiliasi. Jangan ulang pembayaran, termasuk setelah muat ulang halaman. Minta owner memeriksa invoice, piutang, dan riwayat pembayaran.</p>)}
                {paymentIssue.paid > 0 && <p className="mt-2">Alokasi terkonfirmasi: {formatRupiah(paymentIssue.paid)}. Sisa alokasi belum terkonfirmasi.</p>}
              </div>}
              <div className="rounded-xl p-4 flex justify-between items-center"
                style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
                <span className="text-xs uppercase tracking-wider font-bold"
                  style={{ color: '#ef4444', fontFamily: 'Syne', letterSpacing: '0.08em' }}>
                  Total Sisa Hutang
                </span>
                <span style={{ color: '#ef4444', fontWeight: 800, fontFamily: 'Syne', fontSize: 18, fontVariantNumeric: 'tabular-nums' }}>
                  {formatRupiah(totalRemaining)}
                </span>
              </div>

              {/* Input */}
              <div>
                <label className="block text-xs font-semibold mb-2" style={{ color: 'var(--text-secondary)', fontFamily: 'Syne' }}>
                  Jumlah Bayar <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold"
                    style={{ color: 'var(--text-muted)', fontFamily: 'Syne' }}>Rp</span>
                  <input
                    type="text" inputMode="numeric" autoFocus
                    value={formattedAmt}
                    disabled={paying || !!paymentIssue?.needsReconciliation}
                    onChange={(e) => setPayAmount(e.target.value.replace(/[^\d]/g, ''))}
                    onKeyDown={(e) => { if (e.key === 'Enter' && canSubmit) { e.preventDefault(); handlePayCombined() } }}
                    placeholder="0"
                    className="w-full pl-10 pr-3 py-3 rounded-xl text-lg font-bold"
                    style={{
                      background: 'var(--bg-card)',
                      border: `1px solid ${exceeds ? 'rgba(245,158,11,0.5)' : 'var(--border)'}`,
                      color: 'var(--text-primary)', fontFamily: 'Syne',
                      fontVariantNumeric: 'tabular-nums', outline: 'none',
                    }} />
                </div>
                {exceeds && (
                  <p className="text-xs mt-1.5" style={{ color: '#f59e0b' }}>
                    Nominal melebihi total sisa — otomatis dipotong ke {formatRupiah(totalRemaining)}.
                  </p>
                )}
                {isZero && (
                  <p className="text-xs mt-1.5" style={{ color: '#ef4444' }}>Nominal pembayaran harus lebih dari 0</p>
                )}
              </div>

              {/* FIFO simulation */}
              <div className="rounded-2xl overflow-hidden"
                style={{ background: 'linear-gradient(180deg, rgba(139,92,246,0.06), rgba(99,102,241,0.04))', border: '1px solid rgba(139,92,246,0.25)' }}>
                <div className="px-4 py-2 text-[10px] uppercase tracking-widest font-bold text-center"
                  style={{ color: 'var(--accent-light)', fontFamily: 'Syne', letterSpacing: '0.16em', borderBottom: '1px solid rgba(139,92,246,0.18)', background: 'rgba(139,92,246,0.08)' }}>
                  Simulasi Pembayaran FIFO (nota terlama dulu)
                </div>
                <div className="p-3 space-y-2 max-h-60 overflow-y-auto">
                  {alloc.map(({ inv, before, pay, after }) => {
                    const willLunas = after <= 0
                    const label = pay <= 0 ? 'Belum Dibayar' : willLunas ? 'Akan Lunas' : 'Cicilan'
                    const color = pay <= 0 ? 'var(--text-muted)' : willLunas ? '#10d98a' : '#f59e0b'
                    return (
                      <div key={inv.id} className="rounded-xl p-2.5"
                        style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
                        <div className="flex justify-between items-center mb-1">
                          <span className="text-xs font-bold" style={{ color: 'var(--text-primary)', fontFamily: 'Syne' }}>
                            {inv.invoiceNo || '—'}
                          </span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg"
                            style={{ color, background: 'rgba(255,255,255,0.04)', border: `1px solid ${color}`, fontFamily: 'Syne' }}>
                            {label}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[11px]" style={{ fontVariantNumeric: 'tabular-nums' }}>
                          <div><span style={{ color: 'var(--text-muted)' }}>Sebelum</span><br /><span style={{ color: 'var(--text-secondary)' }}>{formatRupiah(before)}</span></div>
                          <div><span style={{ color: 'var(--text-muted)' }}>Dibayar</span><br /><span style={{ color: '#10d98a', fontWeight: 700 }}>{formatRupiah(pay)}</span></div>
                          <div className="text-right"><span style={{ color: 'var(--text-muted)' }}>Setelah</span><br /><span style={{ color: after <= 0 ? '#10d98a' : '#ef4444', fontWeight: 700 }}>{formatRupiah(after)}</span></div>
                        </div>
                      </div>
                    )
                  })}
                </div>
                <div className="px-4 py-3 space-y-1" style={{ borderTop: '1px solid rgba(139,92,246,0.18)' }}>
                  <div className="flex justify-between text-xs">
                    <span style={{ color: 'var(--text-muted)' }}>Total Bayar</span>
                    <span style={{ color: '#10d98a', fontWeight: 700, fontFamily: 'Syne', fontVariantNumeric: 'tabular-nums' }}>{formatRupiah(totalPay)}</span>
                  </div>
                  <div className="flex justify-between items-baseline">
                    <span className="text-xs uppercase tracking-wider font-bold" style={{ color: '#f59e0b', fontFamily: 'Syne' }}>Sisa Hutang Setelah</span>
                    <span style={{ color: remainingAfter <= 0 ? '#10d98a' : '#f59e0b', fontWeight: 800, fontFamily: 'Syne', fontSize: 18, fontVariantNumeric: 'tabular-nums' }}>
                      {formatRupiah(remainingAfter)}
                    </span>
                  </div>
                </div>
              </div>

              <PaymentDateInput value={payDate} onChange={setPayDate} disabled={paying || !!paymentIssue?.needsReconciliation} />

              {/* Payment method */}
              <div>
                <label className="block text-xs font-semibold mb-2" style={{ color: 'var(--text-secondary)', fontFamily: 'Syne' }}>
                  Metode Pembayaran
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[{ id: 'cash', label: 'Cash', icon: '💵' }, { id: 'transfer', label: 'Transfer', icon: '🏦' }, { id: 'qris', label: 'QRIS', icon: '📱' }].map(m => (
                    <button key={m.id} onClick={() => setPayMethod(m.id)} disabled={paying || !!paymentIssue?.needsReconciliation}
                      className="flex flex-col items-center gap-1 py-2 rounded-xl text-xs font-medium"
                      style={{
                        background: payMethod === m.id ? 'rgba(139,92,246,0.15)' : 'var(--bg-card)',
                        border: `1px solid ${payMethod === m.id ? 'rgba(139,92,246,0.4)' : 'var(--border)'}`,
                        color: payMethod === m.id ? 'var(--accent-light)' : 'var(--text-muted)', fontFamily: 'Syne',
                      }}>
                      <span>{m.icon}</span> {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Actions */}
              <div className="flex gap-2">
                <Button variant="secondary" className="flex-1" onClick={() => setPayTarget(null)} disabled={paying}>Batal</Button>
                <Button variant="success" className="flex-1" onClick={handlePayCombined} disabled={!canSubmit}>
                  {paying ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  {paying ? 'Memproses pembayaran...' : 'Konfirmasi'}
                </Button>
              </div>
            </div>
          )
        })()}
      </Modal>

      {/* History modal — gabungan semua nota customer */}
      <Modal open={!!historyGroup} onClose={() => setHistoryTarget(null)}
        title="Riwayat Pembayaran" subtitle={historyGroup?.customer?.name} size="md">
        {recvChanges.length > 0 && (
          <div className="rounded-xl p-3 mb-3" style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <div className="text-[10px] font-bold uppercase tracking-wider mb-1.5" style={{ color: 'var(--text-muted)', fontFamily: 'Syne' }}>Riwayat Perubahan Customer</div>
            <div className="space-y-1">
              {recvChanges.map(ch => (
                <div key={ch.id} className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  Piutang dipindahkan dari <b>{ch.old_customer_name || '—'}</b> ke <b>{ch.new_customer_name || '—'}</b> oleh {ch.changed_by_name || 'Admin'} · {formatDate(ch.changed_at)}
                </div>
              ))}
            </div>
          </div>
        )}
        {historyGroup && <ReceivablePaymentHistory key={`${scopeKey}|${historyGroup.key}`}
          invoices={historyGroup.invoices} getDebtPayments={getDebtPayments}
          getReceivablePayments={getReceivablePayments} openInvoice={openInvoice} onEditPaymentDate={editPaymentDate} revision={invoiceRevision} />}

      </Modal>

      {/* Delete confirm — single nota */}
      {invoiceWorkflow && pendingInvoiceChanges.length > 0 && <section className="space-y-2 border-t p-4" aria-label="Permintaan invoice tertunda">
        <h3 className="text-sm font-semibold">Permintaan invoice tertunda</h3>
        {pendingInvoiceChanges.map(intent => <Button key={intent.operationId} variant="secondary"
          onClick={() => {
            setDetailTarget(null)
            setInvoiceAction({ id: intent.invoiceId, mode: intent.kind === 'edit' ? 'edit' : 'delete' })
          }}>
          Periksa Status Invoice {intent.invoiceId.slice(0, 8)}
        </Button>)}
      </section>}
      {invoiceAction && invoiceWorkflow && <InvoiceWorkflowDialog invoiceId={invoiceAction.id} mode={invoiceAction.mode}
        workflow={invoiceWorkflow} products={products} onClose={() => setInvoiceAction(null)}
        onChanged={() => { setDetailTarget(null); setHistoryTarget(null); setPayTarget(null) }} />}
      <Modal open={!invoiceWorkflow && !secureAuthEnabled && !!delTarget} onClose={() => !deletionPending.current && setDelTarget(null)} title="Hapus Catatan Hutang" size="sm">
        <div className="text-center py-2">
          <div className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4"
            style={{ background: 'rgba(255,77,106,0.12)', border: '2px solid rgba(255,77,106,0.3)' }}>
            <AlertTriangle size={24} style={{ color: 'var(--red)' }} />
          </div>
          <p className="text-sm mb-4" style={{ color: 'var(--text-secondary)' }}>
            Hapus catatan hutang <strong>{delTarget?.invoiceNo}</strong>? Riwayat pembayaran juga akan terhapus.
          </p>
          {deleteIssues[delTarget?.id] && <p role="alert" className="mb-3 text-sm" style={{ color: 'var(--red)' }}>
            {deleteIssues[delTarget.id].error}
            {deleteIssues[delTarget.id].needsReconciliation && ' Perlu rekonsiliasi oleh owner. Jangan ulang penghapusan.'}
          </p>}
          <div className="flex gap-3">
            <Button variant="secondary" className="flex-1" onClick={() => setDelTarget(null)} disabled={deleting}>Batal</Button>
            <Button variant="danger" className="flex-1" onClick={handleDelete} disabled={deleting || !!deleteIssues[delTarget?.id]?.needsReconciliation}>Ya, Hapus</Button>
          </div>
        </div>
      </Modal>

      {/* ── PINDAHKAN PIUTANG KE CUSTOMER (Owner/Admin) ── */}
      <Modal open={!!reassign} onClose={() => { setReassign(null); setReassignNewId('') }} title="Pindahkan Piutang ke Customer" subtitle="Perbaiki relasi customer pada nota piutang ini." size="sm">
        {reassign && (
          <div className="space-y-3">
            <div className="rounded-xl p-3" style={{ background: 'var(--bg-elevated)' }}>
              <div className="text-[10px] uppercase" style={{ color: 'var(--text-muted)' }}>Customer Saat Ini</div>
              <div className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{reassign.customer?.name || 'Customer dihapus'}</div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>{reassign.invoices.length} nota · sisa {formatRupiah(reassign.totalRemaining || 0)}</div>
            </div>
            <div>
              <div className="text-xs font-semibold mb-1.5" style={{ color: 'var(--text-secondary)', fontFamily: 'Syne' }}>Pilih Customer Baru</div>
              <CustomerPicker customers={customers} value={reassignNewId} onChange={setReassignNewId} />
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => { setReassign(null); setReassignNewId('') }}>Batal</Button>
              <Button variant="primary" className="flex-1" disabled={reassignBusy || !reassignNewId} onClick={submitReassign}>
                {reassignBusy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Simpan Perubahan
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
