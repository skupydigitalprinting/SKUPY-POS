import React, { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { getDataClient } from '../lib/supabase'
import { modes, stages } from '../components/ProductionTrack'

import { Team } from './Workshop'

import { Editor } from '../components/ProductionEditor'
import { DesignReport } from '../components/DesignTeam'

export default function Production({transactions,verified,owner,manager,bookId}) {
  const [jobs,setJobs] = useState({})
  const [designers,setDesigners] = useState({})
  const [selected,select] = useState(null)
  const [query,search] = useState('')
  const [stage,filter] = useState('')
  const [state,setState] = useState('loading')
  const [refresh,reload] = useState(0)
  const orders = transactions.filter(t=>!t.deletedAt && ![t.orderStatus,t.status,t.invoiceState].some(s=>['dibatalkan','cancelled','canceled','voided'].includes(s)))
  const ids = orders.map(t=>t.id).join(',')
  useEffect(()=>{
    if (!verified || selected) return
    let active=true
    async function load() {
      setState('loading')
      try {
        const list = ids ? ids.split(',') : []
        const result = {}
        const assignments = {}
        for(let i=0;i<list.length;i+=300) {
          const {data,error} = await getDataClient().rpc('production_overview',{ids:list.slice(i,i+300)})
          if (error || !data?.jobs || !data?.designers) throw new Error('Progres tidak tersedia')
          if (!active) return
          Object.assign(result,data.jobs)
          Object.assign(assignments,data.designers)
        }
        if(active){ setJobs(result); setDesigners(assignments); setState('ready') }
      } catch { if(active) setState('error') }
    }
    load()
    return ()=>{ active=false }
  },[ids,verified,selected,refresh])
  const order = orders.find(t=>t.id===selected)
  const status = job=>job ? stages(job.mode)[job.history.length] || 'Tuntas' : 'Belum mulai'
  const needsDesigner = t=>status(jobs[t.id])==='Desain' && !designers[t.id]
  const unassigned = state==='ready' ? orders.filter(needsDesigner).length : 0
  const visible = orders.filter(t=>(!stage || status(jobs[t.id])===stage ||
    (stage==='unassigned' && needsDesigner(t))) &&
    (t.invoiceNo+' '+t.customer+' '+(designers[t.id]?.name || '')).toLowerCase().includes(query.toLowerCase().trim()))
  return <main className="pt-root flex-1 overflow-y-auto p-4 md:p-6">
    {!verified ? <p>Progres produksi memerlukan login Supabase terverifikasi.</p> :
      order ? <Editor key={order.id} order={order} current={jobs[order.id]} designer={designers[order.id]}
        onAssigned={person=>setDesigners(prev=>({...prev,[order.id]:person}))}
        saved={job=>setJobs({...jobs,[order.id]:job})} back={()=>select(null)}/> :
      <div className="max-w-6xl mx-auto space-y-4">
        {owner && <Team onChanged={()=>reload(v=>v+1)}/>}
        {manager && <DesignReport bookId={bookId} revision={refresh}/>}
        {unassigned>0 && <button className="w-full text-amber-300" onClick={()=>{search(''); filter('unassigned')}}>
          {unassigned} order di tahap Desain belum punya PIC · Lihat order
        </button>}
        <div className="flex flex-wrap gap-3">
          <label className="relative flex-1 min-w-48"><Search className="absolute left-3 top-3" size={18}/>
            <input style={{paddingLeft:40}} placeholder="Invoice, pelanggan, atau desainer" value={query} onChange={e=>search(e.target.value)}/></label>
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
            const percent=job ? Math.round(job.history.length*100/stages(job.mode).length) : 0
            return <button className="pt-card" key={t.id} onClick={()=>select(t.id)}>
              <div className="flex justify-between gap-2"><small>{t.invoiceNo}</small><b>{status(job)}</b></div>
              <h3>{t.customer || 'Umum'}</h3>
              {designers[t.id] ? <p className="capitalize">PIC Desain · {designers[t.id].name}</p> :
                status(job)==='Desain' && <span className="text-amber-300">Belum ada PIC Desain</span>}
              <div className="flex justify-between"><p>{job?modes[job.mode]:'Pilih alur produksi'}</p>{percent}%</div>
              <div className="pt-meter"><i style={{width:percent+'%'}}/></div>
            </button>
          })}</div>}
      </div>}
  </main>
}
