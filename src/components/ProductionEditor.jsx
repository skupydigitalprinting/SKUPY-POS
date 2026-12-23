import { ProductionBrief } from './ProductionBrief'
import React, { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Copy, MessageCircle, Send, CircleCheck, CheckCheck, Clock3 } from 'lucide-react'
import { getDataClient } from '../lib/supabase'
import { progressUrl, progressWhatsAppUrl } from '../utils/invoiceShare'
import { stages, Progress, Timeline } from './ProductionTrack'
import { ModePicker, ModeCorrection } from './ProductionMode'
import { OrderDeadline } from './ProductionDeadline'
import { OrderDesigner } from './DesignTeam'

import ProductionPhoto from './ProductionPhoto'
import { photoRecord, photoTime } from '../utils/productionPhoto'

function FinishDialog({stage,next,photo,internal,confirm,cancel}) {
  const ref=useRef(null)
  useEffect(()=>{
    const dialog=ref.current
    if(!dialog.open) dialog.showModal()
  },[])
  return <dialog className="pt-camera pt-confirm space-y-3" ref={ref} aria-labelledby="pt-confirm-title"
    onCancel={e=>{e.preventDefault();cancel()}}>
    <h3 id="pt-confirm-title">{next?'Selesaikan '+stage+'?':'Selesaikan produksi?'}</h3>
    {photo && <img src={photo.url} alt={'Foto akhir '+stage}/>}
    <p>{internal ? (photo?'Foto hanya tersimpan untuk tim. ':'Tahap ini selesai tanpa foto. ')+(next?'Pesanan masuk ke antrean '+next+'.':'Produksi akan ditandai selesai.')
      : next ? 'Foto ini akan menjadi foto akhir '+stage+'. Pesanan akan masuk ke antrean '+next+'.'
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
  const [activating,setActivating] = useState(false)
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
  const internal=!current || current.shared===false
  const waitingForOrder=worker && index===0
  useEffect(()=>{
    if (!index || current?.available===false) return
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
  },[order.id,index,current?.available,current?.token])
  const url = job.token ? progressUrl(job.token) : ''
  async function readTeamPhoto(picture) {
    const {data,error}=await getDataClient().rpc('production_private_photo',{
      oid:order.id,idx:typeof picture==='number'?picture:null,photo_id:typeof picture==='string'?picture:null,
    })
    if(error) throw error
    return data
  }
  function selectPhoto(value) {
    setPhoto({...value,uploadId:crypto.randomUUID?.()})
    setSent(null)
    setMessage('')
  }
  async function activate() {
    if (busy || uploadLock.current || !manager || worker || !internal || photo) return
    uploadLock.current=true
    setBusy(true)
    setMessage('')
    try {
      const {data,error}=await getDataClient().rpc('production_enable_sharing',{
        oid:order.id,expected_invoice:order.invoiceNo,expected_customer:order.customerId ?? null,expected_step:index,
      })
      if (error || !data?.token || data.shared!==true) throw new Error()
      setSent(null)
      setNote('')
      saved(data)
      setMessage('Progres aktif. Salin tautan atau buka ulang invoice untuk mendapatkan QR terbaru.')
    } catch {
      setMessage('Aktivasi belum terkonfirmasi. Buka ulang pesanan untuk memeriksa statusnya.')
    } finally {
      uploadLock.current=false
      setActivating(false)
      setBusy(false)
    }
  }
  async function submit(interim) {
    if ((!photo && (!internal || interim)) || busy || uploadLock.current) return
    uploadLock.current=true
    setConfirming(false)
    setBusy(true)
    setMessage('')
    try {
      const args=photo ? photoRecord(order.id,job.mode,index,photo,note) :
        {oid:order.id,kind:job.mode,idx:index,jpeg:null,note:'',source:null,taken_at:null}
      const save=()=>internal
        ? getDataClient().rpc('production_save_internal',{...args,upload_id:interim?photo.uploadId:null})
        : interim ? getDataClient().rpc('production_add_update',{...args,upload_id:photo.uploadId})
          : getDataClient().rpc('production_record_photo',args)
      if(interim){
        if(!photo.uploadId) {
          setMessage('Perbarui browser untuk menggunakan Update Progres.')
          return
        }
        const {data,error}=await save()
        if(error || !Array.isArray(data) || !data.some(x=>x.id===photo.uploadId)) throw new Error()
        setUpdates(data)
        setHistoryError(false)
        setSent(photo.url)
      } else {
        const {data,error}=await save()
        if(error || !data) throw new Error()
        setSent(null)
        saved(data)
        setMessage(stage+' tersimpan.')
      }
      setPhoto(null)
      setNote('')
    } catch {
      if (internal) {
        setMessage('Belum terkonfirmasi. Progres pelanggan atau tahap mungkin berubah. Muat ulang daftar sebelum melanjutkan.')
        return
      }
      setMessage(interim?'Foto belum terkonfirmasi. Coba kirim ulang atau muat ulang daftar untuk memeriksa tugas.'
        :'Penyimpanan belum terkonfirmasi. Kembali ke daftar dan muat ulang sebelum mencoba lagi.')
    } finally { uploadLock.current=false;setBusy(false) }
  }
  if (!worker && current && (current.available===false || (!internal && !job.token))) return <><button onClick={back}>Kembali</button> Pelanggan berubah. Tautan dinonaktifkan.</>
  return <div className="max-w-5xl mx-auto space-y-4">
    <div className="flex gap-3 items-center"><button disabled={busy} onClick={back}><ArrowLeft size={17}/>Daftar</button>
      <b className="min-w-0 break-words">{order.invoiceNo} · {order.customer}</b></div>
    {!current?.mode && <ModePicker value={mode} disabled={busy} onChange={setMode}/>}
    {job.mode && <Progress job={job}/>}
    {waitingForOrder && <section className="pt-panel space-y-2" role="status">
      <h3>{internal?'Menunggu admin menyelesaikan Order':'Menunggu foto Order dari admin'}</h3>
      <p>Anda sudah bisa membaca instruksi. Tombol unggah foto Desain muncul otomatis setelah tahap Order selesai.</p>
    </section>}
    <ProductionBrief key={[order.id,designer?.id,index].join("-")} orderId={order.id} worker={worker} busy={busy}/>
    {internal && <section className="pt-panel space-y-2">
      <h3>Progres internal · Foto opsional</h3>
      <p>Foto dan catatan hanya dapat dilihat tim.</p>
      {!worker && manager && (activating ? <>
        <p>Aktifkan untuk {order.invoiceNo}? Pelanggan bisa melihat tahap yang sudah selesai serta foto dan catatan baru. Foto lama tetap internal. Setelah aktif, foto akhir wajib dan tautan tetap aktif.</p>
        <div className="flex flex-wrap gap-2">
          <button disabled={busy} onClick={()=>setActivating(false)}>Batal</button>
          <button className="pt-primary flex-1" disabled={busy || !!photo} onClick={activate}>Ya, aktifkan</button>
        </div>
      </> : <button className="pt-primary" disabled={busy || !!photo} onClick={()=>setActivating(true)}>Aktifkan progres pelanggan</button>)}
    </section>}
    {message && <div role="status">{message}</div>}
    {!worker && manager && current?.mode && <ModeCorrection order={order} job={job} updates={updates}
      busy={busy || !!photo} setBusy={setBusy} onSaved={saved}/>}
    <OrderDeadline worker={worker} orderId={order.id} value={worker ? order.deadline : deadline}
      done={!!job.mode && !steps[index]} busy={busy} setBusy={setBusy} onSaved={onDeadline}/>
    {!worker && onAssigned && <OrderDesigner order={order} designer={designer} locked={index>1}
      busy={busy} setBusy={setBusy} onAssigned={onAssigned}/>}
    <div className="grid md:grid-cols-2 gap-4 items-start">
      <div className="space-y-4 min-w-0">
        {stage && !waitingForOrder && <section className="pt-panel pt-upload space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3>{photo?'Pratinjau foto':sent?'Foto tersimpan':'Foto tahap '+stage}</h3>
            {photo && <span className="text-xs">Belum dikirim</span>}
          </div>
          {sent && <div role="status" className="pt-sent">
            <figure className="pt-preview"><img src={sent} alt="Foto terkirim"/>
              <figcaption><CheckCheck size={15}/> {internal?'Hanya untuk tim':'Terlihat di tautan pelanggan'}</figcaption></figure>
            <div className="flex items-center gap-2 mt-3"><CircleCheck size={17}/> Tahap {stage} masih berlangsung.</div>
          </div>}
          <ProductionPhoto stage={stage} photo={photo} onChange={selectPhoto} busy={busy} setBusy={setBusy}/>
          {photo ? <>
            {!internal && <p className="text-xs">Pelanggan bisa melihat foto dan keterangannya.</p>}
            {!worker && <p className="text-xs">Untuk arahan ke semua divisi, gunakan Instruksi produksi di atas.</p>}
            <input aria-label={internal?'Catatan internal':'Catatan untuk pelanggan'} disabled={busy} placeholder={internal?'Keterangan foto internal (opsional)':'Catatan untuk pelanggan (opsional)'} maxLength={240} value={note} onChange={e=>setNote(e.target.value)}/>
            {index>0 && <button className="pt-primary pt-update" disabled={busy} onClick={()=>submit(true)}>
              <Send size={18}/><span>Update Progres<small>{internal?'Simpan foto internal':'Bagikan foto'}, tetap di tahap {stage}</small></span>
            </button>}
            <button className={index?'pt-finish':'pt-primary'} disabled={busy} onClick={()=>index?setConfirming(true):submit(false)}>
              <CircleCheck size={17}/>{!index?'Simpan & lanjut ke Desain':next?'Selesai & lanjut ke '+next:'Selesaikan produksi'}
            </button>
          </> : internal ? <button className="pt-finish" disabled={busy} onClick={()=>setConfirming(true)}>
            <CircleCheck size={17}/>{next?'Lanjut tanpa foto ke '+next:'Selesaikan tanpa foto'}
          </button> : <p>{index?'Foto proses bisa dikirim berkali-kali. Foto akhir wajib untuk menyelesaikan tahap.':'Simpan foto Order untuk memulai tahap Desain.'}</p>}
          {confirming && <FinishDialog stage={stage} next={next} photo={photo} internal={internal}
            cancel={()=>setConfirming(false)} confirm={()=>submit(false)}/>}
          {busy && <p role="status">Memproses…</p>}
          {currentPhotos.length>0 && <div className="pt-log">
            <span>{currentPhotos.length} foto {stage} tersimpan</span>
            <span><Clock3 size={13}/>{photoTime(currentPhotos.at(-1).at)}</span>
          </div>}
        </section>}
        {historyError && <p role="alert">Riwayat foto proses belum dapat dimuat.</p>}
        {url && !worker && <section className="pt-panel space-y-3"><h3>Tautan pelanggan</h3>
          <input readOnly onFocus={e=>e.target.select()} value={url} aria-label="Tautan progres"/>
          <div className="flex flex-wrap gap-2">
            <button onClick={async()=>{try { await navigator.clipboard.writeText(url); setMessage('Tautan disalin.') }
              catch { setMessage('Pilih dan salin tautan secara manual.') }}}><Copy size={16}/>Salin</button>
            <a target="_blank" rel="noreferrer" href={progressWhatsAppUrl(order, url)}><MessageCircle size={16}/>WhatsApp</a>
          </div></section>}
      </div>
      {worker ? <section className="pt-panel"><h3>Detail pekerjaan</h3>{order.items?.map((item,i)=><p key={i}>{item.qty} {item.unit} · {item.name}</p>)}</section> : job.mode && <Timeline readTeamPhoto={readTeamPhoto} job={job} updates={updates}/>}
    </div>
  </div>
}
