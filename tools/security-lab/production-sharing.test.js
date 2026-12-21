import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, sale, jpeg } from './checkout-tracking-fixture.js'
import { id } from './payment-dates-fixture.js'

const request={...sale,productionMode:'press'}
async function prepare(t) {
  const ctx=await setup(t)
  await ctx.migrate()
  for(const file of ['027_production_camera','028_production_updates','029_production_mode']) await ctx.install(file)
  const run=ctx.run
  const enable=(r,step,actor='owner')=>run('production_enable_sharing($1,$2,$3,$4)',[r.id,r.invoice_no,r.customer_id,step],actor)
  const save=(oid,idx,who='cashier',image=null,upload=null)=>run(
    "production_save_internal($1,'press',$2,$3,'internal',$4,null,$5)",[oid,idx,image,image?'gallery':null,upload],who)
  const inspect=(oid,idx,uid=null,actor='owner')=>run('production_private_photo($1,$2,$3)',[oid,idx,uid],actor)
  return {...ctx,enable,save,inspect}
}

test('default private, opt-in, immutable checkout replay and pre-existing links',async t=>{
  const {install,checkout,track,link,start,run,save}=await prepare(t)
  const old=await checkout(811,request)
  const token=await link(old.result)
  await start(old.result.id,'press')
  const before=await track(token)
  await install('030_production_sharing')
  assert.deepEqual(await checkout(811,request),old)
  assert.equal(await link(old.result),token)
  assert.deepEqual(await track(token),before)
  assert.equal(await track(token,0),jpeg)
  for (const [i,v] of [undefined,false,true].entries()) {
    const req={...request,shareProgress:v}
    const r=(await checkout(812+i,req)).result
    assert.equal(!!(await link(r)),!!v)
    const job=(await run('production_list($1)',[[r.id]]))[r.id]
    assert.equal(job.shared,!!v)
    assert.equal(job.token,await link(r))
    if(v) await assert.rejects(save(r.id,0))
    await assert.rejects(checkout(812+i,{...req,shareProgress:!v}))
  }
  for(const flag of ['true',null,1]) await assert.rejects(checkout(815,{...request,shareProgress:flag}))
})

test('private tasks can skip photos, keep assignment and designer stats, reject invalid access and stale writes',async t=>{
  const {install,checkout,track,link,run,save,enable}=await prepare(t)
  await install('030_production_sharing')
  const r=(await checkout(820,request)).result
  await assert.rejects(save(r.id,0,'foreign'))
  assert.equal((await save(r.id,0)).history[0].photo,false)
  await assert.rejects(save(r.id,0))
  const queue=await run('production_queue()',[],'foreign')
  assert.equal(queue.jobs[0].shared,false)
  assert.equal(queue.jobs[0].token,undefined)
  await assert.rejects(enable(r,1,'cashier'))
  await assert.rejects(enable(r,1,'foreign'))
  await assert.rejects(enable({...r,invoice_no:'bad'},1))
  await assert.rejects(enable(r,0))
  assert.equal(await save(r.id,1,'foreign'),true)
  assert.equal((await run('production_designers($1)',[r.book_id],'owner'))[0].completed,1)
  await assert.rejects(save(r.id,2,'foreign'))
  const on=await enable(r,2)
  assert.equal(on.shared,true)
  assert.equal((await enable(r,2)).token,on.token)
  assert.equal(await link(r),on.token)
  assert.equal((await track(on.token)).history.length,2)
  await assert.rejects(save(r.id,2))
  await assert.rejects(save(r.id,2,'cashier',jpeg))
})

test('late activation keeps past photos and notes private, including updates in the current stage',async t=>{
  const {db,install,checkout,track,run,save,enable,inspect,start}=await prepare(t)
  await install('030_production_sharing')
  const r=(await checkout(821,request)).result
  const oid=r.id, uid=id(944)
  await save(oid,0,'cashier',jpeg)
  await save(oid,1,'foreign',jpeg,uid)
  // Privacy must not depend on ordering timestamps or clock adjustments.
  await db.query("update pos_security.production_updates set uploaded_at=now()+interval '1 minute' where id=$1",[uid])
  assert.equal(await inspect(oid,0),jpeg)
  await assert.rejects(inspect(oid,0,null,'foreign'))
  const {token}=await enable(r,1)
  assert.equal(await inspect(oid,null,uid),jpeg)
  const first=await track(token)
  assert.equal(first.history[0].photo,false)
  assert.equal(JSON.stringify(first).includes('internal'),false)
  assert.deepEqual(first.updates,[])
  assert.equal(await track(token,0),null)
  assert.equal(await run('production_update_photo($1,$2)',[token,uid],'cashier','anon'),null)
  await assert.rejects(start(oid,'press',null,1))
  await run("production_add_update($1,'press',1,$2,'public','gallery',null,$3)",[oid,jpeg,id(945)],'foreign')
  assert.equal((await track(token)).updates.length,1)
  await start(oid,'press',jpeg,1)
  assert.equal(await track(token,1),jpeg)
})
