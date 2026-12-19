import React, { useEffect, useState } from 'react'
import { CalendarClock, Check, X } from 'lucide-react'
import { deadlineLabel, deadlineStatus, deadlineTime } from '../lib/productionDeadline'
import { getDataClient } from '../lib/supabase'

export function useClock() {
  const [now,setNow]=useState(Date.now)
  useEffect(()=>{
    const tick=()=>setNow(Date.now())
    const interval=setInterval(tick,30000)
    window.addEventListener('focus',tick)
    return ()=>{clearInterval(interval); window.removeEventListener('focus',tick)}
  },[])
  return now
}

const priority = {
  late:['Terlambat','text-rose-300 bg-rose-400/10'],
  soon:['≤ 2 jam','text-orange-300 bg-orange-400/10'],
  day:['≤ 24 jam','text-amber-300 bg-amber-400/10'],
  scheduled:['Target','text-sky-300 bg-sky-400/10'],
}
export function DeadlineBadge({value,now,done}) {
  const status = deadlineStatus(value,now,done)
  if (!status) return null
  const [label,color] = priority[status]
  return <span className={'inline-flex flex-wrap gap-x-2 gap-y-1 items-center rounded-xl px-3 py-2 mt-2 text-xs font-medium '+color}>
    <span className="inline-flex items-center gap-1 font-bold"><CalendarClock size={15}/>{label}</span>
    <time dateTime={value+':00+07:00'}>{deadlineLabel(value)}</time>
  </span>
}

export function DeadlineInput({value,onChange,disabled}) {
  return <div className="min-w-0 flex-1">
    <label className="flex gap-x-3 gap-y-1 flex-wrap items-center">
      <span className="inline-flex gap-1 items-center text-xs font-semibold" style={{color:'var(--accent-light)'}}>
        <CalendarClock size={14}/>Deadline produksi · WIB
      </span>
      <input aria-label="Deadline produksi WIB" type="datetime-local" step="60"
        min="2000-01-01T00:00" max="9999-12-31T23:59"
        className="rounded-xl px-2 py-2 flex-1 text-sm" disabled={disabled} value={value || ''}
        onChange={e=>onChange(e.target.value)}
        style={{minWidth:'min(100%, 190px)',maxWidth:'100%',minHeight:38,colorScheme:'dark',
          background:'var(--bg-card)',border:'1px solid var(--border-strong)',color:'var(--text-primary)'}}/>
    </label>
    {value && deadlineTime(value)<Date.now() &&
      <span className="text-xs text-rose-300">Waktu ini sudah lewat.</span>}
  </div>
}

export function OrderDeadline({orderId,value,onSaved,busy,setBusy,done,worker}) {
  const [draft,setDraft]=useState(value || '')
  const [message,setMessage]=useState('')
  const now=useClock()
  const dirty=draft!==(value || '')
  if (done) return value ? <p>Target produksi · {deadlineLabel(value)}</p> : null
  if (worker) return <DeadlineBadge value={value} now={now}/>
  async function save() {
    if (busy || !dirty) return
    if (draft && !Number.isFinite(deadlineTime(draft))) return setMessage('Periksa tanggal dan jam.')
    if (!draft && !window.confirm('Hapus deadline dan hentikan pengingat waktu order ini?')) return
    setBusy(true)
    try {
      const {data,error}=await getDataClient().rpc('production_set_deadline',{
        oid:orderId,target:draft || null,previous:value || null,
      })
      if (error || data!==true) throw new Error()
      onSaved(draft || null)
      setMessage(draft?'Deadline tersimpan.':'Deadline dihapus.')
    } catch { setMessage('Belum tersimpan. Kembali ke daftar dan muat ulang untuk memeriksa deadline terbaru.') }
    finally { setBusy(false) }
  }
  function change(next){ setDraft(next); setMessage('') }
  return <section className="pt-panel">
    <div className="flex flex-wrap items-end gap-2">
      <DeadlineInput value={draft} onChange={change} disabled={busy}/>
      {draft && <button disabled={busy} onClick={()=>change('')} aria-label="Kosongkan deadline"><X size={16}/></button>}
      {dirty && <button disabled={busy} onClick={save}><Check size={16}/>{draft?'Simpan deadline':'Hapus deadline'}</button>}
    </div>
    {message && <p className="mt-2" role="status">{message}</p>}
    {dirty ? <p className="mt-2">Perubahan deadline belum disimpan.</p> : <DeadlineBadge value={value} now={now}/>}
  </section>
}
