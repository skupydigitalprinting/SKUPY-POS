import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { datesFixture, actorQuery, actors, book, id, order } from './payment-dates-fixture.js'
import { change } from './invoice-lifecycle-fixture.js'

const first = actors.foreign.admin, second = actors.inactive.admin
const photo = Buffer.concat([Buffer.from('ffd8ff','hex'), Buffer.alloc(400), Buffer.from('ffd9','hex')]).toString('base64')
const draft = { bookId: book, customerId: null, customerName: 'Test', paid: 200000, method: 'cash',
  items: [{ productId: id(990), name: 'Test', price: 100000, qty: 2, unit: 'pcs' }],
  discount: 0, dueDate: null, notes: '',designerId:first }
const sub = actor=>({endpoint:'https://fcm.googleapis.com/send/'+actor,keys:{auth:'a'.repeat(22),p256dh:'b'.repeat(87)}})

async function setup(t) {
  const db = await datesFixture(t)
  await db.exec('alter table auth.sessions add column not_after timestamptz')
  for (const name of ['017_production','018_production_staff','019_production_assignments',
    '020_design_assignment','021_production_deadlines','022_production_push']) {
    await db.exec(await readFile(new URL('../../supabase/security-stage2/'+name+'.sql',import.meta.url),'utf8'))
  }
  await db.exec(`insert into products(id,name,price,stock,unit) values ('${id(990)}','Test',100000,0,'pcs');
    update pos_security.user_access set active=true where admin_id='${second}';
    insert into admin_book_access(admin_id,book_id) values ('${first}','${book}'), ('${second}','${book}');
    insert into pos_security.production_staff values ('${first}','Desain'),('${second}','Desain');`)
  const run = async (actor,sql,args=[]) => (await actorQuery(db,'select '+sql+' as result',args,{actor}))[0].result
  const checkout = (productionDeadline,op=id(820)) => run('cashier','pos_checkout($1,$2)',[op,{...draft,productionDeadline}])
  const step = (oid,idx=0,mode='jersey') => run('cashier',"production_step($1,$2,$3,$4,'')",[oid,mode,idx,photo])
  const edit=(oid,date,prev=null,actor='owner')=>run(actor,'production_set_deadline($1,$2,$3)',[oid,date,prev])
  const devices=(actor,action='enable',value=sub(actor))=>run(actor,'production_device($1,$2)',[value,action])
  const pending=async()=> (await db.query('select stage,kind,admin_id from pos_security.push_pending order by stage')).rows
  return {db,run,checkout,step,edit,devices,pending}
}
test('atomic checkout, scoped edits, stale writes, queue ordering, tracking privacy and completed jobs',async t=>{
  const {db,run,checkout,step,edit}=await setup(t)
  const date='2027-04-03T11:00'
  const overview=async (oid,actor='cashier')=>(await run(actor,'production_overview($1)',[[oid]])).deadlines
  for (const bad of ['2027-02-29T10:00','2027-01-10T24:12','bad']) await assert.rejects(checkout(bad),{code:'22023'})
  const receipt=await checkout(date)
  const oid=receipt.result.id
  assert.equal((await overview(oid))[oid],date)
  assert.deepEqual(await overview(oid,'foreign'),{})
  await assert.rejects(edit(oid,null,date,'foreign'))
  await assert.rejects(edit(oid,null,null),{code:'40001'})
  const other=(await checkout(undefined,id(821))).result.id
  await step(other)
  const {token}=await step(oid,0,'press')
  const jobs=(await run('foreign','production_queue()')).jobs
  assert.deepEqual(jobs.map(j=>j.id),[oid,other])
  assert.equal(jobs[0].deadline,date)
  const [track]=await actorQuery(db,'select production_track($1) as job',[token],{role:'anon'})
  assert.doesNotMatch(JSON.stringify(track.job),/deadline|2027-04-03/i)
  await edit(oid,null,date)
  assert.deepEqual(await checkout(date),receipt)
  assert.deepEqual(await overview(oid),{})
  for(let i=1;i<=4;i++)await step(oid,i,'press')
  await assert.rejects(edit(oid,date))
})

test('assigned devices only, session/permission revocation, new stages and cancellation',async t=>{
  const {db,run,step,devices,pending}=await setup(t)
  await assert.rejects(devices('owner'))
  await assert.rejects(devices('foreign','enable',{...sub('test'),endpoint:'https://random.com/xyz'}))
  for(const actor of ['foreign','inactive'])await devices(actor)
  await run('owner','production_set_designer($1,$2,null)',[order,first])
  assert.deepEqual(await pending(),[])
  await step(order)
  assert.deepEqual(await pending(),[{stage:'Desain',kind:'new',admin_id:first}])
  await run('owner','production_set_designer($1,$2,$3)',[order,second,first])
  assert.deepEqual(await pending(),[{stage:'Desain',kind:'new',admin_id:second}])
  await step(order,1)
  assert.deepEqual(await pending(),[])
  await run('owner',"production_team($1,'Cetak')",[first])
  assert.equal((await pending())[0].stage,'Cetak')
  await db.query('delete from auth.sessions where user_id=$1',[actors.foreign.auth])
  assert.deepEqual(await pending(),[])
  await run('owner',"production_team($1,'Cetak')",[second])
  assert.equal((await pending()).length,1)
  await change(db,{kind:'cancel',payload:{reason:'Cancel'}})
  assert.deepEqual(await pending(),[])
})

test('single use claims, leases, delivery receipts, reminders and expired devices',async t=>{
  const {db,run,step,devices,pending,edit}=await setup(t)
  await devices('foreign')
  await run('owner',"production_team($1,'Cutting + Jahit')",[first])
  for(let i=0;i<=3;i++) await step(order,i)
  const ticket=id(555)
  const claim=async()=>(await db.query('select production_push_claim($1) x',[ticket])).rows[0].x
  const dispatch=async()=>{
    await db.query('insert into pos_security.push_tickets(ticket) values($1)',[ticket])
    return claim()
  }
  const ack=async (job,status)=>db.query('select production_push_ack($1)',[JSON.stringify([{id:job.id,attempt:job.attempt,status}])])
  await assert.rejects(run('foreign','production_push_claim($1)',[ticket]))
  await assert.rejects(run('foreign','production_push_keys()'))
  assert.equal(await claim(),null)
  const [job]=await dispatch()
  assert.equal(job.stage,'Cutting')
  assert.equal(job.subscription.endpoint,sub('foreign').endpoint)
  assert.equal(await claim(),null)
  assert.deepEqual(await dispatch(),[])
  await ack(job,'sent')
  assert.deepEqual(await pending(),[])
  await step(order,4)
  assert.equal((await pending())[0].stage,'Jahit')
  let prev=null
  for(const [minutes,kind] of [[1400,'day'],[100,'soon'],[-1,'late']]) {
    const next=new Date(Date.now()+(minutes+420)*60000).toISOString().slice(0,16)
    await edit(order,next,prev)
    prev=next
    const [item]=await dispatch()
    assert.equal(item.kind,kind)
    await ack(item,kind==='late'?'expired':'sent')
    assert.deepEqual(await pending(),[])
  }
  assert.equal((await db.query('select * from pos_security.push_devices')).rows.length,0)
})

test('only the owner sees registered employees, no endpoint details, disabled or stale registrations',async t=>{
  const {db,run,devices,pending}=await setup(t)
  const coverage=(actor='owner')=>run(actor,'production_push_coverage()')
  await devices('foreign')
  await assert.rejects(coverage('cashier'))
  await assert.rejects(coverage('foreign'))
  assert.deepEqual(await coverage(),[first])
  assert.equal(await devices('foreign','status'),true)
  assert.equal(await devices('foreign','test'),true)
  assert.equal(await devices('foreign','test'),false)
  assert.deepEqual(await pending(),[{stage:'Desain',kind:'test',admin_id:first}])
  await devices('foreign','disable')
  assert.deepEqual(await coverage(),[])
  await devices('inactive')
  await db.query("update auth.sessions set not_after=now()-interval '1 hour' where user_id=$1",[actors.inactive.auth])
  assert.deepEqual(await coverage(),[])
})

test('service keys are private and cannot be overwritten by a racing initializer',async t=>{
  const {db}=await setup(t)
  const keys={publicKey:'a'.repeat(87),privateKey:'k'.repeat(43)}
  for(const role of ['anon','authenticated']) {
    await assert.rejects(actorQuery(db,'select production_push_keys($1)',[keys],{role}))
    await assert.rejects(actorQuery(db,'select * from pos_security.push_devices',[],{role}))
  }
  for(const key of [keys,{...keys,publicKey:'x'.repeat(87)}]){
    const [row]=await actorQuery(db,'select production_push_keys($1) k',[key],{role:'service_role'})
    assert.deepEqual(row.k,keys)
  }
})
