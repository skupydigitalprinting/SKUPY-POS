import React from 'react'
import CustomerStatus from '../components/CustomerStatus'
import {modes,stages} from '../utils/productionStages'
import sketch from './sketsa.jpg'
import colors from './warna.jpg'
import number from './nomor.jpg'
import design from './desain-akhir.jpg'
import printStart from './cetak-motif.jpg'
import printBack from './cetak-punggung.jpg'
import './demo.css'

// Keep the existing demo URL and photos isolated from real orders.
const job = {
  token:'demo',
  mode:'jersey',
  history:[
    {at:'2026-12-18T09:00:00+07:00'},
    {at:'2026-12-18T10:20:00+07:00',note:'Desain akhir tampak depan dan belakang.'},
  ],
  updates:[
    {id:'sketch',step:1,at:'2026-12-18T09:15:00+07:00',note:'Sketsa awal jersey dan posisi logo di dada.'},
    {id:'colors',step:1,at:'2026-12-18T09:40:00+07:00',note:'Motif ungu dengan aksen hijau mint.'},
    {id:'number',step:1,at:'2026-12-18T10:05:00+07:00',note:'Contoh posisi nama dan nomor punggung.'},
    {id:'printStart',step:2,at:'2026-12-18T10:35:00+07:00',note:'Motif ungu dan hijau mint mulai dicetak.'},
    {id:'printBack',step:2,at:'2026-12-18T10:50:00+07:00',note:'Cetak bagian belakang jersey dengan nomor 07.'},
  ],
}
// The gallery requests the final design by its stage number, updates by ID.
const images = {sketch,colors,number,1:design,printStart,printBack}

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
