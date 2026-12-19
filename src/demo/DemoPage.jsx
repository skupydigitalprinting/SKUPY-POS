import React, { useCallback } from 'react'
import CustomerStatus from '../components/CustomerStatus'
import {modes,stages} from '../utils/productionStages'
import './demo.css'

// Match the existing gallery reader without requesting a POS session or order.
async function readDemoPhoto(url,signal) {
  if (!url) throw new Error('Foto contoh tidak tersedia')
  const response=await fetch(url,{signal})
  if(!response.ok) throw new Error('Foto contoh tidak tersedia')
  const blob=await response.blob()
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result.split(',')[1])
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export default function DemoPage({job,images}) {
  const read=useCallback((_ticket,picture,signal)=>readDemoPhoto(images[picture],signal),[images])
  return <CustomerStatus demo job={job} mode={modes[job.mode]} steps={stages(job.mode)} read={read}/>
}
