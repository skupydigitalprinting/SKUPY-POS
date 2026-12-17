import React, { useEffect, useState } from 'react'
import { Camera, Check, MessageCircle, X, ZoomIn } from 'lucide-react'
import { formatRupiah } from '../utils/helpers'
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
      const active = i === job.history.length
      return <li className={entry ? 'done' : active ? 'current' : ''} key={name}>
        <span>{entry ? <Check size={15}/> : i+1}</span>
        <div className="flex-1 min-w-0"><b>{name}</b>
          {active && <p>Sedang berlangsung</p>}
          {entry && <><p>{new Date(entry.at).toLocaleString('id-ID',{ dateStyle:'medium', timeStyle:'short' })}</p>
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
        setJob(data && {...data,token:ticket})
        setError('')
      } catch { setError('Koneksi terputus. Mencoba lagi dalam 20 detik.') }
      if (!controller.signal.aborted) timer=setTimeout(update,20000)
    }
    update()
    return ()=>{ controller.abort(); clearTimeout(timer) }
  },[ticket])
  const balance = Math.max(0,job?.total-job?.paid)
  const phone = job?.phone?.replace(/\D/g,'').replace(/^0/,'62')
  return <main className="pt-root h-dvh overflow-y-auto">
    <div className="max-w-xl mx-auto space-y-4 p-4 sm:p-7">
      <div className="flex items-center gap-2"><Camera size={20}/><b>{job?.shop || 'SKUPY Track'}</b>
        <span className="ml-auto text-xs">{job?.invoice}</span></div>
      {error && <p role="alert">{error}</p>}
      {!job && !error && <p>{job===null?'Tautan tidak tersedia. Hubungi admin.':'Memuat progres…'}</p>}
      {job && <><Progress job={job}/><Timeline job={job}/>
        <section className="pt-panel space-y-3"><h3>Pembayaran</h3>
          {[['Total',job.total],['Sudah dibayar',job.paid],['Sisa tagihan',balance]].map(([label,v])=>
            <div className="flex justify-between" key={label}>{label}<b>{formatRupiah(v)}</b></div>)}
          {!balance ? <b className="text-emerald-400">Lunas</b> : phone ?
            <a className="pt-primary" href={'https://wa.me/'+phone+'?text='+encodeURIComponent('Halo, saya ingin melunasi '+job.invoice+' sebesar '+formatRupiah(balance)+'. Mohon informasi pembayaran.')}>
              <MessageCircle size={18}/>Pelunasan via WhatsApp</a> : <p>Hubungi admin untuk pelunasan.</p>}
        </section></>}
    </div>
  </main>
}
