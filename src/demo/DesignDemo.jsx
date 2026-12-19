import React from 'react'
import CustomerStatus from '../components/CustomerStatus'
import {modes,stages} from '../utils/productionStages'
import sketch from './sketsa.jpg'
import colors from './warna.jpg'
import number from './nomor.jpg'
import './demo.css'

// Only Order is complete. These local images have no relation to a live ticket.
const job = {
  token:'demo',
  mode:'jersey',
  history:[{at:'2026-12-18T09:00:00+07:00'}],
  updates:[
    {id:'sketch',step:1,at:'2026-12-18T09:15:00+07:00',note:'Sketsa awal jersey dan posisi logo di dada.'},
    {id:'colors',step:1,at:'2026-12-18T09:40:00+07:00',note:'Motif ungu dengan aksen hijau mint.'},
    {id:'number',step:1,at:'2026-12-18T10:05:00+07:00',note:'Contoh posisi nama dan nomor punggung.'},
  ],
}
const images = {sketch,colors,number}

// Match the existing gallery reader without requesting a POS session or order.
async function readDemoPhoto(_ticket,picture,signal) {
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
