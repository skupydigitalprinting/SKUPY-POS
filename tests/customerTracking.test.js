import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createServer as httpServer } from 'node:http'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

test('public demo shows two Cetak updates and keeps the three Desain updates plus the final design', async t => {
  const vite = await createServer({ configFile:false, envFile:false, cacheDir:'/private/tmp/skupy-demo-render-test',
    server:{ middlewareMode:true, hmr:{server:httpServer()}, watch:null } })
  t.after(() => vite.close())
  const {default:DesignDemo}=await vite.ssrLoadModule('/src/demo/DesignDemo.jsx')
  const html=renderToStaticMarkup(React.createElement(DesignDemo))
  assert.match(html,/Demo Cetak/)
  assert.match(html,/Sedang dicetak/)
  assert.match(html,/aria-valuenow="25"/)
  assert.match(html,/aria-label="Foto tahap Cetak"/)
  assert.equal(html.match(/class="ct-thumb"/g)?.length,2)
  const rows=html.split('<li ').slice(1)
  assert.match(rows[1],/class="ct-done".*?aria-label="Lihat galeri Desain".*?4 foto/)
  assert.match(rows[2],/aria-current="step".*?aria-label="Lihat galeri Cetak".*?2 foto/)
  assert.match(rows[3],/class="ct-next".*?<strong>Press<\/strong>/)
  assert.doesNotMatch(html,/Pembayaran|invoice|wa\.me|Lihat foto Order|SKP-INV|Lunas|diperbarui otomatis/i)
})

test('public tracking shows the current stage, proof of work and payment without exposing internal details', async t => {
  const vite = await createServer({ configFile:false, envFile:false, cacheDir:'/private/tmp/skupy-track-render-test',
    server:{ middlewareMode:true, hmr:{server:httpServer()}, watch:null } })
  t.after(() => vite.close())
  const { stages, modes } = await vite.ssrLoadModule('/src/components/ProductionTrack.jsx')
  const { default: CustomerStatus } = await vite.ssrLoadModule('/src/components/CustomerStatus.jsx')
  const render = (job, error = '') => renderToStaticMarkup(React.createElement(CustomerStatus, {
    job, error, steps:job ? stages(job.mode) : [], mode:modes[job?.mode],
  }))
  const item = { at:'2026-12-17T20:15:00Z', note:'Jersey tim' }
  const jersey = { mode:'jersey', shop:'SKUPY', invoice:'INV-001', total:100000, paid:100000, history:[item],
    token:'private-token', phone:'08123', designer:'private-designer', deadline:'internal-target' }
  const waiting=render({...jersey,mode:null,history:[]})
  assert.match(waiting,/Pesanan diterima/)
  assert.match(waiting,/Menunggu proses produksi/)
  assert.match(waiting,/aria-valuenow="0"/)
  assert.match(waiting,/Lunas/)
  assert.doesNotMatch(waiting,/Lihat foto|Produksi selesai|Jersey|Print Press|Finishing|Tahap Desain|Sedang diproses|NaN/)
  const html = render(jersey)
  assert.match(html, /Desain sedang dibuat/)
  assert.match(html, /aria-valuenow="13"/)
  assert.match(html, /aria-current="step"/)
  assert.match(html, /Lihat foto Order/)
  assert.match(html, /18 Des.*03[.:]15/)
  assert.match(html, /Lunas/)
  assert.doesNotMatch(html, /private-token|private-designer|internal-target|wa\.me/)

  const press = { ...jersey, mode:'press', history:[item,item,item], paid:25000 }
  const partial = render(press)
  assert.match(partial, /aria-valuenow="60"/)
  assert.match(partial, /Proses press/)
  assert.doesNotMatch(partial, /Cutting|Jahit|Finishing/)
  assert.match(partial, /wa\.me\/628123/)
  assert.match(partial, /75\.000/)
  for (const job of [jersey,press]) {
    const done = render({ ...job, history:stages(job.mode).map(()=>item) })
    assert.match(done, /Produksi selesai/)
    assert.match(done, /aria-valuenow="100"/)
    assert.doesNotMatch(done, /aria-current="step"|Sedang diproses/)
  }
  assert.match(render(undefined), /Memuat progres/)
  assert.match(render(null), /Tautan tidak tersedia/)
  assert.match(render(jersey,'Koneksi terputus'), /role="alert"/)
})
