import React, { useState } from 'react'
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck } from 'lucide-react'
import { validStaffPin } from '../utils/passwordRules'

function PinField({ label, value, onChange, disabled, focus }) {
  const [visible,setVisible] = useState(false)
  return <label className="block">
    <span className="mb-2 block text-sm font-semibold">{label}</span>
    <span className="relative block">
      <LockKeyhole className="absolute left-4 top-4 text-violet-300" size={17}/>
      <input aria-label={label} type={visible?'text':'password'} inputMode="numeric" autoComplete="new-password"
        autoFocus={focus} disabled={disabled} value={value} onChange={e=>onChange(e.target.value)}
        className="w-full text-base tracking-widest rounded-xl border border-white/10 bg-black/20 px-11 h-12 focus:border-violet-400 outline-none"/>
      <button type="button" className="absolute right-0 top-0 h-12 w-12 grid place-items-center text-slate-300"
        disabled={disabled} aria-label={(visible?'Sembunyikan ':'Tampilkan ')+label} onClick={()=>setVisible(!visible)}>
        {visible?<EyeOff size={18}/>:<Eye size={18}/>}
      </button>
    </span>
  </label>
}

export default function FirstPin({ username, previous, busy, onSave, onCancel }) {
  const [pin,setPin] = useState('')
  const [confirm,setConfirm] = useState('')
  const [error,setError] = useState('')
  function submit(event) {
    event.preventDefault()
    if (busy) return
    if (!validStaffPin(pin)) return setError('PIN harus berisi minimal 6 angka dan maksimal 72 angka.')
    if (pin===previous) return setError('PIN baru harus berbeda dari PIN awal.')
    if (pin!==confirm) return setError('Kedua PIN belum cocok. Ulangi PIN baru.')
    setError('')
    onSave(pin)
  }
  return <main className="mesh-bg h-dvh overflow-y-auto text-white">
    <div className="flex min-h-full items-center justify-center px-4 py-6">
      <form onSubmit={submit} className="w-full max-w-md rounded-3xl border border-white/10 shadow-2xl bg-[#1c1c28] p-6 sm:p-8 space-y-5 animate-scaleIn">
        <header className="space-y-2">
          <div className="flex items-center gap-3 mb-5 text-violet-300 text-sm">
            <span className="rounded-2xl p-3 bg-violet-500/15"><ShieldCheck size={26}/></span>
            <span className="truncate font-semibold">SKUPY POS · @{username}</span>
          </div>
          <h1 className="text-2xl font-bold">Buat PIN pribadi</h1>
          <p className="text-sm text-slate-300 leading-relaxed">Ganti PIN awal untuk masuk. Gunakan minimal 6 angka dan simpan PIN hanya untuk Anda.</p>
        </header>
        <PinField label="PIN baru" focus value={pin} disabled={busy} onChange={v=>{setPin(v);setError('')}}/>
        <PinField label="Ulangi PIN baru" value={confirm} disabled={busy} onChange={v=>{setConfirm(v);setError('')}}/>
        {error && <p role="alert" className="rounded-xl bg-rose-400/10 text-rose-200 text-sm px-3 py-2">{error}</p>}
        <button type="submit" disabled={busy}
          className="w-full rounded-xl min-h-12 flex items-center justify-center gap-2 font-bold bg-gradient-to-r from-violet-500 to-indigo-500 disabled:opacity-60">
          {busy?'Memproses…':'Simpan & masuk'} <ArrowRight size={18}/>
        </button>
        <button type="button" className="text-sm text-slate-300 flex items-center justify-center gap-2 mx-auto py-2"
          disabled={busy} onClick={onCancel}><ArrowLeft size={16}/>Ganti akun</button>
      </form>
    </div>
  </main>
}
