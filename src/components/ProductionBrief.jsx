import React, { useEffect, useRef, useState } from 'react'
import { Bell, CheckCheck, ChevronDown, ImagePlus, Images, LockKeyhole, Pencil, RefreshCw, X } from 'lucide-react'
import { getDataClient } from '../lib/supabase'
import { emptyBrief, hasBrief, normalizeBrief } from '../lib/productionBrief'
import { readPhoto } from '../utils/productionPhoto'
import './productionBrief.css'

const jpeg = data => 'data:image/jpeg;base64,' + data

export function useBriefDraft(initial) {
  const [value,set] = useState(initial || emptyBrief)
  const [processing,setProcessing] = useState(false)
  const [error,warn] = useState('')
  const epoch = useRef(0)
  function reset() {
    epoch.current++
    set(emptyBrief())
    setProcessing(false)
    warn('')
  }
  async function add(files) {
    if (!files.length || processing) return
    if (files.length + value.photos.length > 3) return warn('Pilih maksimal 3 foto per pesanan.')
    const started = ++epoch.current
    setProcessing(true)
    warn('')
    try {
      const photos = []
      for (const file of files) {
        const url = await readPhoto(file)
        if (epoch.current !== started) return
        photos.push(url.split(',')[1])
      }
      set(old => ({...old,photos:[...old.photos,...photos]}))
    } catch {
      if (started === epoch.current) warn('Foto gagal dibaca. Pilih ulang dalam format JPG atau PNG.')
    } finally { if (started === epoch.current) setProcessing(false) }
  }
  return {value,set,reset,processing,error,add,warn}
}

function BriefFields({draft,disabled}) {
  const file=useRef(null)
  const {value,set,processing,error,add,warn}=draft
  return <fieldset className="brief-fields" disabled={disabled || processing}>
    <label>Nomor / nama PO
      <input value={value.po} placeholder="Misalnya PO Garuda FC" maxLength={120}
        onChange={e=>set({...value,po:e.target.value})}/>
    </label>
    <label>Catatan internal
      <textarea value={value.note} rows={4} maxLength={2000} placeholder="Warna, posisi logo, ukuran, revisi…"
        onChange={e=>set({...value,note:e.target.value})}/>
    </label>
    {value.photos.length>0 && <div className="brief-photos">
      {value.photos.map((photo,i)=><figure key={i}>
        <img src={jpeg(photo)} alt={'Referensi '+(i+1)}/>
        <button type="button" aria-label={'Hapus foto '+(i+1)} onClick={()=>{
          set({...value,photos:value.photos.filter((_,n)=>n!==i)})
          warn('')
        }}><X size={16}/></button>
      </figure>)}
    </div>}
    <input ref={file} type="file" hidden multiple accept="image/*" onChange={e=>{
      const files=Array.from(e.target.files)
      e.target.value=''
      add(files)
    }}/>
    <button type="button" className="brief-attach" onClick={()=>file.current.click()} disabled={value.photos.length>=3}>
      <ImagePlus size={17}/>{processing?'Menyiapkan foto…':'Foto referensi · '+value.photos.length+'/3'}
    </button>
    {error && <span role="alert" className="text-rose-300">{error}</span>}
  </fieldset>
}

function PrivateLabel() {
  return <div className="brief-private"><LockKeyhole size={14}/>Hanya untuk tim · Tidak tampil di invoice atau link pelanggan</div>
}

export function CheckoutBrief({draft,disabled}) {
  return <details className="brief-box">
    <summary><LockKeyhole size={16}/>Instruksi produksi
      <span className="ml-auto text-xs">{hasBrief(draft.value)?'Terisi':'Opsional'}</span><ChevronDown size={17}/>
    </summary>
    <PrivateLabel/>
    <BriefFields draft={draft} disabled={disabled}/>
  </details>
}

const readTime = new Intl.DateTimeFormat('id-ID',{
  day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Jakarta',
})

function ReadStatus({status,worker}) {
  if (!status) return null
  const {state,name,at}=status
  if (state==='read') return <div className="brief-status confirmed">
    <CheckCheck size={16}/>Sudah dibaca{!worker && name ? ' oleh '+name : ''} · {readTime.format(new Date(at))} WIB
  </div>
  if (state==='unread') return <div className="brief-status pending">
    <Bell size={15}/>{worker?'Ada instruksi admin':'Belum dibaca · '+(name || 'PIC Desain')}
  </div>
  if (worker) return null
  const labels={waiting:'Menunggu tahap Desain',unassigned:'Belum ada PIC Desain',closed:'Desain selesai · Belum ada konfirmasi untuk versi ini'}
  return <div className="brief-status">{labels[state]}</div>
}

export function BriefPreview({brief,worker=false}) {
  if (!hasBrief(brief)) return null
  return <div className="brief-preview">
    <div className="flex items-center gap-2"><LockKeyhole size={14}/>
      <strong className="truncate">{brief.po || 'Instruksi internal'}</strong>
      {brief.photoCount>0 && <span className="ml-auto inline-flex items-center gap-1"><Images size={15}/>{brief.photoCount}</span>}
    </div>
    {brief.note && <div className="mt-1 line-clamp-2 text-sm">{brief.note}</div>}
    <ReadStatus status={brief.designRead} worker={worker}/>
  </div>
}

function Dialog({title,children,close,locked}) {
  const ref=useRef(null)
  useEffect(()=>{
    const node=ref.current
    node.showModal()
    return ()=>node.close()
  },[])
  return <dialog ref={ref} className="brief-dialog" aria-label={title} onCancel={e=>{e.preventDefault();if(!locked) close()}}>
    <div className="flex items-center justify-between gap-2"><strong>{title}</strong>
      <button type="button" aria-label="Tutup" disabled={locked} onClick={close}><X size={18}/></button>
    </div>
    {children}
  </dialog>
}

function EditBrief({orderId,record,close,saved}) {
  const draft=useBriefDraft(record.brief)
  const [saving,setSaving]=useState(false)
  const [error,warn]=useState('')
  async function save() {
    if (saving || draft.processing) return
    setSaving(true)
    warn('')
    try {
      const body=normalizeBrief(draft.value)
      const {data,error}=await getDataClient().rpc('production_save_brief',{
        oid:orderId,expected_revision:record.revision,body,
      })
      if (error?.code==='40001') return warn('Instruksi sudah berubah. Tutup dan muat ulang sebelum menyunting lagi.')
      if (error || (data!==record.revision+1 && data!==record.revision)) throw new Error()
      saved({brief:body,revision:data})
    } catch { warn('Penyimpanan belum terkonfirmasi. Muat ulang dan periksa instruksi.') }
    finally { setSaving(false) }
  }
  return <Dialog title="Instruksi produksi" close={close} locked={saving}>
    <PrivateLabel/>
    <BriefFields draft={draft} disabled={saving}/>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="pt-primary mt-4" disabled={saving || draft.processing} onClick={save}>
      {saving?'Menyimpan…':'Simpan instruksi'}
    </button>
  </Dialog>
}

export function ProductionBrief({orderId,worker,busy}) {
  const [record,setRecord]=useState(null)
  const [edit,setEdit]=useState(false)
  const [preview,show]=useState(null)
  const [refresh,reload]=useState(0)
  const [failed,setFailed]=useState(false)
  const [sending,setSending]=useState(false)
  const [message,warn]=useState('')
  async function confirmRead() {
    if (sending || busy) return
    setSending(true)
    warn('')
    try {
      const {data,error}=await getDataClient().rpc('production_ack_brief',{
        oid:orderId,expected_revision:record.revision,expected_assignment:record.designRead.assignedAt,
      })
      if (error?.code==='40001') {
        setRecord(null)
        return warn('Instruksi atau PIC berubah. Baca ulang sebelum mengonfirmasi.')
      }
      if (error || data?.state!=='read') throw new Error()
      setRecord(old=>({...old,designRead:data}))
    } catch {
      warn('Konfirmasi belum berhasil. Periksa koneksi dan penugasan Anda.')
    } finally { setSending(false) }
  }
  useEffect(()=>{
    if (edit || sending) return
    let active=true,timer,known=null
    async function read() {
      try {
        const {data,error}=await getDataClient().rpc('production_read_brief',{oid:orderId,known_revision:known})
        if (!active) return
        if (error || !data || (!data.unchanged && !data.brief)) throw new Error()
        if (data.unchanged) {
          setRecord(old=>({...old,designRead:data.designRead}))
        } else {
          setRecord(data)
          show(null)
          known=data.revision
        }
        if (data.designRead?.state==='read') warn('')
        setFailed(false)
      } catch {
        if (active) { setFailed(true); setRecord(null); show(null); known=null }
      } finally {
        if (active) timer=setTimeout(read,20000)
      }
    }
    read()
    return ()=>{active=false; clearTimeout(timer)}
  },[orderId,edit,sending,refresh])
  const value=record?.brief
  const status=record?.designRead
  return <section className="brief-box" aria-label="Instruksi produksi internal">
    <div className="flex gap-2 items-center">
      <LockKeyhole size={17}/><strong>Instruksi produksi</strong>
      <button type="button" className="ml-auto" disabled={busy || sending} aria-label="Muat ulang instruksi"
        onClick={()=>reload(v=>v+1)}><RefreshCw size={16}/></button>
      {!worker && record && <button type="button" disabled={busy} onClick={()=>setEdit(true)}>
        <Pencil size={15}/>{hasBrief(value)?'Edit':'Tambah'}</button>}
    </div>
    <PrivateLabel/>
    {failed ? <p role="alert">Instruksi tidak tersedia. Muat ulang atau periksa antrean.</p> :
      !record ? <p role="status">Memuat instruksi…</p> :
      !hasBrief(value) ? <p>Belum ada instruksi dari admin.</p> : <>
        <div role="status"><ReadStatus status={status} worker={worker}/></div>
        {value.po && <div className="brief-po">PO · {value.po}</div>}
        {value.note && <div className="brief-note">{value.note}</div>}
        {value.photos.length>0 && <>
          <div className="mt-3 text-xs">Foto referensi · Ketuk untuk memperbesar</div>
          <div className="brief-photos">
            {value.photos.map((photo,i)=><button type="button" key={i} onClick={()=>show(i)}>
              <img src={jpeg(photo)} alt={'Foto referensi '+(i+1)}/>
            </button>)}
          </div>
        </>}
        {worker && status?.state==='unread' && <>
          {message && <p role="alert">{message}</p>}
          <button type="button" className="pt-primary mt-3 w-full" disabled={busy || sending} onClick={confirmRead}>
            <CheckCheck size={18}/>{sending?'Menyimpan…':'Sudah saya baca'}
          </button>
        </>}
      </>}
    {preview!==null && value?.photos[preview] && <Dialog title={'Foto referensi '+(preview+1)} close={()=>show(null)}>
      <img className="brief-full" src={jpeg(value.photos[preview])} alt="Referensi produksi internal"/>
    </Dialog>}
    {edit && record && !worker && <EditBrief orderId={orderId} record={record} close={()=>setEdit(false)}
      saved={updated=>{setRecord(updated);setEdit(false)}}/>}
  </section>
}
