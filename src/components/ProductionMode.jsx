import React, { useState } from 'react'
import { CheckCircle2, Circle, Pencil, Printer, Shirt, Route, LockKeyhole } from 'lucide-react'
import { modes, stages } from '../utils/productionStages'
import { getDataClient } from '../lib/supabase'

export function ProgressSwitch({ checked, onChange, disabled }) {
  const Hint = checked ? CheckCircle2 : LockKeyhole
  return <label className="block rounded-2xl p-3 cursor-pointer transition-colors"
    style={{ background:checked?'var(--accent-glow)':'var(--bg-card)',
      border:'1px solid '+(checked?'var(--accent)':'var(--border-strong)') }}>
    <span className="flex gap-2 items-center min-h-11">
      <span className="hidden sm:grid place-items-center w-8 h-8 rounded-xl shrink-0"
        style={{color:'var(--accent-light)',background:'var(--accent-glow)'}}><Route size={17}/></span>
      <strong className="flex-1 text-sm" style={{color:'var(--text-primary)'}}>Bagikan progres ke pelanggan</strong>
      <input type="checkbox" role="switch" aria-label="Bagikan progres ke pelanggan" checked={checked}
        onChange={e=>onChange(e.target.checked)} disabled={disabled} className="peer sr-only"/>
      <span aria-hidden="true" className="w-11 h-6 shrink-0 p-[3px] rounded-full peer-focus-visible:ring-2 peer-disabled:opacity-50 transition-colors"
        style={{background:checked?'var(--accent)':'#606076'}}>
        <span className={'block w-[18px] h-[18px] bg-white rounded-full shadow transition-transform '+(checked?'translate-x-5':'')}/>
      </span>
    </span>
    <span className="flex items-start gap-2 mt-1 text-xs leading-relaxed" aria-live="polite" style={{color:'var(--text-secondary)'}}>
      <Hint size={15} className="mt-0.5 shrink-0" style={checked?{color:'var(--green)'}:undefined}/>
      {checked?'Foto wajib tiap tahap. QR progres muncul di invoice dan link ikut dibagikan di WhatsApp.'
        :'Hanya untuk tim. Foto opsional. Invoice dan pesan WhatsApp tanpa QR atau link progres.'}
    </span>
  </label>
}

export function ModePicker({ value, onChange, disabled }) {
  return <fieldset className="min-w-0 mb-3" disabled={disabled}>
    <legend className="text-xs font-semibold mb-2" style={{ color:'var(--text-primary)' }}>
      Mode produksi <span style={{ color:'var(--accent-light)' }}>· Wajib</span>
    </legend>
    <div className="grid grid-cols-2 gap-2">
      {Object.entries(modes).map(([key,label]) => {
        const selected = value === key
        const Icon = key === 'jersey' ? Shirt : Printer
        const Mark = selected ? CheckCircle2 : Circle
        return <button type="button" key={key} aria-pressed={selected} aria-label={label}
          onClick={() => onChange(key)}
          className="min-w-0 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors disabled:opacity-60"
          style={{ display:'block', color:'var(--text-primary)', border:'1px solid '+(selected ? 'var(--accent)' : 'var(--border-strong)'),
            background:selected ? 'rgba(139,92,246,.18)' : 'var(--bg-card)' }}>
          <span className="flex justify-between items-center mb-1" style={{ color:selected ? 'var(--accent-light)' : 'var(--text-muted)' }}>
            <Icon size={17}/><Mark size={15}/>
          </span>
          {label}
        </button>
      })}
    </div>
  </fieldset>
}

export function ModeCorrection({ order, job, updates, busy, setBusy, onSaved }) {
  const [confirming, setConfirming] = useState(false)
  const [message, setMessage] = useState('')
  const step = job.history.length
  const target = job.mode === 'jersey' ? 'press' : 'jersey'
  if (step > 4 || updates.some(photo => photo.step >= 4)) {
    return <p>Mode terkunci karena sudah ada foto setelah tahap Press.</p>
  }
  async function save() {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      const {data, error} = await getDataClient().rpc('production_set_mode', {
        oid:order.id, target, previous:job.mode, expected_step:step,
      })
      if (error?.code === '22023') {
        setMessage('Mode terkunci karena sudah ada foto setelah tahap Press.')
      } else if (error || data?.mode !== target || data.token !== job.token || data.history?.length !== step) {
        setMessage('Mode belum terkonfirmasi. Buka ulang pesanan untuk memeriksa progres terbaru.')
      } else {
        onSaved(data)
        setMessage('Mode diubah menjadi '+modes[target]+'. Foto dan tautan pelanggan tetap sama.')
      }
    } catch {
      setMessage('Koneksi terputus. Buka ulang pesanan untuk memeriksa mode terbaru.')
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }
  return <div className="space-y-2">
    {confirming ? <section className="pt-panel space-y-3">
      <h3>Ubah {modes[job.mode]} ke {modes[target]}?</h3>
      <p>{stages(target).join(' → ')}</p>
      <p>Foto dan tautan pelanggan tetap sama. Tahap aktif setelah koreksi adalah <strong>{stages(target)[step]}</strong>.</p>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} onClick={()=>setConfirming(false)}>Batal</button>
        <button className="pt-primary flex-1" disabled={busy} onClick={save}>Ya, ubah mode</button>
      </div>
    </section> : <button disabled={busy} onClick={()=>{setMessage(''); setConfirming(true)}}>
      <Pencil size={15}/>Koreksi mode
    </button>}
    {message && <p role="status">{message}</p>}
  </div>
}
