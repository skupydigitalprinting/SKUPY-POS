import React, { useEffect, useState } from 'react'
import { Check, X, ZoomIn } from 'lucide-react'
import CustomerStatus from './CustomerStatus'
import { photoTime } from '../utils/productionPhoto'
import './production.css'

export const modes = { jersey: 'Produksi Jersey', press: 'Print Press Saja' }
export function stages(mode) {
  return ['Order', 'Desain', 'Cetak', 'Press', ...(mode === 'jersey' ? ['Cutting', 'Jahit', 'Finishing'] : []), 'Selesai']
}

// Public read uses only the project anon key, even on a logged-in cashier's phone.
async function read(ticket, picture, signal) {
  const apikey = import.meta.env.VITE_SUPABASE_ANON_KEY
  const isUpdate=typeof picture==='string'
  const rpc=isUpdate?'production_update_photo':'production_track'
  const response = await fetch(import.meta.env.VITE_SUPABASE_URL + '/rest/v1/rpc/'+rpc, {
    method: 'POST', headers: { apikey, 'Content-Type': 'application/json' },
    body: JSON.stringify(isUpdate?{ticket,photo_id:picture}:{ticket,picture}), signal, cache: 'no-store',
  })
  if (!response.ok) throw new Error()
  return response.json()
}

export function Progress({ job }) {
  const steps = stages(job.mode)
  const count = job.history.length
  const percent = Math.round(count * 100 / steps.length)
  return <header className="pt-hero" aria-live="polite">
    <div className="flex items-center justify-between gap-3">
      <div><small>{modes[job.mode]}</small>
        <h2 key={count}>{steps[count] ? 'Tahap ' + steps[count] : 'Produksi selesai'}</h2>
        <p>{count} dari {steps.length} tahap selesai</p>
      </div>
      <strong>{percent}%</strong>
    </div>
    <div className="pt-meter" role="progressbar" aria-label="Progres produksi" aria-valuenow={percent}>
      <i style={{ width: percent + '%' }}/>
    </div>
  </header>
}

export function Timeline({ job,updates=[] }) {
  const [photo,setPhoto] = useState(null)
  const [error,setError] = useState('')
  const [loading,setLoading] = useState(null)
  async function show(i) {
    setLoading(i)
    setError('')
    try {
      const data = await read(job.token,i)
      if (!data) throw new Error()
      setPhoto('data:image/jpeg;base64,' + data)
    } catch { setError('Foto tidak dapat dibuka. Coba lagi.') }
    finally { setLoading(null) }
  }
  return <section className="pt-panel">
    <h3>Riwayat produksi</h3>
    {error && <p role="alert">{error}</p>}
    <ol>{stages(job.mode).map((name,i) => {
      const entry = job.history[i]
      const details = job.photos?.[i]
      const active = i === job.history.length
      return <li className={entry ? 'done' : active ? 'current' : ''} key={name}>
        <span>{entry ? <Check size={15}/> : i+1}</span>
        <div className="flex-1 min-w-0"><b>{name}</b>
          {active && <p>Sedang berlangsung</p>}
          {updates.filter(x=>x.step===i).map(x=><div key={x.id} className="pt-interim">
            <button disabled={loading!==null} onClick={()=>show(x.id)}>
              <ZoomIn size={15}/>{loading===x.id?'Memuat…':'Foto proses'}
            </button>
            <p>{photoTime(x.at)}</p>
            <p>{x.by} · {x.source==='camera'?'Kamera · Diambil '+photoTime(x.takenAt):'Galeri'}</p>
            {x.note}
          </div>)}
          {entry && <><p>{photoTime(entry.at)}</p>
            {details && <p className="break-words">{details.by} · {details.source==='camera'
              ? 'Kamera · Diambil '+photoTime(details.takenAt) : 'Galeri'}</p>}
            <div className="break-words">{entry.note}</div></>}
        </div>
        {entry && <button disabled={loading!==null} onClick={()=>show(i)} aria-label={'Lihat foto '+name}>
          <ZoomIn size={16}/>{loading===i?'…':'Foto'}</button>}
      </li>
    })}</ol>
    {photo && <dialog className="pt-modal" ref={el=>{ if(el && !el.open) el.showModal() }} onClose={()=>setPhoto(null)}>
      <button className="absolute top-2 right-2" aria-label="Tutup foto" onClick={()=>setPhoto(null)}><X/></button>
      <img src={photo} alt="Dokumentasi produksi"/>
    </dialog>}
  </section>
}

export default function ProductionTrack({ ticket }) {
  const [job,setJob] = useState()
  const [error,setError] = useState('')
  useEffect(()=>{
    const controller = new AbortController()
    let timer,loading=false
    async function update() {
      if(loading || document.hidden) return
      clearTimeout(timer)
      loading=true
      let delay=5000
      try {
        const data = await read(ticket,null,controller.signal)
        if (controller.signal.aborted) return
        setJob(data && {...data,token:ticket})
        if(!data?.mode || data.history.length===stages(data.mode).length) delay=20000
        setError('')
      } catch {
        if (controller.signal.aborted) return
        delay=20000
        setError('Koneksi terputus. Mencoba lagi dalam 20 detik.')
      }
      loading=false
      if (!controller.signal.aborted) timer=setTimeout(update,delay)
    }
    update()
    document.addEventListener('visibilitychange',update)
    return ()=>{ controller.abort(); clearTimeout(timer);document.removeEventListener('visibilitychange',update) }
  },[ticket])
  return <CustomerStatus job={job} error={error} read={read} steps={job?stages(job.mode):[]}
    mode={job && modes[job.mode]}/>
}
