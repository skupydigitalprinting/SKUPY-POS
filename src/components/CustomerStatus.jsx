import React, {useEffect, useState} from 'react'
import {Check, CircleCheck, ZoomIn, X, MessageCircle, Camera, Printer, ArrowUpRight,
  ScanLine, PenTool, Shirt, Scissors, PackageCheck, ClipboardCheck, Sparkles, Clock3, Wallet, ImageOff} from 'lucide-react'
import {formatRupiah} from '../utils/helpers'
import ProductionGallery from './ProductionGallery'
import './customer.css'

const captions = {Order:'Pesanan diterima',Desain:'Desain sedang dibuat',Cetak:'Sedang dicetak',
  Press:'Proses press',Cutting:'Kain sedang dipotong',Jahit:'Jersey sedang dijahit',
  Finishing:'Pengecekan akhir',Selesai:'Menyiapkan pesanan'}
const icons = {Order:ClipboardCheck,Desain:PenTool,Cetak:Printer,Press:ScanLine,Cutting:Scissors,
  Jahit:Shirt,Finishing:Sparkles,Selesai:PackageCheck}
const stamp = new Intl.DateTimeFormat('id-ID',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Jakarta'})
const when = at => stamp.format(new Date(at)).replace(',',' ·')

function Jersey() {
  return <svg aria-hidden="true" className="ct-kit" viewBox="0 0 200 192" fill="none">
    <defs>
      <linearGradient id="cloth" x2=".8" y2="1">
        <stop stopColor="#cec5ff"/><stop offset=".28" stopColor="#956cff"/><stop offset=".6" stopColor="#6430de"/><stop offset="1" stopColor="#371589"/>
      </linearGradient>
      <linearGradient id="fold">
        <stop stopColor="#150354" stopOpacity=".7"/><stop offset=".16" stopColor="#fff" stopOpacity=".1"/>
        <stop offset=".55" stopColor="#fff" stopOpacity="0"/><stop offset=".83" stopColor="#1a0757" stopOpacity=".38"/><stop offset="1" stopColor="#e1cbff" stopOpacity=".15"/>
      </linearGradient>
      <pattern id="knit" patternUnits="userSpaceOnUse" width="4" height="4"><circle cx="1" cy="1" r=".62" fill="#fff" opacity=".3"/></pattern>
      <path id="kit" d="M73 19Q99 26 126 19L162 31Q172 34 178 47L196 77L163 97L149 77L153 168Q100 182 47 168L51 77L37 97L4 77L24 42Q28 34 38 31Z"/>
      <clipPath id="shape"><use href="#kit"/></clipPath>
    </defs>
    <g transform="rotate(12 100 100)">
      <use href="#kit" fill="url(#cloth)" stroke="#ded0ff" strokeWidth="1.3"/>
      <g clipPath="url(#shape)">
        <path fill="#270c70" d="M0 75L67 10L9 24ZM133 10L198 79L192 24Z"/>
        <path stroke="#e6deff" strokeWidth="3" d="M11 65L57 19M143 19L189 65"/>
        <path stroke="#76f9df" strokeWidth="5" d="M-1 68L46 96M154 96L201 68"/>
        <path fill="#301091" d="M42 75L90 122L171 68L71 166L111 142L71 193H31ZM163 103L85 179H176Z"/>
        <path fill="#9955ff" d="M41 108L70 125L50 102L80 125L134 98L63 154L36 147ZM108 172L159 121V140Z"/>
        <path fill="#77fbe1" d="M36 110L66 137L40 122ZM122 171L154 139L158 159Z"/>
        <path fill="#46119b" d="M25 23L51 49L57 80L49 93L42 78L23 102L52 174L44 100L50 78L35 30ZM161 28L145 49L148 86L155 76Z" opacity=".6"/>
        <path stroke="#ddd4ff" strokeWidth="2" d="M39 163Q100 179 161 163" opacity=".75"/>
        <use href="#kit" fill="url(#knit)"/>
        <path fill="url(#fold)" d="M34 32Q52 54 51 77L47 176H153L149 77Q148 48 166 32L100 8Z"/>
      </g>
      <path d="M73 19Q99 26 126 19Q116 47 100 51Q80 42 73 19" fill="#2c1167" stroke="#ebe4ff" strokeWidth="4"/>
      <path d="M77 23Q100 58 122 23Q100 29 77 23" fill="#160942"/>
      <path d="M76 26Q85 43 100 47Q114 43 124 26" stroke="#70f6db" strokeWidth="3"/>
      <path d="M117 55L128 52L137 55V64L128 72L117 64Z" fill="#32117d" stroke="#a8fff0" strokeWidth="1.8"/>
      <path d="M123 60L127 64L132 58M63 65L74 55L73 62L79 57" stroke="white" strokeWidth="2.6"/>
      <text x="100" y="97" fill="white" fontWeight="1000" fontFamily="Arial,sans-serif" fontSize="23" textAnchor="middle" letterSpacing="-1" fontStyle="italic">SKUPY</text>
    </g>
  </svg>
}

function StagePhoto({job,index,read,name,latest}) {
  const [state,set]=useState({open:false})
  const [attempt,tryAgain]=useState(0)
  // A later progress update must not reopen a photo the customer closed.
  const requested=latest || attempt>0
  useEffect(()=>{
    if(!requested) return
    const request=new AbortController()
    read(job.token,index,request.signal).then(data=>{
      if(!data) throw new Error()
      if(!request.signal.aborted) set({src:'data:image/jpeg;base64,'+data,open:attempt>0})
    }).catch(()=>{if(!request.signal.aborted) set({error:true})})
    return ()=>request.abort()
  },[index,job.token,read,attempt,requested])
  const busy=!state.src && !state.error && requested
  function close(){set({...state,open:false})}
  return <>
    <button className={'ct-photo'+(state.src?' has-image':'')} disabled={busy}
      onClick={()=>{if(state.src) set({...state,open:true});else{set({});tryAgain(n=>n+1)}}}
      aria-label={'Lihat foto '+name}>
      {state.src ? <><img alt="" src={state.src}/><ZoomIn size={14}/></> :
        <>{state.error?<ImageOff size={15}/>:<Camera size={15}/>}{busy?'Memuat':state.error?'Ulangi':'Foto'}</>}
    </button>
    {state.open && <dialog className="ct-dialog" aria-label={'Foto '+name} onClose={close}
      onClick={e=>{if(e.target===e.currentTarget)close()}} ref={el=>{
        if(!el || el.open) return
        if(typeof el.showModal==='function') el.showModal()
        else el.setAttribute('open','')
      }}>
      <div><b>{name}</b><button aria-label="Tutup foto" onClick={close}><X size={19}/></button></div>
      <img src={state.src} alt={'Dokumentasi tahap '+name}/>
      <p>{when(job.history[index].at)} WIB</p>
    </dialog>}
  </>
}

function Receipt({job}) {
  const balance=Math.max(0,job.total-job.paid)
  const phone=job.phone?.replace(/\D/g,'').replace(/^0/,'62')
  const message='Halo, saya ingin melunasi '+job.invoice+' sebesar '+formatRupiah(balance)+'. Mohon informasi pembayaran.'
  return <section className="ct-panel ct-pay">
    <div className="ct-panelTitle"><h2><Wallet size={18}/>Pembayaran</h2>
      <span className={balance?'ct-debt':'ct-paid'}>{balance?'Belum lunas':<><CircleCheck size={14}/>Lunas</>}</span></div>
    <dl>{[['Total pesanan',job.total],['Sudah dibayar',job.paid],['Sisa tagihan',balance]].map(([name,v])=>
      <div key={name}><dt>{name}</dt><dd>{formatRupiah(v)}</dd></div>)}</dl>
    {!!balance && (phone?<a className="ct-paylink" href={'https://wa.me/'+phone+'?text='+encodeURIComponent(message)}>
      <MessageCircle size={18}/>Pelunasan via WhatsApp <ArrowUpRight size={16}/></a>:<p>Hubungi admin untuk pelunasan.</p>)}
  </section>
}

export default function CustomerStatus({job,error,read,steps,mode,demo=false}){
  const [view,setView]=useState(null)
  const count=job?.history?.length || 0
  const waiting=job && !job.mode
  const percent=steps.length?Math.round(count*100/steps.length):0
  const current=steps[count]
  const updates=job?.updates || []
  const latest=updates.at(-1)?.step
  const galleryStep=view && view.token===job?.token && updates.some(x=>x.step===view.step)?view.step:latest
  const hasGallery=!!steps[galleryStep]
  function openGallery(step){
    setView(step===latest?null:{token:job.token,step})
    requestAnimationFrame(()=>document.querySelector('.ct-album')?.scrollIntoView({block:'start'}))
  }
  return <main className="ct-page" lang="id">
    <div className="ct-wrap">
      <header className="ct-top"><div><img src="/skupy-logo.png" width="38" height="38" alt=""/>
        <strong>{job?.shop || 'SKUPY'}</strong></div>
        {demo ? <span className="ct-demo-label">Demo {current || 'Selesai'}</span> :
          job && <span><small>No. invoice</small>{job.invoice}</span>}
      </header>
      {error && <p role="alert" className="ct-notice">{error}</p>}
      {!job && !error && <section className="ct-panel ct-notice" role="status">
        {job===null?'Tautan tidak tersedia. Hubungi admin untuk meminta tautan terbaru.':'Memuat progres pesanan…'}</section>}
      {job && <div className={'ct-grid'+(hasGallery?' ct-with-gallery':'')}>
        <section className="ct-hero" aria-live="polite">
          {waiting?<ClipboardCheck className="ct-printer" strokeWidth={1.35}/>:
            job.mode==='jersey'?<Jersey/>:<Printer className="ct-printer" strokeWidth={1.35}/>}
          <div className="ct-summary"><p>{waiting?'Status pesanan':mode}</p>
            <h1>{waiting?captions.Order:current?captions[current]:'Produksi selesai'}</h1></div>
          <div className="ct-stats"><span>{waiting?'Menunggu proses produksi':`${count} dari ${steps.length} tahap selesai`}</span><strong>{percent}%</strong></div>
          <div className="ct-bar" role="progressbar" aria-label="Progres produksi" aria-valuenow={percent}>
            <i style={{width:percent+'%'}}/></div>
        </section>
        {hasGallery && <div className="ct-album">
          {galleryStep!==latest && <button className="ct-latest" onClick={()=>openGallery(latest)}>
            Kembali ke foto {steps[latest]}</button>}
          <ProductionGallery key={job.token+galleryStep} step={galleryStep} job={job} stage={steps[galleryStep]} read={read}/>
        </div>}
        {waiting ? <section className="ct-panel ct-wait">
          <div className="ct-panelTitle"><h2><Camera size={18}/>Dokumentasi produksi</h2></div>
          <p>Foto dan tahapan pengerjaan akan muncul di sini setelah tim kami mengunggah foto pertama.</p>
          <p>Simpan tautan ini untuk memantau pesanan Anda.</p>
        </section> : <section className="ct-panel ct-history">
          <div className="ct-panelTitle"><h2>Tahapan produksi</h2>
            <span className="ct-time"><Clock3 size={13}/> WIB</span></div>
          <ol>{steps.map((name,i)=>{
            const entry=job.history[i]
            const active=i===count
            const total=updates.filter(x=>x.step===i).length
            const Icon=icons[name]
            return <li key={name} aria-current={active?'step':undefined} className={entry?'ct-done':active?'ct-now':'ct-next'}>
              <span className="ct-dot">{entry?<Check size={17} strokeWidth={3}/>:<Icon size={16}/>}</span>
              <div className="ct-stage"><strong>{active && name==='Selesai'?'Cek akhir':name}</strong>
                {entry && <><time dateTime={entry.at}>{when(entry.at)}</time>{entry.note && <p>{entry.note}</p>}</>}
              </div>
              {total>0 ? <button className="ct-photo" aria-label={'Lihat galeri '+name} onClick={()=>openGallery(i)}>
                <Camera size={15}/>{total+(entry && entry.photo!==false?1:0)} foto</button> :
                entry && entry.photo!==false && !demo && <StagePhoto job={job} index={i} name={name} read={read} latest={!hasGallery && i===count-1}/>}
              {active && <span className="ct-badge"><i/>Sedang diproses</span>}
            </li>
          })}</ol>
        </section>}
        {!demo && <Receipt job={job}/>}
      </div>}
      {job && !error && <footer>{demo?'Data contoh · Geser foto atau ketuk untuk memperbesar.':'Progres diperbarui otomatis'}</footer>}
    </div>
  </main>
}
