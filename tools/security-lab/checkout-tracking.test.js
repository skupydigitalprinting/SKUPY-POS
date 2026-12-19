import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {datesFixture, actorQuery, actors, book, customer, id, order} from './payment-dates-fixture.js'
import {change} from './invoice-lifecycle-fixture.js'

const jpeg = Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(400),Buffer.from('ffd9','hex')]).toString('base64')
const sale = {bookId:book, customerId:null, customerName:'Test', paid:80000, method:'cash',
  items:[{productId:id(990),name:'Jersey',price:80000,qty:1,unit:'pcs'}],
  discount:0,dueDate:null,notes:'',designerId:actors.foreign.admin,productionDeadline:'2027-09-01T13:00'}

async function setup(t) {
  const db = await datesFixture(t)
  const install = async name => db.exec(await readFile(new URL('../../supabase/security-stage2/'+name+'.sql',import.meta.url),'utf8'))
  await db.exec('alter table auth.sessions add column not_after timestamptz')
  for (const name of ['007_account_lifecycle','017_production','018_production_staff','019_production_assignments',
    '020_design_assignment','021_production_deadlines','022_production_push','024_staff_login','025_staff_pin_gate']) await install(name)
  await db.exec(`insert into products(id,name,price,stock,unit) values ('${id(990)}','Jersey',80000,0,'pcs');
    insert into admin_book_access(admin_id,book_id) values ('${actors.foreign.admin}','${book}');
    insert into pos_security.production_staff values ('${actors.foreign.admin}','Desain')`)
  const run = async (sql,args=[],actor='cashier',role='authenticated') =>
    (await actorQuery(db,'select '+sql+' as result',args,{actor,role}))[0].result
  for(const actor of ['cashier','foreign']) await run('pos_staff_login($1,$2,false)',
    [actors[actor].auth,actors[actor].session],actor,'service_role')
  const checkout = (n=815,body=sale)=>run('pos_checkout($1,$2)',[id(n),body])
  const link = (r,actor,role)=>run('production_invoice_link($1,$2,$3,$4,$5)',
    [r.id,r.invoice_no,r.customer_id,r.customer_phone||'',r.version],actor,role)
  const track = (token,step=null)=>run('production_track($1,$2)',[token,step],'cashier','anon')
  const start = (oid,mode,photo=jpeg,idx=0)=>run("production_step($1,$2,$3,$4,'')",[oid,mode,idx,photo])
  const migrate = ()=>install('026_checkout_tracking')
  return {db,migrate,checkout,link,track,start,run,install}
}

test('production photos record the verified uploader, source and shutter time only for the internal timeline',async t=>{
  const {db,migrate,checkout,link,track,run,install,start}=await setup(t)
  await migrate()
  const old=(await checkout(814)).result
  const oldToken=await link(old)
  await start(old.id,'press')
  const before=await track(oldToken)
  await install('027_production_camera')
  assert.deepEqual(await track(oldToken),before)
  assert.equal(await track(oldToken,0),jpeg)
  const order=(await checkout()).result
  const token=await link(order)
  const when=new Date(Date.now()-30000).toISOString()
  const submit=(n,source,time,who='cashier',role='authenticated',photo=jpeg)=>
    run('production_record_photo($1,$2,$3,$4,$5,$6,$7)',[order.id,'jersey',n,photo,'ok',source,time],who,role)
  for(const attempt of [
    ()=>submit(0,'camera',when,'cashier','anon'),()=>submit(0,'camera',when,'foreign'),
    ()=>submit(0,'gallery',when),()=>submit(0,'camera',null),()=>submit(0,'other',null),
    ()=>submit(0,'camera',when,'cashier','authenticated','bad'),
  ]) await assert.rejects(attempt())
  assert.equal(await track(token,0),null)
  const first=await submit(0,'camera',when)
  assert.equal(first.token,token)
  assert.equal(first.photos[0].source,'camera')
  assert.equal(new Date(first.photos[0].takenAt).toISOString(),when)
  assert.ok(first.photos[0].by)
  await assert.rejects(submit(0,'camera',when))
  await assert.rejects(submit(2,'gallery',null,'foreign'))
  assert.equal(await submit(1,'gallery',null,'foreign'),true)
  await assert.rejects(submit(1,'gallery',null,'foreign'))
  const overview=await run('production_overview($1)',[[order.id]])
  const job=overview.jobs[order.id]
  const names=(await db.query('select id,name from public.admins')).rows
  assert.equal(job.photos[1].by,names.find(a=>a.id===actors.foreign.admin).name)
  assert.equal(job.photos[0].by,names.find(a=>a.id===actors.cashier.admin).name)
  assert.equal(job.photos[1].source,'gallery')
  assert.equal(job.photos[1].takenAt,null)
  assert.equal(job.history.length,2)
  assert.deepEqual((await run('production_list($1)',[[order.id]],'foreign')), {})
  const publicJob=await track(token)
  assert.deepEqual(publicJob.history,job.history)
  assert.deepEqual(Object.keys(publicJob.history[1]).sort(),['at','note'])
  assert.equal(publicJob.photos,undefined)
  assert.equal(await track(token,1),jpeg)
  const records=(await db.query('select step,operator_id,uploaded_by from pos_security.production_photos where order_id=$1 order by step',[order.id])).rows
  assert.equal(records[0].operator_id,null)
  assert.equal(records[0].uploaded_by,actors.cashier.admin)
  assert.equal(records[1].operator_id,actors.foreign.admin)
  assert.equal(records[1].uploaded_by,actors.foreign.admin)
})

test('a committed sale has one waiting link, never a fabricated stage or premature assignment',async t=>{
  const {db,migrate,checkout,link,track,start,run}=await setup(t)
  await migrate()
  const receipt=await checkout()
  const r=receipt.result
  assert.doesNotMatch(JSON.stringify(receipt),/token|#track/)
  const token=await link(r)
  assert.match(token,/^[0-9a-f-]{36}$/)
  assert.notEqual(token,r.id)
  assert.deepEqual(await checkout(),receipt)
  assert.equal(await link(r,'owner'),token)
  const job=await track(token)
  assert.deepEqual([job.invoice,job.mode,job.history,job.total,job.paid],[r.invoice_no,null,[],80000,80000])
  assert.doesNotMatch(JSON.stringify(job),/token|designer|deadline|customer|cashier/i)
  assert.equal(await track(token,0),null)
  assert.deepEqual((await run('production_queue()',[],'foreign')).jobs,[])
  for (const attempt of [()=>start(r.id,'press',''),()=>start(r.id,'press',jpeg,1),()=>start(r.id,null),()=>start(r.id,'bad')])
    await assert.rejects(attempt())
  assert.deepEqual(await track(token),job)
  assert.equal((await start(r.id,'press')).token,token)
  assert.equal((await track(token)).mode,'press')
  assert.equal(await track(token,0),jpeg)
  assert.equal((await run('production_queue()',[],'foreign')).jobs.length,1)
  await assert.rejects(start(r.id,'jersey',jpeg,1))
  assert.equal(await link(r),token)
  const part=(await checkout(816,{...sale,customerId:customer,paid:25000,dueDate:'2027-09-01'})).result
  const second=await link(part)
  assert.notEqual(second,token)
  assert.equal((await track(second)).paid,25000)
  assert.equal((await start(part.id,'jersey')).token,second)
  await assert.rejects(checkout(817,{...sale,designerId:id(999)}))
  await run('pos_abandon_checkout($1,$2)',[id(818),book])
  assert.equal((await db.query('select count(*)::int n from pos_security.production')).rows[0].n,2)
})

test('existing tokens survive, access follows the sale and a stale preview cannot share the wrong link',async t=>{
  const {db,migrate,checkout,start,link,track}=await setup(t)
  const old=await start(order,'jersey')
  const r=(await db.query('select * from transactions where id=$1',[order])).rows[0]
  const previous=(await checkout()).result
  await migrate()
  assert.equal(await link(r),old.token)
  assert.equal(await link(previous),null)
  const started=await start(previous.id,'press')
  assert.equal(await link(previous),started.token)
  assert.equal(await track(old.token,0),jpeg)
  await assert.rejects(link(r,'foreign'),{code:'42501'})
  await assert.rejects(link(r,'cashier','anon'),{code:'42501'})
  for(const patch of [{customer_id:null},{invoice_no:'other'},{customer_phone:'0800'},{version:99}])
    await assert.rejects(link({...r,...patch}),{code:'42501'})
  await change(db,{kind:'cancel',payload:{reason:'Cancel'}})
  assert.equal(await track(old.token),null)
  await assert.rejects(link(r),{code:'42501'})
})

async function progressSetup(t) {
  const context=await setup(t)
  const {migrate,install,run,checkout,start,link}=context
  await migrate()
  await install('027_production_camera')
  const r=(await checkout()).result
  const token=await link(r)
  await start(r.id,'jersey')
  await install('028_production_updates')
  const post=({n=1,kind='jersey',step=1,photo=jpeg,note='proses',source='gallery',when=null,
    actor='foreign',role='authenticated',oid=r.id}={})=>
    run('production_add_update($1,$2,$3,$4,$5,$6,$7,$8)',[oid,kind,step,photo,note,source,when,id(9000+n)],actor,role)
  const getPhoto=(ticket,photoId)=>run('production_update_photo($1,$2)',[ticket,photoId],'foreign','anon')
  return {...context,post,getPhoto,r,token}
}

test('interim photos are repeatable, retry-safe, private to the ticket and never finish a design',async t=>{
  const {db,link,checkout,run,track,post,getPhoto,token,r}=await progressSetup(t)
  const other=await link((await checkout(823)).result)
  const designer=async()=> (await run('production_designers($1)',[book],'owner')).find(d=>d.id===actors.foreign.admin)
  const queue=()=>run('production_queue()',[],'foreign')
  const pending=async()=> (await db.query('select stage,kind,admin_id from pos_security.push_pending')).rows
  await run("production_device($1,'enable')",[{endpoint:'https://fcm.googleapis.com/send/test',
    keys:{auth:'a'.repeat(22),p256dh:'b'.repeat(87)}}],'foreign')
  const before=await track(token),report=await designer(),tasks=await queue(),push=await pending()
  assert.equal(push[0].stage,'Desain')
  assert.equal(before.history.length,1)
  const first=await post()
  assert.equal(first.length,1)
  assert.deepEqual(await post(),first)
  await assert.rejects(post({note:'changed'}))
  const when=new Date(Date.now()-60_000).toISOString()
  const secondPhoto=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(500),Buffer.from('ffd9','hex')]).toString('base64')
  const list=await post({n:2,note:'warna',source:'camera',when,photo:secondPhoto})
  assert.equal(list.length,2)
  assert.deepEqual(await queue(),tasks)
  assert.deepEqual(await designer(),report)
  assert.deepEqual(await pending(),push)
  assert.equal(await track(token,1),null)
  const job=await track(token)
  assert.deepEqual(job.history,before.history)
  assert.deepEqual(job.updates.map(x=>[x.step,x.note]),[[1,'proses'],[1,'warna']])
  for (const x of job.updates) assert.deepEqual(Object.keys(x).sort(),['at','id','note','step'])
  assert.equal(await getPhoto(token,list[0].id),jpeg)
  assert.equal(await getPhoto(token,list[1].id),secondPhoto)
  assert.equal(await getPhoto(other,list[0].id),null)
  const internal=await run('production_update_history($1)',[r.id])
  assert.ok(internal[1].by)
  assert.equal(new Date(internal[1].takenAt).toISOString(),when)
  assert.equal(internal[1].source,'camera')
  assert.equal(await run("production_record_photo($1,'jersey',1,$2,'final','gallery',null)",[r.id,jpeg],'foreign'),true)
  assert.equal((await designer()).completed,report.completed+1)
  assert.equal((await queue()).jobs.length,0)
  assert.deepEqual((await track(token)).updates,job.updates)
  assert.equal((await track(token)).history[1].note,'final')
  await assert.rejects(post({n:3}))
  await assert.rejects(post({n:3,step:2}))
  assert.equal((await post({n:3,step:2,actor:'cashier'})).length,3)
  await db.query('update pos_security.production set customer_id=$1 where order_id=$2',[customer,r.id])
  assert.equal(await track(token),null)
  assert.equal(await getPhoto(token,list[0].id),null)
  assert.deepEqual(await run('production_update_history($1)',[r.id]),[])
  await assert.rejects(post({n:4,step:2,actor:'cashier'}))
})

test('updates reject unassigned or stale access, raw table reads and malformed photos',async t=>{
  const {db,token,run,r,post,track,getPhoto}=await progressSetup(t)
  for (const bad of [{role:'anon'},{kind:'press'},{step:2},{step:0},{step:null},{photo:null},{photo:'bad'},
    {note:'x'.repeat(241)},{source:'other'},{source:'camera'},{when:new Date().toISOString()}])
    await assert.rejects(post(bad))
  await assert.rejects(run('production_update_history($1)',[r.id],'foreign','anon'))
  for (const role of ['anon','authenticated'])
    await assert.rejects(actorQuery(db,'select * from pos_security.production_updates',[],{role}))
  await db.query('delete from pos_security.design_assignments where order_id=$1',[r.id])
  await assert.rejects(post())
  assert.equal((await track(token)).updates.length,0)
  await post({actor:'cashier'})
  assert.deepEqual(await run('production_update_history($1)',[r.id],'foreign'),[])
  const photo=(await track(token)).updates[0]
  await run("pos_apply_invoice_change($1,$2,$3,'cancel',$4)",[id(875),r.id,r.version,{reason:'Cancel'}])
  assert.equal(await track(token),null)
  assert.equal(await getPhoto(token,photo.id),null)
})

test('all assigned divisions can post multiple updates through the last step on both routes',async t=>{
  const {db,token,r,checkout,link,run,start,track,post}=await progressSetup(t)
  const press=(await checkout(819)).result
  const pressTicket=await link(press)
  await start(press.id,'press')
  let n=10
  for(const [kind,oid,ticket,divisions] of [
    ['jersey',r.id,token,['Desain','Cetak','Press','Cutting + Jahit','Cutting + Jahit','Finishing','Selesai']],
    ['press',press.id,pressTicket,['Desain','Cetak','Press','Selesai']]
  ]){
    for(const [i,division] of divisions.entries()){
      await db.query('update pos_security.production_staff set division=$1 where admin_id=$2',[division,actors.foreign.admin])
      const step=i+1
      for(let j=0;j<2;j++) await post({n:n++,step,kind,oid})
      const job=await track(ticket)
      assert.equal(job.history.length,step)
      assert.equal(job.updates.length,step*2)
      assert.equal((await run('production_update_history($1)',[oid],'foreign')).length,2)
      await run("production_record_photo($1,$2,$3,$4,'ok','gallery',null)",[oid,kind,step,jpeg],'foreign')
    }
    await assert.rejects(post({n:n++,kind,oid,step:divisions.length+1,actor:'cashier'}))
    assert.equal((await track(ticket)).history.length,divisions.length+1)
  }
})
