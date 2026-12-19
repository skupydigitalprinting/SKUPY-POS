import React, {useEffect, useRef, useState} from 'react'
import {Images, Expand, ChevronLeft, ChevronRight, X, RefreshCw, Check, Clock3} from 'lucide-react'
import {stagePhotos} from '../utils/productionPhoto'

const clock=new Intl.DateTimeFormat('id-ID',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Jakarta'})
const day=new Intl.DateTimeFormat('id-ID',{day:'numeric',month:'short',timeZone:'Asia/Jakarta'})

// Keep a small sliding window of images. A status poll returns metadata only,
// so opening a long-running job doesn't download every photo in its history.
function usePictures(ticket,read,pictures) {
  const [images,setImages]=useState({})
  const [attempt,retry]=useState(0)
  const keys=JSON.stringify(pictures)
  const cache=useRef({})
  useEffect(()=>{
    const controller=new AbortController()
    const visible=JSON.parse(keys)
    const next={}
    for(const key of visible) if(cache.current[key]) next[key]=cache.current[key]
    cache.current=next
    setImages(next)
    function store(key,value) {
      if(controller.signal.aborted) return
      cache.current={...cache.current,[key]:value}
      setImages(cache.current)
    }
    for(const key of visible) {
      if(next[key]) continue
      read(ticket,key,controller.signal)
        .then(data=>store(key,data?'data:image/jpeg;base64,'+data:null))
        .catch(()=>store(key,null))
    }
    return ()=>controller.abort()
  },[ticket,read,keys,attempt])
  return [images,()=>retry(n=>n+1)]
}

export default function ProductionGallery({job,step,stage,read}) {
  const start=useRef(null)
  const [selected,setSelected]=useState(null)
  const [zoom,setZoom]=useState(false)
  const photos=stagePhotos(job,step)
  const last=photos.length-1
  const pin=photos.findIndex(x=>x.picture===selected)
  const index=pin<0?last:pin
  const current=photos[index]
  const offset=Math.max(0,Math.min(index-2,photos.length-5))
  const strip=photos.slice(offset,offset+5)
  const [images,retry]=usePictures(job.token,read,strip.map(item=>item.picture))
  const src=images[current.picture]
  const completed=!!job.history[step]
  function choose(i) {
    if(i>=0 && i<=last) setSelected(i===last && !zoom?null:photos[i].picture)
  }
  const swipe={
    onTouchStart:e=>{start.current=e.touches[0]},
    onTouchEnd:e=>{
      if(!start.current) return
      const x=start.current.clientX-e.changedTouches[0].clientX
      const y=start.current.clientY-e.changedTouches[0].clientY
      start.current=null
      if(Math.abs(x)>42 && Math.abs(x)>Math.abs(y)) {
        choose(index+Math.sign(x))
      }
    },
    onKeyDown:e=>{
      if(e.key==='ArrowLeft') choose(index-1)
      if(e.key==='ArrowRight') choose(index+1)
    },
  }
  const time=clock.format(new Date(current.at))
  const date=day.format(new Date(current.at))
  const caption=current.note || (current.picture===step?'Foto akhir '+stage:'Proses '+stage)
  const title='Foto tahap '+stage
  const status=src===null?<button onClick={retry} className="ct-retry"><RefreshCw size={15}/>Muat ulang foto</button>
    :<span role="status">Memuat foto…</span>
  function arrow(delta) {
    const Icon=delta<0?ChevronLeft:ChevronRight
    return <button className="ct-arrow" disabled={delta<0?index===0:index===last}
      aria-label={delta<0?'Foto sebelumnya':'Foto selanjutnya'} onClick={()=>choose(index+delta)}><Icon size={18}/></button>
  }
  return <section className="ct-panel ct-gallery" aria-label={title}>
    <div className="ct-panelTitle">
      <h2><Images size={18}/>{title}</h2>
      {completed?<span className="ct-paid"><Check size={14}/>Selesai</span>:
        <span className="ct-badge"><i/>Sedang diproses</span>}
    </div>
    <div className="ct-gallery-frame" {...swipe}>
      {src?<button className="ct-gallery-cover" aria-label={'Perbesar foto '+stage+' '+time}
        onClick={()=>{setSelected(current.picture);setZoom(true)}}>
        <img src={src} key={current.picture} alt={caption}/>
        <span><Clock3 size={13}/>{date} · {time} WIB</span>
        <span><Expand size={14}/>{index+1} / {photos.length}</span>
      </button>:status}
    </div>
    <p className="ct-caption" aria-live="polite">{caption}</p>
    <div className="ct-strip">
      {photos.length>5 && arrow(-1)}
      {strip.map(({picture,at},i)=><button className="ct-thumb" key={picture}
        aria-label={'Foto '+(offset+i+1)+' · '+clock.format(new Date(at))+' WIB'}
        aria-pressed={index===offset+i} onClick={()=>{if(images[picture]===null)retry();choose(offset+i)}}>
        <span>{images[picture] && <img src={images[picture]} alt=""/>}
          {index===offset+i && <Check size={14}/>}</span>
        <time dateTime={at}>{clock.format(new Date(at))}</time>
      </button>)}
      {photos.length>5 && arrow(1)}
    </div>
    {index!==last && <button className="ct-latest" onClick={()=>choose(last)}>Lihat foto terbaru</button>}
    {zoom && <dialog className="ct-dialog ct-zoom" aria-label={title} {...swipe}
      onClose={()=>{setZoom(false);if(index===last)setSelected(null)}}
      onClick={e=>{if(e.target===e.currentTarget)e.currentTarget.close()}}
      ref={el=>{if(el && !el.open)el.showModal()}}>
      <div><b>{title}</b><button aria-label="Tutup foto" onClick={e=>e.currentTarget.closest('dialog').close()}><X size={19}/></button></div>
      {src?<img src={src} alt={caption}/>:status}
      <p className="ct-caption">{caption}</p>
      <div>{arrow(-1)}<span>{date} · {time} WIB · {index+1}/{photos.length}</span>{arrow(1)}</div>
    </dialog>}
  </section>
}
