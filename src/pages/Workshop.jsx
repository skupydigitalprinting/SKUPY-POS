import { BriefPreview } from '../components/ProductionBrief'
import React, { useEffect, useState } from 'react'
import { Camera, ChevronDown, LogOut, RefreshCw, Search, Users, Layers } from 'lucide-react'
import { getDataClient } from '../lib/supabase'
import { divisions } from '../lib/productionProfile'
import { DeadlineBadge, useClock } from '../components/ProductionDeadline'
import { ProductionNotifications, logoutWorkshop } from '../components/ProductionNotifications'
import { Editor } from '../components/ProductionEditor'
import { modes, stages } from '../components/ProductionTrack'

export function Team({onChanged}) {
  const [registered,setRegistered] = useState(null)
  const [members,setMembers] = useState([])
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  async function update(person,division) {
    if (person && !window.confirm(division
      ? person.name+' akan masuk ke mode '+division+' tanpa akses kasir. Simpan?'
      : 'Kembalikan akses kasir untuk '+person.name+'?')) return
    setBusy(true)
    setMessage('')
    try {
      const {data,error} = await getDataClient().rpc('production_team',{
        member:person?.id || null, assignment:division || null,
      })
      if (error || !data) throw new Error()
      setMembers(data)
      const devices = await Promise.resolve(getDataClient().rpc('production_push_coverage')).catch(()=>null)
      setRegistered(Array.isArray(devices?.data) ? devices.data : null)
      if (person) onChanged?.()
      setMessage(!data.length ? 'Belum ada akun staf aktif.' : person ? 'Tersimpan. Masuk ulang di HP untuk langsung menerapkan perubahan.' : '')
    } catch { setMessage('Gagal memuat atau menyimpan divisi. Periksa koneksi dan migrasi produksi 019.') }
    finally { setBusy(false) }
  }
  return <details className="pt-panel" onToggle={e=>{if(e.currentTarget.open) update()}}>
    <summary className="flex gap-2 items-center cursor-pointer"><Users size={19}/>Atur divisi karyawan<ChevronDown className="ml-auto" size={18}/></summary>
    <p className="my-3">Pilih Cutting + Jahit untuk staf yang menangani kedua tahap. Divisi Selesai mengunggah foto terakhir. Tugas mengikuti akses book staf.</p>
    {members.map(m=><label className="flex flex-wrap gap-2 justify-between items-center py-2" key={m.id}>
      <span>{m.name} · @{m.username}
        {!m.hasBook && <span className="block text-xs text-amber-300">Belum ada akses book aktif</span>}
        {m.division && registered && <span className={'block text-xs '+(registered.includes(m.id)?'text-emerald-300':'text-amber-300')}>
          {registered.includes(m.id)?'Notifikasi · HP terdaftar':'Notifikasi · Belum aktif'}
        </span>}
      </span>
      <select disabled={busy} value={m.division || ''} onChange={e=>update(m,e.target.value)}>
        <option value="">Kasir</option>
        {divisions.map(d=><option key={d}>{d}</option>)}
      </select>
    </label>)}
    <div role="status">{busy?'Memproses…':message}</div>
  </details>
}

export default function Workshop({user,logout}) {
  const now=useClock()
  const [queue,setQueue] = useState(null)
  const [order,select] = useState(null)
  const [query,search] = useState('')
  const [notice,notify] = useState('')
  const [failed,setFailed] = useState(false)
  const [revision,refresh] = useState(0)
  const [loading,setLoading] = useState(false)
  useEffect(()=>{
    function receive(event) {
      if (event.data==='production-refresh') refresh(v=>v+1)
    }
    navigator.serviceWorker?.addEventListener('message',receive)
    return ()=>navigator.serviceWorker?.removeEventListener('message',receive)
  },[])
  useEffect(()=>{
    if (order) return
    let active=true, timer
    async function load() {
      setLoading(true)
      try {
        const {data,error} = await getDataClient().rpc('production_queue')
        if (!active) return
        if (error || data?.division!==user.division) throw new Error()
        setQueue(data)
        setFailed(false)
      } catch {
        if (active) {setQueue(null);setFailed(true)}
      } finally {
        if (active) {setLoading(false);timer=setTimeout(load,20000)}
      }
    }
    load()
    return ()=>{active=false;clearTimeout(timer)}
  },[order,user.division,revision])
  function close(message='') {
    notify(message)
    select(null)
    setQueue(null)
    search('')
  }
  const jobs=queue?.jobs.filter(t=>(t.invoiceNo+' '+t.customer+' '+(t.brief?.po || '')).toLowerCase().includes(query.toLowerCase().trim())) || []
  const nextStage=order && stages(order.mode)[order.history.length+1]
  return <main className="pt-root h-dvh overflow-y-auto p-4">
    <div className="max-w-xl mx-auto space-y-4">
      {!order && <div className="flex items-center justify-between gap-2">
        <b className="truncate">Halo, {user.name}</b>
        <button onClick={()=>logoutWorkshop(logout)}><LogOut size={16}/>Keluar</button>
      </div>}
      {order ? <Editor worker order={order} current={order} back={()=>close()}
        saved={()=>close(order.invoiceNo+(nextStage?' tersimpan · Lanjut ke '+nextStage:' · Produksi selesai'))}/> :
        <>
          <header className="pt-hero flex justify-between items-center gap-3">
            <div><small>SKUPY · Produksi</small><h2>Divisi {user.division}</h2>
              <p>{queue ? queue.jobs.length+' pekerjaan menunggu' : failed?'Antrean tidak tersedia':'Memuat antrean…'}</p>
            </div>
            <button aria-label="Muat ulang" disabled={loading} onClick={()=>refresh(v=>v+1)}><RefreshCw size={18} className={loading?'motion-safe:animate-spin':''}/></button>
          </header>
          <ProductionNotifications/>
          {notice && <p role="status" className="pt-panel">{notice}</p>}
          {failed && <p role="alert">Periksa koneksi dan muat ulang. Jika divisi berubah, masuk kembali.</p>}
          {queue && !queue.hasBook && <p>Minta owner memberikan akses book untuk menerima pekerjaan.</p>}
          {queue?.hasBook && <>
            <label className="relative block"><Search size={18} className="absolute left-3 top-3"/>
              <input style={{paddingLeft:40,fontSize:16}} placeholder="Cari PO, invoice atau pelanggan" value={query} onChange={e=>search(e.target.value)}/></label>
            {!jobs.length && <section className="pt-panel text-center"><Layers className="mx-auto mb-2 text-violet-400"/>
              {query?'Pesanan tidak ditemukan.':'Antrean kosong. Tugas baru akan muncul otomatis.'}</section>}
            {jobs.map(job=>{
              const steps=stages(job.mode)
              const stage=steps[job.history.length]
              const percent=Math.round(job.history.length*100/steps.length)
              return <button key={job.id} className="pt-card w-full" onClick={()=>{select(job);notify('')}}>
                <div className="flex justify-between"><small>{job.invoiceNo}</small><b>{modes[job.mode]}</b></div>
                <DeadlineBadge value={job.deadline} now={now}/>
                <h3>{job.customer || 'Umum'}</h3>
                <BriefPreview worker brief={job.brief}/>
                {job.items?.map((item,i)=><p key={i}>{item.qty} {item.unit} · {item.name}</p>)}
                <div className="flex items-center gap-3 mt-4"><div className="pt-meter flex-1" style={{margin:0}}><i style={{width:percent+'%'}}/></div>{percent}%</div>
                <span className="mt-4 flex items-center justify-center gap-2 bg-violet-600 rounded-xl py-3 font-semibold"><Camera size={18}/>{stage} · Foto {job.shared===false?'opsional':'wajib'}</span>
              </button>
            })}
          </>}
        </>}
    </div>
  </main>
}
