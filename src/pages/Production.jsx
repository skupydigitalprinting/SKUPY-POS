import { BriefPreview } from '../components/ProductionBrief'
import React, { useEffect, useRef, useState } from 'react'
import { CheckCheck, Search, X } from 'lucide-react'
import { getDataClient } from '../lib/supabase'
import { modes, stages, productionStatus as status } from '../utils/productionStages'

import { DeadlineBadge, useClock } from '../components/ProductionDeadline'
import { deadlineStatus, deadlineTime } from '../lib/productionDeadline'
import { Team } from './Workshop'

import { Editor } from '../components/ProductionEditor'
import { DesignReport } from '../components/DesignTeam'

export default function Production({transactions,verified,owner,manager,bookId,initialOrderId}) {
  const now=useClock()
  const [briefs,setBriefs] = useState({})
  const previousBriefs=useRef({})
  const [confirmed,setConfirmed]=useState([])
  useEffect(()=>{
    const previous=previousBriefs.current
    previousBriefs.current=briefs
    const changed=Object.keys(briefs).filter(id=>{
      const before=previous[id]?.designRead
      const after=briefs[id].designRead
      return before && after?.state==='read' && after.at!==before.at
    })
    setConfirmed(changed)
  },[briefs])
  const [deadlines,setDeadlines] = useState({})
  const [urgency,setUrgency] = useState('')
  const [jobs,setJobs] = useState({})
  const [designers,setDesigners] = useState({})
  const [selected,select] = useState(null)
  const fromCheckout=useRef(initialOrderId)
  const [query,search] = useState('')
  const [stage,filter] = useState('')
  const [state,setState] = useState('loading')
  const [refresh,reload] = useState(0)
  const orders = transactions.filter(t=>!t.deletedAt && ![t.orderStatus,t.status,t.invoiceState].some(s=>['dibatalkan','cancelled','canceled','voided'].includes(s)))
  const ids = orders.map(t=>t.id).join(',')
  useEffect(()=>{
    if (!verified || selected) return
    let active=true
    let timer
    async function load(background=false) {
      if (!background) setState('loading')
      try {
        const all = ids ? ids.split(',') : []
        const target = all.includes(fromCheckout.current) ? fromCheckout.current : null
        const list = target ? [target] : all
        const result = {}
        const assignments = {}
        const targets = {}
        const instructions = {}
        for(let i=0;i<list.length;i+=300) {
          const {data,error} = await getDataClient().rpc('production_overview',{ids:list.slice(i,i+300)})
          if (error || !data?.jobs || !data?.designers) throw new Error('Progres tidak tersedia')
          if (!active) return
          Object.assign(result,data.jobs)
          Object.assign(assignments,data.designers)
          Object.assign(targets,data.deadlines)
          Object.assign(instructions,data.briefs)
        }
        if(active){
          if (target && !result[target]) throw new Error('Pesanan belum tersedia')
          fromCheckout.current=null
          setBriefs(instructions); setJobs(result); setDesigners(assignments); setDeadlines(targets); setState('ready')
          if (target) select(target)
        }
      } catch { if(active) setState('error') }
      if (active) timer=setTimeout(()=>load(true),60000)
    }
    load()
    return ()=>{ active=false; clearTimeout(timer) }
  },[ids,verified,selected,refresh])
  const order = orders.find(t=>t.id===selected)
  const confirmations=orders.filter(t=>confirmed.includes(t.id) && briefs[t.id]?.designRead?.state==='read')
  const needsDesigner = t=>status(jobs[t.id])==='Desain' && !designers[t.id]
  const unassigned = state==='ready' ? orders.filter(needsDesigner).length : 0
  const priority = t=>deadlineStatus(deadlines[t.id],now,status(jobs[t.id])==='Tuntas')
  const until = t=>priority(t) ? deadlineTime(deadlines[t.id]) : Infinity
  const matches = t=>!urgency || (urgency==='day' ? ['day','soon'].includes(priority(t)) : urgency===priority(t))
  const totals = orders.reduce((counts,t)=>{
    const key=priority(t)
    if (key==='late') counts.late++
    if (key==='day' || key==='soon') counts.day++
    return counts
  },{late:0,day:0})
  const visible = orders.filter(t=>matches(t) && (!stage || status(jobs[t.id])===stage ||
    (stage==='unassigned' && needsDesigner(t))) &&
    (t.invoiceNo+' '+t.customer+' '+(briefs[t.id]?.po || '')+' '+(designers[t.id]?.name || '')).toLowerCase().includes(query.toLowerCase().trim()))
    .sort((a,b)=>until(a)-until(b))
  return <main className="pt-root flex-1 overflow-y-auto p-4 md:p-6">
    {!verified ? <p>Progres produksi memerlukan login Supabase terverifikasi.</p> :
      order ? <Editor key={order.id} order={order} current={jobs[order.id]} designer={designers[order.id]} manager={manager}
        deadline={deadlines[order.id]} onDeadline={value=>setDeadlines(prev=>({...prev,[order.id]:value}))}
        onAssigned={person=>setDesigners(prev=>({...prev,[order.id]:person}))}
        saved={job=>setJobs({...jobs,[order.id]:job})} back={()=>select(null)}/> :
      <div className="max-w-6xl mx-auto space-y-4">
        {state==='ready' && confirmations.length>0 &&
          <div className="pt-panel flex items-center gap-2 text-emerald-300" role="status">
            <CheckCheck size={18}/>
            <span className="flex-1">{confirmations.length===1
              ? briefs[confirmations[0].id].designRead.name+' sudah membaca instruksi '+confirmations[0].invoiceNo
              : 'PIC Desain sudah membaca instruksi untuk '+confirmations.length+' pesanan.'}</span>
            <button aria-label="Tutup pemberitahuan" onClick={()=>setConfirmed([])}><X size={16}/></button>
          </div>}
        {owner && <Team onChanged={()=>reload(v=>v+1)}/>}
        {manager && <DesignReport bookId={bookId} revision={refresh}/>}
        {unassigned>0 && <button className="w-full text-amber-300" onClick={()=>{search(''); setUrgency(''); filter('unassigned')}}>
          {unassigned} order di tahap Desain belum punya PIC · Lihat order
        </button>}
        {state==='ready' && <div className="flex flex-wrap gap-2" aria-label="Filter deadline">
          <button aria-pressed={!urgency} onClick={()=>setUrgency('')}>Semua waktu</button>
          <button aria-pressed={urgency==='day'} onClick={()=>setUrgency('day')}>
            <span className="text-amber-300 font-bold">{totals.day}</span> Dalam 24 jam</button>
          <button aria-pressed={urgency==='late'} onClick={()=>setUrgency('late')}>
            <span className="text-rose-300 font-bold">{totals.late}</span> Terlambat</button>
        </div>}
        <div className="flex flex-wrap gap-3">
          <label className="relative flex-1 min-w-48"><Search className="absolute left-3 top-3" size={18}/>
            <input style={{paddingLeft:40}} placeholder="PO, invoice, pelanggan, atau desainer" value={query} onChange={e=>search(e.target.value)}/></label>
          <select aria-label="Filter tahap" value={stage} onChange={e=>filter(e.target.value)}>
            <option value="">Semua tahap</option>
            <option value="unassigned">Desain tanpa PIC</option>
            {['Belum mulai',...stages('jersey').slice(1),'Tuntas'].map(s=><option key={s}>{s}</option>)}
          </select>
          <button onClick={()=>reload(refresh+1)}>Muat ulang</button>
        </div>
        {state==='error'? <p role="alert">Gagal memuat progres. Periksa koneksi lalu muat ulang.</p> :
          state==='loading'? 'Memuat…' : !visible.length ? 'Tidak ada pesanan yang cocok.' :
          <div className="grid gap-3 lg:grid-cols-2 xl:grid-cols-3">{visible.map(t=>{
            const job=jobs[t.id]
            const percent=job?.mode ? Math.round(job.history.length*100/stages(job.mode).length) : 0
            return <button className="pt-card" key={t.id} onClick={()=>select(t.id)}>
              <div className="flex justify-between gap-2"><small>{t.invoiceNo}</small><b>{status(job)}</b></div>
              <DeadlineBadge value={deadlines[t.id]} now={now} done={status(job)==='Tuntas'}/>
              <h3>{t.customer || 'Umum'}</h3>
              <BriefPreview brief={briefs[t.id]}/>
              <small>{job?.token?'Progres pelanggan aktif':'Progres internal'}</small>
              {designers[t.id] ? <p className="capitalize">PIC Desain · {designers[t.id].name}</p> :
                status(job)==='Desain' && <span className="text-amber-300">Belum ada PIC Desain</span>}
              <div className="flex justify-between"><p>{job?.mode?modes[job.mode]:'Pilih alur produksi'}</p>{percent}%</div>
              <div className="pt-meter"><i style={{width:percent+'%'}}/></div>
            </button>
          })}</div>}
      </div>}
  </main>
}
