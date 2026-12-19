import React from 'react'
import CustomerStatus from '../components/CustomerStatus'
import {modes,stages} from '../utils/productionStages'
import {job,images} from './productionDemo'
import './demo.css'

// Match the existing gallery reader without requesting a POS session or order.
async function readDemoPhoto(_ticket,picture,signal) {
  if (!images[picture]) throw new Error('Foto contoh tidak tersedia')
  const response=await fetch(images[picture],{signal})
  if(!response.ok) throw new Error('Foto contoh tidak tersedia')
  const blob=await response.blob()
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(reader.result.split(',')[1])
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export default function DesignDemo() {
  return <CustomerStatus demo job={job} mode={modes[job.mode]} steps={stages(job.mode)} read={readDemoPhoto}/>
}
