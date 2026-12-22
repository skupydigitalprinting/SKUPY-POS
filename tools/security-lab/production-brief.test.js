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
  return {...ctx,install,read,save,installReads:()=>ctx.install('033_design_brief_reads')}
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

test('only the assigned designer can acknowledge the current brief, without changing tracking or production',async t=>{
  const {db,install,installReads,checkout,read,save,start,run,link,track}=await prepare(t)
  await install()
  await installReads()
  const r=(await checkout(832,request)).result
  const {token}=await link(r)
  const overview=async()=> (await run('production_overview($1)',[[r.id]])).briefs[r.id].designRead
  const ack=(stamp,rev=1,actor='foreign',role='authenticated')=>run('production_ack_brief($1,$2,$3)',[r.id,rev,stamp],actor,role)
  assert.equal((await overview()).state,'waiting')
  await assert.rejects(ack((await overview()).assignedAt))
  await start(r.id,'jersey')
  const before=await track(token)
  const {assignedAt}=await overview()
  const queue=async()=> (await run('production_queue()',[],'foreign')).jobs[0].brief.designRead
  assert.equal((await queue()).state,'unread')
  assert.equal((await read(r.id,'foreign')).designRead.state,'unread')
  assert.equal((await read(r.id,'owner',1)).designRead.state,'unread')
  for(const actor of ['owner','cashier']) await assert.rejects(ack(assignedAt,1,actor))
  await assert.rejects(ack(assignedAt,1,'foreign','anon'))
  await assert.rejects(ack(null))
  await assert.rejects(run('(select count(*) from pos_security.design_brief_reads)'))
  const status=await ack(assignedAt)
  assert.equal(status.state,'read')
  assert.ok(status.name && Date.parse(status.at))
  assert.deepEqual(await ack(assignedAt),status)
  assert.deepEqual(await overview(),status)
  assert.deepEqual(await queue(),status)
  assert.deepEqual(await read(r.id,'cashier',1),{unchanged:true,designRead:status})
  assert.deepEqual(await track(token),before)
  assert.equal(await save(r.id,1,brief),1)
  assert.deepEqual(await overview(),status)
  await save(r.id,1,{po:'',note:'',photos:[jpeg]})
  await assert.rejects(ack(assignedAt),{code:'40001'})
  assert.equal((await overview()).state,'unread')
  await ack(assignedAt,2)
  await start(r.id,'jersey',jpeg,1)
  assert.equal((await overview()).state,'read')
  await assert.rejects(ack(assignedAt,2))
  await db.query("update pos_security.production_staff set division='Cetak' where admin_id=$1",[actors.foreign.admin])
  assert.equal((await read(r.id,'foreign')).designRead,undefined)
  await assert.rejects(ack(assignedAt,2))
  await save(r.id,2,{...brief,note:'later'})
  assert.equal((await overview()).state,'closed')
})

test('private work notifies only the active PIC for the latest unread version and resets on reassignment',async t=>{
  const {db,install,installReads,checkout,save,read,run}=await prepare(t)
  await install()
  await installReads()
  const first=actors.foreign.admin,second=actors.inactive.admin
  await db.exec(`update pos_security.user_access set active=true where admin_id='${second}';
    insert into admin_book_access(admin_id,book_id) select '${second}',book_id from admin_book_access where admin_id='${first}';
    insert into pos_security.production_staff values ('${second}','Desain')`)
  await run('pos_staff_login($1,$2,false)',[actors.inactive.auth,actors.inactive.session],'inactive','service_role')
  for(const actor of ['foreign','inactive']) await run("production_device($1,'enable')",[
    {endpoint:'https://fcm.googleapis.com/send/'+actor,keys:{auth:'a'.repeat(22),p256dh:'b'.repeat(87)}}],actor)
  const pending=async()=> (await db.query('select kind,admin_id,event_key from pos_security.push_pending')).rows
  const r=(await checkout(833,{...request,shareProgress:false,designerId:undefined,productionDeadline:undefined})).result
  await run("production_save_internal($1,'jersey',0,null,'',null,null,null)",[r.id])
  const state=async()=> (await read(r.id)).designRead
  assert.equal((await state()).state,'unassigned')
  assert.deepEqual(await pending(),[])
  const assign=(next,old)=>run('production_set_designer($1,$2,$3)',[r.id,next,old],'owner')
  await assign(first,null)
  const stamp=(await state()).assignedAt
  assert.deepEqual((await pending()).map(p=>[p.kind,p.admin_id]),[['brief',first]])
  await db.exec('insert into pos_security.push_deliveries(device_id,event_key,sent_at) select device_id,event_key,now() from pos_security.push_pending')
  assert.deepEqual(await pending(),[])
  await save(r.id,1,{...brief,note:'edit'})
  assert.equal((await pending())[0].kind,'brief')
  const ack=()=>run('production_ack_brief($1,2,$2)',[r.id,stamp],'foreign')
  await ack()
  assert.deepEqual(await pending(),[])
  await assign(second,first)
  await assert.rejects(ack())
  assert.equal((await state()).state,'unread')
  assert.deepEqual((await pending()).map(p=>p.admin_id),[second])
  await assign(first,second)
  await assert.rejects(ack(),{code:'40001'})
  assert.equal((await state()).state,'unread')
  await save(r.id,2,{po:'',note:'',photos:[]})
  assert.equal((await state()),null)
  assert.ok(!(await pending()).some(p=>p.kind==='brief'))
  await save(r.id,3,brief)
  await db.query('delete from auth.sessions where user_id=$1',[actors.foreign.auth])
  assert.deepEqual(await pending(),[])
})
