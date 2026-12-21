import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Copy, MessageCircle, Send, CircleCheck, CheckCheck, Clock3 } from 'lucide-react'
import { getDataClient } from '../lib/supabase'
import { progressUrl } from '../utils/invoiceShare'
import { stages, Progress, Timeline } from './ProductionTrack'
import { ModePicker, ModeCorrection } from './ProductionMode'
import { OrderDeadline } from './ProductionDeadline'
import { OrderDesigner } from './DesignTeam'

import ProductionPhoto from './ProductionPhoto'
import { photoRecord, photoTime } from '../utils/productionPhoto'

function FinishDialog({stage,next,photo,confirm,cancel}) {
  const ref=useRef(null)
  useEffect(()=>{
    const dialog=ref.current
    if(!dialog.open) dialog.showModal()
  },[])
  return <dialog className="pt-camera pt-confirm space-y-3" ref={ref} aria-labelledby="pt-confirm-title"
    onCancel={e=>{e.preventDefault();cancel()}}>
    <h3 id="pt-confirm-title">{next?'Selesaikan '+stage+'?':'Selesaikan produksi?'}</h3>
    <img src={photo.url} alt={'Foto akhir '+stage}/>
    <p>{next ? 'Foto ini akan menjadi foto akhir '+stage+'. Pesanan akan masuk ke antrean '+next+'.'
      : 'Foto ini akan menjadi foto terakhir. Pelanggan akan melihat status produksi selesai.'}</p>
    <button className="w-full" onClick={cancel}>Batal</button>
    <button className="pt-finish" onClick={confirm}><CheckCheck size={17}/>
      {next?'Ya, lanjut ke '+next:'Ya, selesaikan produksi'}</button>
  </dialog>
}

export function Editor({ order, current, back, saved, worker = false, manager = false, designer, onAssigned, deadline, onDeadline }) {
  const [mode,setMode] = useState('')
  const [photo,setPhoto] = useState(null)
  const [note,setNote] = useState('')
  const [busy,setBusy] = useState(false)
  const [confirming,setConfirming] = useState(false)
  const [updates,setUpdates] = useState([])
  const [sent,setSent] = useState(null)
  const [historyError,setHistoryError] = useState(false)
  const [message,setMessage] = useState('')
  const job = current?.mode ? current : { ...current, mode, history:[] }
  const index = job.history.length
  const steps = job.mode ? stages(job.mode) : []
  const stage=steps[index], next=steps[index+1]
  const currentPhotos=updates.filter(x=>x.step===index)
  const uploadLock=useRef(false)
  useEffect(()=>{
    if (!index || (!worker && !current?.token)) return
    let active=true
    async function load(){
      try {
        const {data,error}=await getDataClient().rpc('production_update_history',{oid:order.id})
        if(error || !Array.isArray(data)) throw new Error()
        // A slower initial load must not hide a photo just uploaded.
        if(active) {
          setHistoryError(false)
          setUpdates(prev=>prev.length>data.length?prev:data)
        }
      } catch {if(active) setHistoryError(true)}
    }
    load()
    return ()=>{active=false}
  },[order.id,index,worker,current?.token])
  const url = job.token ? progressUrl(job.token) : ''
  const phone = (order.customerPhone || '').replace(/\D/g,'').replace(/^0/,'62')
  function selectPhoto(value) {
    setPhoto({...value,uploadId:crypto.randomUUID?.()})
    setSent(null)
    setMessage('')
  }
  async function submit(interim) {
    if (!photo || busy || uploadLock.current) return
    uploadLock.current=true
    setConfirming(false)
    setBusy(true)
    setMessage('')
    try {
      const args=photoRecord(order.id,job.mode,index,photo,note)
      if(interim){
        if(!photo.uploadId) {
          setMessage('Perbarui browser untuk menggunakan Update Progres.')
          return
        }
        const {data,error}=await getDataClient().rpc('production_add_update',{...args,upload_id:photo.uploadId})
        if(error || !Array.isArray(data) || !data.some(x=>x.id===photo.uploadId)) throw new Error()
        setUpdates(data)
        setHistoryError(false)
        setSent(photo.url)
      } else {
        const {data,error}=await getDataClient().rpc('production_record_photo',args)
        if(error || !data) throw new Error()
        saved(data)
        setMessage(stage+' tersimpan.')
      }
      setPhoto(null)
      setNote('')
    } catch {
      setMessage(interim?'Foto belum terkonfirmasi. Coba kirim ulang atau muat ulang daftar untuk memeriksa tugas.'
        :'Penyimpanan belum terkonfirmasi. Kembali ke daftar dan muat ulang sebelum mencoba lagi.')
    } finally { uploadLock.current=false;setBusy(false) }
  }
  if (!worker && current && !job.token) return <><button onClick={back}>Kembali</button> Pelanggan berubah. Tautan dinonaktifkan.</>
  return <div className="max-w-5xl mx-auto space-y-4">
    <div className="flex gap-3 items-center"><button disabled={busy} onClick={back}><ArrowLeft size={17}/>Daftar</button>
      <b className="min-w-0 break-words">{order.invoiceNo} · {order.customer}</b></div>
    {!current?.mode && <ModePicker value={mode} disabled={busy} onChange={setMode}/>}
    {job.mode && <Progress job={job}/>}
    {!worker && manager && current?.mode && <ModeCorrection order={order} job={job} updates={updates}
      busy={busy || !!photo} setBusy={setBusy} onSaved={saved}/>}
    <OrderDeadline worker={worker} orderId={order.id} value={worker ? order.deadline : deadline}
      done={!!job.mode && !steps[index]} busy={busy} setBusy={setBusy} onSaved={onDeadline}/>
    {!worker && onAssigned && <OrderDesigner order={order} designer={designer} locked={index>1}
      busy={busy} setBusy={setBusy} onAssigned={onAssigned}/>}
    <div className="grid md:grid-cols-2 gap-4 items-start">
      <div className="space-y-4 min-w-0">
        {stage && <section className="pt-panel pt-upload space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3>{photo?'Pratinjau foto':sent?'Foto berhasil dibagikan':'Foto tahap '+stage}</h3>
            {photo && <span className="text-xs">Belum dikirim</span>}
          </div>
          {sent && <div role="status" className="pt-sent">
            <figure className="pt-preview"><img src={sent} alt="Foto terkirim"/>
              <figcaption><CheckCheck size={15}/> Terlihat di link pelanggan</figcaption></figure>
            <div className="flex items-center gap-2 mt-3"><CircleCheck size={17}/> Tahap {stage} masih berlangsung.</div>
          </div>}
          <ProductionPhoto stage={stage} photo={photo} onChange={selectPhoto} busy={busy} setBusy={setBusy}/>
          {photo ? <>
            <input aria-label="Catatan untuk pelanggan" disabled={busy} placeholder="Catatan untuk pelanggan (opsional)" maxLength={240} value={note} onChange={e=>setNote(e.target.value)}/>
            {index>0 && <button className="pt-primary pt-update" disabled={busy} onClick={()=>submit(true)}>
              <Send size={18}/><span>Update Progres<small>Bagikan foto, tetap di tahap {stage}</small></span>
            </button>}
            <button className={index?'pt-finish':'pt-primary'} disabled={busy} onClick={()=>index?setConfirming(true):submit(false)}>
              <CircleCheck size={17}/>{!index?'Simpan & lanjut ke Desain':next?'Selesai & lanjut ke '+next:'Selesaikan produksi'}
            </button>
            {confirming && <FinishDialog stage={stage} next={next} photo={photo}
              cancel={()=>setConfirming(false)} confirm={()=>submit(false)}/>}
          </> : <p>{index?'Foto proses bisa dikirim berkali-kali. Foto akhir wajib untuk menyelesaikan tahap.':'Simpan foto Order untuk memulai tahap Desain.'}</p>}
          {busy && <p role="status">Memproses…</p>}
          {currentPhotos.length>0 && <div className="pt-log">
            <span>{currentPhotos.length} foto {stage} sudah dibagikan</span>
            <span><Clock3 size={13}/>{photoTime(currentPhotos.at(-1).at)}</span>
          </div>}
        </section>}
        {historyError && <p role="alert">Riwayat foto proses belum dapat dimuat.</p>}
        {message && <div role="status">{message}</div>}
        {current && !worker && <section className="pt-panel space-y-3"><h3>Tautan pelanggan</h3>
          <input readOnly onFocus={e=>e.target.select()} value={url} aria-label="Tautan progres"/>
          <div className="flex flex-wrap gap-2">
            <button onClick={async()=>{try { await navigator.clipboard.writeText(url); setMessage('Tautan disalin.') }
              catch { setMessage('Pilih dan salin tautan secara manual.') }}}><Copy size={16}/>Salin</button>
            <a target="_blank" rel="noreferrer" href={'https://wa.me/'+phone+'?text='+encodeURIComponent('Pantau progres '+order.invoiceNo+' di '+url)}><MessageCircle size={16}/>WhatsApp</a>
          </div></section>}
      </div>
      {worker ? <section className="pt-panel"><h3>Detail pekerjaan</h3>{order.items?.map((item,i)=><p key={i}>{item.qty} {item.unit} · {item.name}</p>)}</section> : job.mode && <Timeline job={job} updates={updates}/>}
    </div>
  </div>
}
