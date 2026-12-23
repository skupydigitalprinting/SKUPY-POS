import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer as httpServer } from 'node:http'
import { createServer } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { productionStatus, stages } from '../src/utils/productionStages.js'

test('choosing a route does not remove an order from the Belum mulai filter before the first photo', () => {
  assert.equal(productionStatus(null), 'Belum mulai')
  assert.equal(productionStatus({mode:null, history:[]}), 'Belum mulai')
  for (const mode of ['press','jersey']) {
    assert.equal(productionStatus({mode,history:[]}), 'Belum mulai')
    assert.equal(productionStatus({mode,history:[{}]}), 'Desain')
    assert.equal(productionStatus({mode,history:Array(4)}), mode==='press' ? 'Selesai' : 'Cutting')
    assert.equal(productionStatus({mode,history:Array(stages(mode).length)}), 'Tuntas')
  }
})

test('production mode is explicit and only management can correct compatible orders', async t => {
  const vite = await createServer({ configFile:false, envFile:false, cacheDir:'/private/tmp/skupy-mode-ui-test',
    server:{ middlewareMode:true, hmr:{ server:httpServer() }, watch:null } })
  t.after(() => vite.close())
  const { Editor } = await vite.ssrLoadModule('/src/components/ProductionEditor.jsx')
  const { ModePicker, ModeCorrection } = await vite.ssrLoadModule('/src/components/ProductionMode.jsx')
  globalThis.window = { location:{origin:'https://example.test'} }
  t.after(() => { delete globalThis.window })
  const render = (component, props) => renderToStaticMarkup(React.createElement(component,props))
  const order = { id:'test', invoiceNo:'TEST', customer:'Test' }
  const job = { token:'11111111-1111-4111-8111-111111111111', mode:'press',
    history:Array(2).fill({at:'2026-11-02T01:05:00Z'}) }
  const picker = render(ModePicker, {value:''})
  assert.equal(picker.match(/aria-pressed="false"/g).length,2)
  assert.doesNotMatch(picker,/aria-pressed="true"/)
  assert.match(picker,/Produksi Jersey/)
  assert.match(picker,/Print Press Saja/)
  const legacy = render(Editor,{order, current:{...job,mode:null,history:[]}})
  assert.doesNotMatch(legacy,/aria-pressed="true"|Foto tahap Order/)
  const preview = render(Editor,{order,current:job,manager:true})
  const privateJob = {...job,token:null,shared:false,available:true}
  const internal = render(Editor,{order,current:privateJob,manager:true})
  assert.match(internal,/Aktifkan progres pelanggan/)
  assert.match(internal,/Lanjut tanpa foto/)
  assert.doesNotMatch(internal,/Tautan progres|wa.me|Pelanggan berubah/)
  const employee = render(Editor,{order,current:privateJob,worker:true})
  for (const shared of [true,false]) {
    const pending = render(Editor,{order,current:{mode:'press',history:[],shared},worker:true})
    assert.match(pending,/Menunggu .*Order/)
    assert.match(pending,/Instruksi produksi/)
    assert.doesNotMatch(pending,/pt-upload|Lanjut tanpa foto|Aktifkan progres pelanggan|Tautan progres/)
    const active = render(Editor,{order,current:{mode:'press',history:[{}],shared},worker:true})
    assert.match(active,/Foto tahap Desain/)
  }
  assert.match(employee,/Lanjut tanpa foto/)
  assert.doesNotMatch(employee,/Aktifkan progres pelanggan|Tautan progres/)
  assert.doesNotMatch(preview,/Lanjut tanpa foto|Aktifkan progres pelanggan/)
  assert.match(preview,/Tautan progres/)
  const {default:CustomerStatus}=await vite.ssrLoadModule('/src/components/CustomerStatus.jsx')
  const shared=render(CustomerStatus,{job:{...job,total:0,paid:0,history:[{at:job.history[0].at,photo:false}]},steps:stages('press')})
  assert.doesNotMatch(shared,/Lihat foto Order/)
  assert.match(preview,/Koreksi mode/)
  assert.match(preview,/Tahap Cetak/)
  assert.doesNotMatch(preview,/Cutting|Jahit|Finishing/)
  for (const props of [{manager:false},{worker:true,manager:true}]) {
    assert.doesNotMatch(render(Editor,{order,current:job,...props}),/Koreksi mode/)
  }
  const locked = render(ModeCorrection,{order,job:{...job,history:Array(4)},updates:[{step:4}]})
  assert.match(locked,/Mode terkunci/)
  assert.doesNotMatch(locked,/Koreksi mode/)
})
