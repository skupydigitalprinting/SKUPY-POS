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
  const response = await fetch(import.meta.env.VITE_SUPABASE_URL + '/rest/v1/rpc/production_track', {
    method: 'POST', headers: { apikey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket, picture }), signal, cache: 'no-store',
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
        <p>{count} dari {steps.length} tahap terdokumentasi</p>
      </div>
      <strong>{percent}%</strong>
    </div>
    <div className="pt-meter" role="progressbar" aria-label="Progres produksi" aria-valuenow={percent}>
      <i style={{ width: percent + '%' }}/>
    </div>
  </header>
}

export function Timeline({ job }) {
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
    let timer
    async function update() {
      try {
        const data = await read(ticket,null,controller.signal)
        if (controller.signal.aborted) return
        setJob(data && {...data,token:ticket})
        setError('')
      } catch {
        if (controller.signal.aborted) return
        setError('Koneksi terputus. Mencoba lagi dalam 20 detik.')
      }
      if (!controller.signal.aborted) timer=setTimeout(update,20000)
    }
    update()
    return ()=>{ controller.abort(); clearTimeout(timer) }
  },[ticket])
  return <CustomerStatus job={job} error={error} read={read} steps={job?stages(job.mode):[]}
    mode={job && modes[job.mode]}/>
}
