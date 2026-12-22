import React, { useEffect, useState } from 'react'
import { Bell, BellRing } from 'lucide-react'
import { getDataClient } from '../lib/supabase'

function supportMessage() {
  const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1)
  if (apple && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches)
    return 'Di iPhone atau iPad, buka di Safari, pilih Bagikan → Tambahkan ke Layar Utama, lalu buka dari ikon Skupy dan masuk kembali.'
  if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
    return 'Notifikasi belum didukung. Gunakan Chrome di Android atau aplikasi Layar Utama di iOS 16.4 ke atas.'
  if (Notification.permission==='denied') return 'Notifikasi diblokir. Izinkan notifikasi Skupy di pengaturan perangkat atau browser, lalu muat ulang.'
  return ''
}

async function device(subscription,action) {
  const {data,error}=await getDataClient().rpc('production_device',{sub:subscription.toJSON(),action})
  if (error || typeof data!=='boolean') throw new Error()
  return data
}

async function disable(subscription) {
  try { await device(subscription,'disable') }
  finally { await subscription.unsubscribe() }
}

export async function logoutWorkshop(logout) {
  async function stop() {
    const registration=await navigator.serviceWorker?.getRegistration('/')
    const sub=await registration?.pushManager?.getSubscription()
    if (sub) await disable(sub)
  }
  // Signing out also invalidates delivery through the server-side session check.
  try { await Promise.race([stop(),new Promise(resolve=>setTimeout(resolve,2000))]) }
  catch { /* An offline device must still be able to exit. */ }
  return logout()
}

function decodeKey(key) {
  const bytes=atob(key.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-key.length%4)%4))
  return Uint8Array.from(bytes,byte=>byte.charCodeAt(0))
}

export function ProductionNotifications() {
  const [ready,setReady]=useState(null)
  const [enabled,setEnabled]=useState(false)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [attempt,retry]=useState(0)
  const help=supportMessage()
  useEffect(()=>{
    if (help) return
    let active=true
    async function load() {
      try {
        const response=await fetch('/api/production-push',{cache:'no-store'})
        if (!response.ok) throw new Error()
        const {publicKey}=await response.json()
        if (!publicKey) throw new Error()
        await navigator.serviceWorker.register('/production-sw.js')
        const {pushManager}=await navigator.serviceWorker.ready
        const subscription=await pushManager.getSubscription()
        const registered=subscription && Notification.permission==='granted' && await device(subscription,'status')
        if (active) {
          setReady({pushManager,subscription,applicationServerKey:decodeKey(publicKey)})
          setEnabled(!!registered)
        }
      } catch { if (active) setMessage('Notifikasi belum bisa dimuat.') }
    }
    load()
    return ()=>{active=false}
  },[help,attempt])

  async function act(action) {
    setBusy(true)
    setMessage('')
    try {
      if (action==='enable') {
        if (Notification.permission!=='granted' && await Notification.requestPermission()!=='granted') {
          setMessage('Izin notifikasi belum diberikan.')
          return
        }
        const sub=await ready.pushManager.getSubscription() || await ready.pushManager.subscribe({
          userVisibleOnly:true, applicationServerKey:ready.applicationServerKey,
        })
        if (!await device(sub,'enable')) throw new Error()
        setReady({...ready,subscription:sub})
        setEnabled(true)
        setMessage('Aktif untuk akun ini. Coba kirim tes ke HP ini.')
      } else if (action==='test') {
        const queued=await device(ready.subscription,'test')
        setMessage(queued?'Tes dijadwalkan dalam satu menit.':'Tunggu satu menit sebelum mencoba lagi.')
      } else {
        await disable(ready.subscription)
        setReady({...ready,subscription:null})
        setEnabled(false)
        setMessage('Notifikasi HP ini dinonaktifkan.')
      }
    } catch {
      setMessage('Gagal memperbarui notifikasi. Periksa koneksi dan muat ulang.')
    } finally { setBusy(false) }
  }
  return <section className="pt-panel space-y-2" aria-label="Notifikasi produksi">
    <div className="flex items-center gap-2 font-semibold">
      {enabled ? <BellRing size={17} className="text-emerald-400"/> : <Bell size={17} className="text-violet-400"/>}
      {enabled?'Notifikasi aktif di HP ini':'Notifikasi HP'}
    </div>
    <p>{help || 'Tugas masuk, instruksi admin untuk PIC Desain, dan pengingat deadline. Keluar dari akun akan menghentikan notifikasi.'}</p>
    {!help && (ready ? enabled ? <div className="flex gap-2 flex-wrap">
      <button disabled={busy} onClick={()=>act('test')}>Kirim tes</button>
      <button disabled={busy} onClick={()=>act('disable')}>Nonaktifkan</button>
    </div> : <button className="pt-primary" disabled={busy} onClick={()=>act('enable')}>Aktifkan notifikasi</button>
      : message ? <button onClick={()=>{setMessage('');retry(n=>n+1)}}>Coba lagi</button> : <p>Memeriksa izin…</p>)}
    {!help && message && <p role="status">{message}</p>}
  </section>
}
