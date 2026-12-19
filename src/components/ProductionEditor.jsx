import React, { useState } from 'react'
import { ArrowLeft, Copy, MessageCircle } from 'lucide-react'
import { getDataClient } from '../lib/supabase'
import { progressUrl } from '../utils/invoiceShare'
import { modes, stages, Progress, Timeline } from './ProductionTrack'
import { OrderDeadline } from './ProductionDeadline'
import { OrderDesigner } from './DesignTeam'

import ProductionPhoto from './ProductionPhoto'
import { photoRecord } from '../utils/productionPhoto'

export function Editor({ order, current, back, saved, worker = false, designer, onAssigned, deadline, onDeadline }) {
  const [mode,setMode] = useState('jersey')
  const [photo,setPhoto] = useState(null)
  const [note,setNote] = useState('')
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const job = current?.mode ? current : { ...current, mode, history:[] }
  const index = job.history.length
  const steps = stages(job.mode)
  const url = job.token ? progressUrl(job.token) : ''
  const phone = (order.customerPhone || '').replace(/\D/g,'').replace(/^0/,'62')
  function selectPhoto(value) {
    setPhoto(value)
    setMessage('')
  }
  async function submit() {
    if (!photo || busy) return
    setBusy(true)
    try {
      const {data,error} = await getDataClient().rpc('production_record_photo',
        photoRecord(order.id,job.mode,index,photo,note))
      if (error || !data) throw new Error()
      saved(data)
      setPhoto(null)
      setNote('')
      setMessage(steps[index]+' tersimpan.')
    } catch { setMessage('Penyimpanan belum terkonfirmasi. Kembali ke daftar dan muat ulang sebelum mencoba lagi.') }
    finally { setBusy(false) }
  }
  if (!worker && current && !job.token) return <><button onClick={back}>Kembali</button> Pelanggan berubah. Tautan dinonaktifkan.</>
  return <div className="max-w-5xl mx-auto space-y-4">
    <div className="flex gap-3 items-center"><button disabled={busy} onClick={back}><ArrowLeft size={17}/>Daftar</button>
      <b>{order.invoiceNo} · {order.customer}</b></div>
    {!current?.mode && <div className="flex gap-2">{Object.entries(modes).map(([key,name])=>
      <button key={key} disabled={busy} aria-pressed={key===mode} onClick={()=>setMode(key)}>{name}</button>)}</div>}
    <Progress job={job}/>
    <OrderDeadline worker={worker} orderId={order.id} value={worker ? order.deadline : deadline}
      done={!steps[index]} busy={busy} setBusy={setBusy} onSaved={onDeadline}/>
    {!worker && onAssigned && <OrderDesigner order={order} designer={designer} locked={index>1}
      busy={busy} setBusy={setBusy} onAssigned={onAssigned}/>}
    <div className="grid md:grid-cols-2 gap-4 items-start">
      <div className="space-y-4">
        {steps[index] && <section className="pt-panel space-y-3">
          <h3>Foto wajib · {steps[index]}</h3>
          <ProductionPhoto stage={steps[index]} photo={photo} onChange={selectPhoto} busy={busy} setBusy={setBusy}/>
          <input disabled={busy} placeholder="Catatan untuk pelanggan (opsional)" maxLength={240} value={note} onChange={e=>setNote(e.target.value)}/>
          <p>Foto dan catatan terlihat di link pelanggan setelah disimpan. Nama pengunggah hanya untuk tim internal.</p>
          <button className="pt-primary w-full" disabled={!photo || busy} onClick={submit}>
            {busy?'Memproses…':steps[index+1]?'Simpan & lanjut ke '+steps[index+1]:'Selesaikan produksi'}</button>
        </section>}
        {message && <div role="status">{message}</div>}
        {current && !worker && <section className="pt-panel space-y-3"><h3>Tautan pelanggan</h3>
          <input readOnly onFocus={e=>e.target.select()} value={url} aria-label="Tautan progres"/>
          <div className="flex flex-wrap gap-2">
            <button onClick={async()=>{try { await navigator.clipboard.writeText(url); setMessage('Tautan disalin.') }
              catch { setMessage('Pilih dan salin tautan secara manual.') }}}><Copy size={16}/>Salin</button>
            <a target="_blank" rel="noreferrer" href={'https://wa.me/'+phone+'?text='+encodeURIComponent('Pantau progres '+order.invoiceNo+' di '+url)}><MessageCircle size={16}/>WhatsApp</a>
          </div></section>}
      </div>
      {worker ? <section className="pt-panel"><h3>Detail pekerjaan</h3>{order.items?.map((item,i)=><p key={i}>{item.qty} {item.unit} · {item.name}</p>)}</section> : <Timeline job={job}/>}
    </div>
  </div>
}
