import React, { useEffect, useState } from 'react'
import { Archive, Search } from 'lucide-react'
import { getDataClient } from '../lib/supabase'
import { readInvoiceArchive } from '../lib/invoiceArchive'
import { formatDateTime, formatRupiah } from '../utils/helpers'
import { Badge, Button, Input } from './ui'
import Modal from './Modal'

function ArchiveDialog({ bookId, onClose }) {
  const [search, setSearch] = useState('')
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState(null)
  useEffect(() => {
    let current = true
    setResult(null)
    readInvoiceArchive(getDataClient(), bookId).then(response => {
      if (current) setResult(response)
    })
    return () => { current = false }
  }, [bookId, retry])

  const term = search.trim().toLowerCase()
  const matches = (result?.data || []).filter(row =>
    [row.invoice_no, row.customer].some(value => value?.toLowerCase().includes(term)))
  return (
    <Modal open title="Arsip Invoice" size="lg" onClose={onClose}
      subtitle="Pesanan yang dibatalkan otomatis masuk ke arsip. Riwayat ini hanya untuk dilihat.">
      <Input type="search" aria-label="Cari invoice batal" placeholder="Cari nomor invoice atau nama pelanggan"
        prefix={<Search size={15} />} value={search} onChange={e => setSearch(e.target.value)} />
      <div className="mt-4 space-y-3 text-sm" style={{ color: 'var(--text-secondary)' }}>
        {!result ? <p role="status">Memuat arsip…</p> : result.error ? <>
          <p role="alert">Arsip belum dapat dimuat.</p>
          <Button variant="secondary" onClick={() => setRetry(value => value + 1)}>Coba Lagi</Button>
        </> : !matches.length ? (
          <p role="status">{term ? 'Tidak ada invoice yang cocok.' : 'Belum ada invoice yang dibatalkan.'}</p>
        ) : matches.map(row => (
          <article key={row.id} className="rounded-xl p-4"
            style={{ background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="font-semibold text-xs break-all" style={{ color: 'var(--accent-light)' }}>{row.invoice_no}</span>
              <Badge color="red">Dibatalkan</Badge>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-3 mt-3">
              <div className="min-w-0">
                <p className="font-bold break-words" style={{ color: 'var(--text-primary)' }}>{row.customer || 'Pelanggan umum'}</p>
                <p className="text-xs mt-1">{formatDateTime(row.created_at)}{row.cashier && ` · ${row.cashier}`}</p>
              </div>
              <div>
                <p className="text-xs">Nilai invoice</p>
                <p className="font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>{formatRupiah(row.total)}</p>
              </div>
            </div>
          </article>
        ))}
      </div>
    </Modal>
  )
}

export default function InvoiceArchive({ bookId, currentUser }) {
  const [open, setOpen] = useState(false)
  if (currentUser?.role !== 'owner') return null
  return <>
    <Button variant="secondary" onClick={() => setOpen(true)}>
      <Archive size={16} /> Arsip Invoice
    </Button>
    {open && <ArchiveDialog key={bookId || 'all'} bookId={bookId} onClose={() => setOpen(false)} />}
  </>
}
