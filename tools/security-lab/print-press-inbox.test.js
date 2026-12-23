import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, sale, jpeg } from './checkout-tracking-fixture.js'
import { actors, book, id } from './payment-dates-fixture.js'
import { invoiceLink, invoiceMessage } from '../../src/utils/invoiceShare.js'

const request={...sale,productionMode:'press',shareProgress:true,productionDeadline:undefined,
  productionBrief:{po:'Private PO',note:'Internal note',photos:[jpeg]}}

async function prepare(t) {
  const ctx=await setup(t)
  await ctx.migrate()
  for (const name of ['027_production_camera','028_production_updates','029_production_mode',
    '030_production_sharing','032_production_briefs','033_design_brief_reads']) await ctx.install(name)
  const installInbox=()=>ctx.install('034_print_press_inbox')
  const queue=async (actor='foreign')=>(await ctx.run('production_queue()',[],actor)).jobs
  const read=(oid,actor='foreign')=>ctx.run('production_read_brief($1)',[oid],actor)
  const pending=async()=> (await ctx.db.query('select admin_id,kind,event_key from pos_security.push_pending')).rows
  const subscribe=actor=>ctx.run("production_device($1,'enable')",[
    {endpoint:'https://fcm.googleapis.com/send/'+actor,keys:{auth:'a'.repeat(22),p256dh:'b'.repeat(87)}}],actor)
  return {...ctx,installInbox,queue,read,pending,subscribe}
}

test('shared Print Press appears on assignment, supports instructions and real invoice link before any Order photo',async t=>{
  const {db,checkout,run,queue,start,track,link,read,pending,subscribe,installInbox}=await prepare(t)
  const r=(await checkout(864,request)).result
  const token=await link(r)
  const before=await track(token)
  assert.deepEqual(await queue(),[])
  await installInbox()
  await subscribe('foreign')
  const client={rpc:async (name,args)=>({data:await run(name+'($1,$2,$3,$4,$5)',Object.values(args))})}
  const invoice={id:r.id,invoiceNo:r.invoice_no,customerId:r.customer_id,version:r.version,total:r.total}
  const url=await invoiceLink(client,invoice,'https://pos.skupy.id')
  assert.equal(url,'https://pos.skupy.id/#track/'+token)
  assert.ok(invoiceMessage(invoice,url).includes(url))
  assert.deepEqual((await queue()).map(j=>[j.id,j.history.length,j.shared]),[[r.id,0,true]])
  const job=(await queue())[0]
  assert.equal(job.token,undefined)
  assert.equal(job.brief.designRead.state,'unread')
  assert.equal(job.brief.photoCount,1)
  assert.ok(!JSON.stringify(job).includes(jpeg))
  const info=await read(r.id)
  assert.deepEqual(info.brief,request.productionBrief)
  assert.deepEqual((await pending()).map(p=>[p.kind,p.admin_id]),[['brief',actors.foreign.admin]])
  await assert.rejects(run("production_record_photo($1,'press',0,$2,'','gallery',null)",[r.id,jpeg],'foreign'))
  await assert.rejects(run("production_finish($1,'press',1,$2,'')",[r.id,jpeg],'foreign'))
  await assert.rejects(run("production_add_update($1,'press',1,$2,'','gallery',null,$3)",[r.id,jpeg,id(971)],'foreign'))
  const receipt=await run('production_ack_brief($1,1,$2)',[r.id,info.designRead.assignedAt],'foreign')
  assert.equal(receipt.state,'read')
  assert.deepEqual(await pending(),[])
  assert.deepEqual(await track(token),before)
  assert.equal(await track(token,0),null)
  assert.doesNotMatch(JSON.stringify(before),/Internal note|Private PO|designRead/)
  await start(r.id,'press')
  assert.deepEqual((await queue()).map(j=>j.history.length),[1])
  assert.deepEqual((await read(r.id)).designRead,receipt)
  assert.deepEqual(await pending(),[])
  await run("production_record_photo($1,'press',1,$2,'','gallery',null)",[r.id,jpeg],'foreign')
  assert.deepEqual(await queue(),[])
  await assert.rejects(read(r.id))
  assert.equal((await track(token)).history.length,2)
  assert.equal((await db.query('select count(*)::int n from pos_security.production_photos where order_id=$1',[r.id])).rows[0].n,2)
})

test('private Print Press stays private, reassignment and revocation restrict preview, no other stages open',async t=>{
  const {db,checkout,run,queue,link,read,pending,subscribe,installInbox}=await prepare(t)
  await installInbox()
  const first=actors.foreign.admin,second=actors.inactive.admin
  await db.exec(`update pos_security.user_access set active=true where admin_id='${second}';
    insert into admin_book_access(admin_id,book_id) values ('${second}','${book}');
    insert into pos_security.production_staff values ('${second}','Desain')`)
  await run('pos_staff_login($1,$2,false)',[actors.inactive.auth,actors.inactive.session],'inactive','service_role')
  for(const actor of ['foreign','inactive']) await subscribe(actor)
  await checkout(865,{...request,designerId:undefined})
  await checkout(866,{...request,productionMode:'jersey'})
  assert.deepEqual(await queue(),[])
  const r=(await checkout(867,{...request,shareProgress:false})).result
  assert.equal(await link(r),null)
  assert.deepEqual((await queue()).map(j=>[j.id,j.shared]),[[r.id,false]])
  await assert.rejects(run("production_save_internal($1,'press',0,null,'',null,null,null)",[r.id],'foreign'))
  await assert.rejects(run('(select count(*) from pos_security.production_inbox)'))
  assert.deepEqual(await queue('inactive'),[])
  await assert.rejects(read(r.id,'inactive'))
  await run('production_set_designer($1,$2,$3)',[r.id,second,first],'owner')
  assert.deepEqual(await queue(),[])
  await assert.rejects(read(r.id))
  assert.deepEqual((await queue('inactive')).map(j=>j.id),[r.id])
  assert.deepEqual((await pending()).map(p=>p.admin_id),[second])
  await db.query('delete from admin_book_access where admin_id=$1',[second])
  assert.deepEqual(await queue('inactive'),[])
  await assert.rejects(read(r.id,'inactive'))
  assert.deepEqual(await pending(),[])
})
