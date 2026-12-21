import React, { useState } from 'react'
import { CheckCircle2, Circle, Pencil, Printer, Shirt } from 'lucide-react'
import { modes, stages } from '../utils/productionStages'
import { getDataClient } from '../lib/supabase'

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
