import React, { useState } from 'react'
import { ArrowLeft, Camera, Copy, MessageCircle } from 'lucide-react'
import { getDataClient } from '../lib/supabase'
import { progressUrl } from '../utils/invoiceShare'
import { modes, stages, Progress, Timeline } from './ProductionTrack'
import { OrderDeadline } from './ProductionDeadline'
import { OrderDesigner } from './DesignTeam'

async function compress(file) {
  const image = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const scale = Math.min(1,1200/Math.max(image.width,image.height))
    canvas.width = Math.round(image.width*scale)
    canvas.height = Math.round(image.height*scale)
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
    for (const quality of [.83,.65,.45,.28]) {
      const data = canvas.toDataURL('image/jpeg',quality)
      if (data.startsWith('data:image/jpeg;') && data.length<400000) return data
    }
    throw new Error()
  } finally { image.close() }
}

export function Editor({ order, current, back, saved, worker = false, designer, onAssigned, deadline, onDeadline }) {
  const [mode,setMode] = useState('jersey')
  const [photo,setPhoto] = useState('')
  const [note,setNote] = useState('')
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const job = current?.mode ? current : { ...current, mode, history:[] }
  const index = job.history.length
  const steps = stages(job.mode)
  const url = job.token ? progressUrl(job.token) : ''
  const phone = (order.customerPhone || '').replace(/\D/g,'').replace(/^0/,'62')
  async function choose(e) {
    const file = e.target.files[0]
    if (!file) return
    e.target.value=''
    setPhoto('')
    setMessage('')
    setBusy(true)
    try { setPhoto(await compress(file)) }
    catch { setMessage('Foto tidak terbaca atau terlalu besar. Pilih JPG atau PNG lain.') }
    finally { setBusy(false) }
  }
  async function submit() {
    if (!photo || busy) return
    setBusy(true)
    try {
      const {data,error} = await getDataClient().rpc(worker ? 'production_finish' : 'production_step',{
        oid:order.id,kind:job.mode,idx:index,jpeg:photo.split(',')[1],note:note.trim(),
      })
      if (error || !data) throw new Error()
      saved(data)
      setPhoto('')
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
          <label className="pt-upload">
            <input type="file" className="sr-only" disabled={busy} accept="image/*" onChange={choose}/>
            {photo && <img alt="Pratinjau" className="max-h-52 rounded-xl" src={photo}/>}
            <span className="flex items-center gap-2"><Camera size={18}/>{photo?'Ganti foto':'Ambil atau pilih foto'}</span>
          </label>
          <input disabled={busy} placeholder="Catatan untuk pelanggan (opsional)" maxLength={240} value={note} onChange={e=>setNote(e.target.value)}/>
          <p>Foto dan catatan terlihat oleh siapa pun yang memiliki tautan. Pastikan tidak ada data pribadi.</p>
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
