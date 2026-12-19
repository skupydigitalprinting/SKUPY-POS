import React, { useEffect, useState } from 'react'
import { PenTool, RefreshCw } from 'lucide-react'
import { getDataClient } from '../lib/supabase'

export function useDesigners(bookId, enabled, revision = 0) {
  const [result, setResult] = useState(null)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    setResult(null)
    if (!enabled) return
    async function load() {
      try {
        const { data, error } = await getDataClient().rpc('production_designers', { p_book: bookId })
        if (error || !Array.isArray(data)) throw new Error()
        if (active) setResult({ bookId, people: data })
      } catch {
        if (active) setResult({ bookId, failed: true })
      }
    }
    load()
    return () => { active = false }
  }, [bookId, enabled, revision, attempt])
  const current = enabled && result && result.bookId === bookId ? result : null
  return { people: current?.people || [], loading: !current, failed: current?.failed,
    reload: () => retry(n => n + 1) }
}

export function DesignerSelect({ team, value, onChange, disabled, currentName, editing = false }) {
  const choices = team.people.filter(person => person.eligible)
  const missing = value && !choices.some(p => p.id === value)
  const placeholder = team.loading ? 'Memuat tim…' : team.failed ? 'Gagal memuat tim'
    : !choices.length ? 'Belum ada desainer' : editing ? 'Pilih desainer' : 'Belum ditugaskan'
  return <div className="flex gap-2 items-center min-w-0">
    <label className="flex flex-1 items-center gap-2 min-w-0">
      <span className="flex gap-1 items-center whitespace-nowrap text-xs font-semibold" style={{color:'var(--accent-light)'}}>
        <PenTool size={14}/> PIC Desain
      </span>
      <select aria-label="PIC Desain" className="min-w-0 flex-1 text-xs rounded-xl px-2 py-2"
        style={{ background:'var(--bg-card)', border:'1px solid var(--border-strong)', color:'var(--text-primary)', minHeight:38 }}
        value={value} disabled={disabled || team.loading || (!choices.length && !value)}
        onChange={e => onChange(e.target.value)}>
        <option value="" disabled={editing}>{placeholder}</option>
        {missing && <option disabled value={value}>{currentName || 'PIC'}{!team.loading && !team.failed ? ' · tidak aktif' : ''}</option>}
        {choices.map(p => <option key={p.id} value={p.id}>{p.name} · {p.open} aktif</option>)}
      </select>
    </label>
    {(team.failed || !choices.length || missing) && !team.loading &&
      <button type="button" disabled={disabled} aria-label="Muat ulang desainer" className="p-2" onClick={team.reload}><RefreshCw size={15}/></button>}
  </div>
}

export function DesignReport({ bookId, revision }) {
  const team = useDesigners(bookId, true, revision)
  return <section className="pt-panel design-report" aria-label="Rekap desain">
    <div className="flex items-center justify-between gap-2">
      <h3 className="flex items-center gap-2"><PenTool size={18} className="text-violet-400"/>Rekap desain</h3>
      <span className="text-xs" style={{color:'var(--text-secondary)'}}>WIB</span>
    </div>
    {team.loading ? <p>Memuat rekap…</p> : team.failed ?
      <button onClick={team.reload}>Coba muat rekap lagi</button> :
      !team.people.length ? <p>Belum ada desainer di book ini.</p> :
      <>
        <table className="w-full text-right tabular-nums my-3">
          <thead><tr><th>Desainer</th><th>Aktif</th><th>Hari ini</th><th>Bulan ini</th><th>Total</th></tr></thead>
          <tbody>{team.people.map(p => <tr key={p.id}>
            <th scope="row" className="capitalize">{p.name}{!p.eligible && <small className="block normal-case">Tidak aktif</small>}</th>
            <td className="text-amber-300">{p.open}</td><td>{p.today}</td><td>{p.month}</td>
            <td className="font-bold text-emerald-400">{p.completed}</td>
          </tr>)}</tbody>
        </table>
        <p>Desain aktif sejak PIC dipilih. Saat foto Desain tersimpan, satu order dihitung sebagai satu desain selesai.</p>
      </>}
  </section>
}

export function OrderDesigner({ order, designer, locked, busy, setBusy, onAssigned }) {
  const team = useDesigners(order.bookId, !!order.bookId && !locked)
  const [message, setMessage] = useState('')
  if (locked || !order.bookId) return designer && <p className="capitalize">PIC Desain · {designer.name}</p>
  async function assign(id) {
    if (!id || busy || id === designer?.id) return
    if (designer && !window.confirm('Pindahkan desain dari '+designer.name+' ke '+team.people.find(p=>p.id===id)?.name+'?')) return
    setBusy(true)
    setMessage('')
    try {
      const { data, error } = await getDataClient().rpc('production_set_designer', {
        oid: order.id, designer: id, previous: designer?.id || null,
      })
      if (error || data !== true) throw new Error()
      onAssigned(team.people.find(p => p.id === id))
      setMessage('PIC Desain tersimpan.')
      team.reload()
    } catch {
      setMessage('Penugasan belum terkonfirmasi. Kembali ke daftar dan periksa PIC sebelum mencoba lagi.')
    } finally { setBusy(false) }
  }
  return <section className="pt-panel space-y-2">
    <DesignerSelect editing team={team} value={designer?.id || ''} currentName={designer?.name} disabled={busy} onChange={assign}/>
    <p role="status">{message || (designer ? 'PIC bisa diganti sampai foto Desain tersimpan.' :
      'Pilih PIC agar tugas masuk ke antrean desainer setelah foto Order tersimpan. Tanpa PIC, desain tidak masuk rekap tim.')}</p>
  </section>
}
