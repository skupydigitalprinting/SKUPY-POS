import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, sale, jpeg } from './checkout-tracking-fixture.js'
import { actors } from './payment-dates-fixture.js'

const brief = {po:'PO MERAH 42', note:'Jahitan khusus\nLengan panjang', photos:[jpeg]}
const request = {...sale,productionMode:'jersey',productionBrief:brief,shareProgress:true}
async function prepare(t) {
  const ctx=await setup(t)
  await ctx.migrate()
  for(const file of ['027_production_camera','028_production_updates','029_production_mode','030_production_sharing']) await ctx.install(file)
  const install = ()=>ctx.install('032_production_briefs')
  const read = (oid,actor='cashier',known=null,role)=>ctx.run('production_read_brief($1,$2)',[oid,known],actor,role)
  const save = (oid,rev,body,actor='owner')=>ctx.run('production_save_brief($1,$2,$3)',[oid,rev,body],actor)
  return {...ctx,install,read,save}
}

test('checkout, retries and edits isolate the brief from the invoice and every public response',async t=>{
  const {install,checkout,track,link,start,read,save,run}=await prepare(t)
  const old={...sale,productionMode:'press'}
  const prior=await checkout(799,old)
  await install()
  assert.deepEqual(await checkout(799,old),prior)
  assert.equal((await read(prior.result.id)).revision,0)
  const receipt=await checkout(800,request)
  const r=receipt.result
  assert.equal(r.notes,'')
  assert.ok(!JSON.stringify(r).includes(brief.po))
  assert.deepEqual((await read(r.id)).brief,brief)
  const overview=await run('production_overview($1)',[[r.id]])
  assert.equal(overview.briefs[r.id].po,brief.po)
  assert.ok(!JSON.stringify(overview).includes(jpeg))
  await assert.rejects(read(r.id,'foreign'))
  await assert.rejects(read(r.id,'cashier',null,'anon'))
  await assert.rejects(run('(select count(*) from pos_security.production_briefs)'))
  const ticket=await link(r)
  const visible=await track(ticket)
  assert.ok(!JSON.stringify(visible).includes(brief.po))
  const updated={...brief,note:'Khusus staf'}
  await save(r.id,1,updated)
  await assert.rejects(save(r.id,1,brief))
  assert.deepEqual((await read(r.id,'cashier',2)),{unchanged:true})
  assert.deepEqual(await checkout(800,request),receipt)
  assert.deepEqual((await read(r.id)).brief,updated)
  assert.deepEqual(await track(ticket),visible)
  assert.equal(await track(ticket,0),null)
  await start(r.id,'jersey')
  assert.deepEqual((await read(r.id,'foreign')).brief,updated)
  await assert.rejects(save(r.id,2,brief,'foreign'))
  assert.ok(!JSON.stringify(await track(ticket)).includes(updated.note))
  await save(r.id,2,{po:'',note:'',photos:[]})
  assert.equal((await read(r.id)).brief.photos.length,0)
})

test('every assigned division can read the same instructions on its turn only, including late activation',async t=>{
  const {db,install,checkout,read,run,track}=await prepare(t)
  await install()
  for (const [n,mode] of ['jersey','press'].entries()) {
    const stages=mode==='jersey'?['Desain','Cetak','Press','Cutting','Jahit','Finishing','Selesai']:['Desain','Cetak','Press','Selesai']
    const division=d=>db.query('update pos_security.production_staff set division=$1 where admin_id=$2',[d,actors.foreign.admin])
    await division('Desain')
    const r=(await checkout(803+n,{...request,productionMode:mode,shareProgress:false})).result
    const finish=(idx,who)=>run("production_save_internal($1,$2,$3,null,'',null,null,null)",[r.id,mode,idx],who)
    await finish(0,'cashier')
    for (const [idx,stage] of stages.entries()) {
      await division(stage)
      const job=(await run('production_queue()',[],'foreign')).jobs.find(x=>x.id===r.id)
      assert.equal(job.brief.po,brief.po)
      assert.equal(job.brief.photoCount,1)
      assert.ok(!JSON.stringify(job).includes(jpeg))
      assert.deepEqual((await read(r.id,'foreign')).brief,brief)
      await finish(idx+1,'foreign')
      await assert.rejects(read(r.id,'foreign'))
    }
    const on=await run('production_enable_sharing($1,$2,$3,$4)',[r.id,r.invoice_no,r.customer_id,stages.length+1],'owner')
    const publicPage=JSON.stringify(await track(on.token))
    for(const privateValue of [brief.po,'Jahitan khusus',jpeg]) assert.ok(!publicPage.includes(privateValue))
  }
})

test('bad brief rolls back the sale and malformed edits keep the previous instructions',async t=>{
  const {install,checkout,save,read}=await prepare(t)
  await install()
  const r=(await checkout(820,request)).result
  for(const body of [null,{...brief,po:4},{...brief,photos:[jpeg,jpeg,jpeg,jpeg]},{...brief,photos:['not jpeg']},
    {...brief,note:'a'.repeat(2001)},{...brief,token:'private'}]) {
    await assert.rejects(checkout(821,{...request,productionBrief:body}))
    await assert.rejects(save(r.id,1,body))
  }
  assert.ok((await checkout(821,request)).result.id)
  assert.deepEqual((await read(r.id)).brief,brief)
})
