import React, { useEffect, useRef, useState } from 'react'
import { Camera, ImagePlus, Loader2, RotateCcw, X } from 'lucide-react'
import { compressPhoto, nativeCaptureTime, photoTime, readPhoto } from '../utils/productionPhoto'

const stop = stream => stream?.getTracks().forEach(track => track.stop())

function CameraDialog({ stage, close, accept }) {
  const modal = useRef(null)
  const video = useRef(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const dialog = modal.current
    const player = video.current
    let active = true
    let stream
    dialog.showModal()
    const hidden = () => { if (document.hidden) close() }
    document.addEventListener('visibilitychange', hidden)
    async function start() {
      if (!active) return
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } },
        })
        if (!active) { stop(stream); return }
        stream.getVideoTracks()[0].onended = () => { if (active) close('Kamera terputus. Coba lagi.') }
        player.srcObject = stream
        await player.play()
      } catch (err) {
        if (active) close(err.name === 'NotAllowedError'
          ? 'Izin kamera belum diberikan. Izinkan kamera di browser atau gunakan pilihan di bawah.'
          : 'Kamera tidak tersedia. Coba kamera HP atau pilih foto dari galeri.')
      }
    }
    // Do not acquire a second stream on a development StrictMode remount.
    queueMicrotask(start)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', hidden)
      stop(stream)
      player.srcObject = null
      dialog.close()
    }
  }, [close])

  function capture() {
    try {
      const takenAt = new Date().toISOString()
      accept({ url: compressPhoto(video.current), takenAt })
      close()
    } catch { close('Foto gagal diambil. Silakan coba lagi.') }
  }

  return <dialog ref={modal} className="pt-camera" aria-label={'Kamera tahap ' + stage}
    onCancel={e=>{e.preventDefault(); close()}}>
    <div className="flex items-center justify-between gap-2">
      <b>Foto tahap {stage}</b>
      <button type="button" aria-label="Tutup kamera" onClick={()=>close()}><X size={19}/></button>
    </div>
    <div className="relative bg-black rounded-xl overflow-hidden my-3">
      <video ref={video} muted playsInline autoPlay onPlaying={()=>setReady(true)} />
      {!ready && <div role="status" className="absolute inset-0 grid place-items-center">Menyiapkan kamera…</div>}
    </div>
    <button type="button" className="pt-primary" disabled={!ready} onClick={capture}>
      <Camera size={20}/> Ambil Foto
    </button>
  </dialog>
}

export default function ProductionPhoto({ stage, photo, onChange, busy, setBusy }) {
  const gallery = useRef(null)
  const native = useRef(null)
  const opened = useRef(0)
  const [live, setLive] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [fallback, setFallback] = useState(false)
  const close = React.useCallback((reason = '') => {
    setLive(false)
    setError(reason)
    setFallback(Boolean(reason))
  }, [])

  function nativeCamera() {
    opened.current = Date.now()
    native.current.click()
  }
  function camera() {
    setError('')
    if (navigator.mediaDevices?.getUserMedia) setLive(true)
    else nativeCamera()
  }
  async function choose(e) {
    const input = e.currentTarget
    const file = input.files?.[0]
    if (!file) return
    input.value = ''
    const takenAt = input === native.current ? nativeCaptureTime(file.lastModified,opened.current) : null
    setError('')
    setBusy(true)
    setLoading(true)
    try {
      onChange({url: await readPhoto(file), takenAt})
      setFallback(false)
    } catch {
      setError('Foto tidak terbaca. Coba JPG atau PNG lain.')
    } finally { setBusy(false); setLoading(false) }
  }
  return <div className="space-y-3">
    <input ref={native} type="file" hidden disabled={busy} accept="image/*" capture="environment" onChange={choose}/>
    <input ref={gallery} type="file" hidden disabled={busy} accept="image/*" onChange={choose}/>
    {live && <CameraDialog stage={stage} close={close} accept={onChange}/>}
    {photo && <figure className="pt-preview">
      <img src={photo.url} alt={'Pratinjau foto ' + stage}/>
      <figcaption>{photo.takenAt ? <><Camera size={14}/>{photoTime(photo.takenAt)}</> : <><ImagePlus size={14}/>Galeri</>}</figcaption>
    </figure>}
    <div className={'pt-photo-actions'+(photo?' pt-retake':'')}>
      <button type="button" className={photo?'':'pt-primary'} disabled={busy} onClick={camera}>
        {photo ? <RotateCcw size={18}/> : <Camera size={20}/>}{photo ? 'Foto Ulang' : 'Buka Kamera'}
      </button>
      <button type="button" disabled={busy} onClick={()=>gallery.current.click()}>
        {loading ? <Loader2 className="animate-spin" size={17}/> : <ImagePlus size={18}/>}Pilih Galeri
      </button>
    </div>
    {error && <div role="alert" className="text-sm text-amber-300">{error}</div>}
    {fallback && <button type="button" className="w-full" disabled={busy} onClick={nativeCamera}>
      <Camera size={17}/> Gunakan kamera HP
    </button>}
  </div>
}
