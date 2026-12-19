import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createServer as httpServer } from 'node:http'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

test('Print Press Saja demo ends at Press then Selesai, with two updates and a final photo per production stage', async t => {
  const vite = await createServer({ configFile:false, envFile:false, cacheDir:'/private/tmp/skupy-press-demo-test',
    server:{ middlewareMode:true, hmr:{server:httpServer()}, watch:null } })
  t.after(() => vite.close())
  const {default:DemoPage}=await vite.ssrLoadModule('/src/demo/DemoPage.jsx')
  const {default:demo}=await vite.ssrLoadModule('/src/demo/print-press/productionDemo.js')
  const {stagePhotos}=await vite.ssrLoadModule('/src/utils/productionPhoto.js')
  const {job,images}=demo
  const html=renderToStaticMarkup(React.createElement(DemoPage,demo))
  assert.equal(job.mode,'press')
  assert.match(html,/Print Press Saja/)
  assert.match(html,/Demo Selesai/)
  assert.match(html,/Produksi selesai/)
  assert.match(html,/aria-valuenow="100"/)
  assert.match(html,/aria-label="Foto tahap Selesai"/)
  assert.doesNotMatch(html,/ct-next|aria-current="step"|Sedang diproses|Cutting|Jahit|Finishing|Jersey|invoice|Pembayaran|SKP-INV|wa\.me/i)
  const rows=html.split('<li ').slice(1)
  const names=['Order','Desain','Cetak','Press','Selesai']
  assert.equal(rows.length,5)
  assert.equal(job.updates.length,8)
  assert.equal(job.history.length,5)
  const seen=new Set()
  for(const [step,name] of names.entries()) {
    assert.match(rows[step],new RegExp('class="ct-done".*?<strong>'+name+'</strong>'))
    if(!step) continue
    assert.match(rows[step],new RegExp('aria-label="Lihat galeri '+name+'".*?3 foto'))
    const photos=stagePhotos(job,step)
    assert.equal(photos.length,3)
    assert.equal(photos.at(-1).picture,step)
    let previous=Date.parse(job.history[step-1].at)
    for(const {picture,at,note} of photos) {
      assert.ok(Date.parse(at)>previous)
      previous=Date.parse(at)
      assert.ok(note)
      assert.match(images[picture],new RegExp('/print-press/'+name.toLowerCase()+'-.*[.]jpg$'))
      seen.add(images[picture])
    }
  }
  assert.equal(seen.size,12)
})

test('completed demo preserves earlier photos and adds two updates plus a final photo for every remaining stage', async t => {
  const vite = await createServer({ configFile:false, envFile:false, cacheDir:'/private/tmp/skupy-demo-render-test',
    server:{ middlewareMode:true, hmr:{server:httpServer()}, watch:null } })
  t.after(() => vite.close())
  const {default:DemoPage}=await vite.ssrLoadModule('/src/demo/DemoPage.jsx')
  const {default:demo}=await vite.ssrLoadModule('/src/demo/productionDemo.js')
  const html=renderToStaticMarkup(React.createElement(DemoPage,demo))
  assert.match(html,/Demo Selesai/)
  assert.match(html,/Produksi selesai/)
  assert.match(html,/aria-valuenow="100"/)
  assert.match(html,/aria-label="Foto tahap Selesai"/)
  assert.equal(html.match(/class="ct-thumb"/g)?.length,3)
  assert.doesNotMatch(html,/aria-current="step"|ct-next|Sedang diproses/)
  const rows=html.split('<li ').slice(1)
  assert.equal(rows.length,8)
  for(const row of rows) assert.match(row,/class="ct-done"/)
  const {job,images}=demo
  const {stagePhotos}=await vite.ssrLoadModule('/src/utils/productionPhoto.js')
  const seen=new Set()
  const stages=['Order','Desain','Cetak','Press','Cutting','Jahit','Finishing','Selesai']
  for(let i=1;i<stages.length;i++) {
    const photos=stagePhotos(job,i)
    const count=i===1?4:3
    assert.match(rows[i],new RegExp('aria-label="Lihat galeri '+stages[i]+'".*?'+count+' foto'))
    assert.equal(photos.length,count)
    assert.equal(photos.at(-1).picture,i)
    let previous=Date.parse(job.history[i-1].at)
    for(const {picture,at,note} of photos) {
      assert.ok(Date.parse(at)>previous)
      previous=Date.parse(at)
      assert.ok(note)
      assert.ok(images[picture]?.endsWith('.jpg'))
      assert.ok(!seen.has(images[picture]))
      seen.add(images[picture])
    }
  }
  assert.deepEqual(stagePhotos(job,1).map(x=>x.picture),['sketsa','warna','nomor',1])
  assert.deepEqual(stagePhotos(job,2).map(x=>x.picture),['cetak-motif','cetak-punggung',2])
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
