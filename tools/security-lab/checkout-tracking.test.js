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
  return {db,migrate,checkout,link,track,start,run}
}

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
