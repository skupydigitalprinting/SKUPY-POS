import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { datesFixture, actorQuery, actors, book, id, order } from './payment-dates-fixture.js'
import { change } from './invoice-lifecycle-fixture.js'

const first = actors.foreign.admin, second = actors.inactive.admin
const photo = Buffer.concat([Buffer.from('ffd8ff','hex'), Buffer.alloc(400), Buffer.from('ffd9','hex')]).toString('base64')
const draft = { bookId: book, customerId: null, customerName: 'Test', paid: 200000, method: 'cash',
  items: [{ productId: id(990), name: 'Test', price: 100000, qty: 2, unit: 'pcs' }],
  discount: 0, dueDate: null, notes: '' }

async function setup(t) {
  const db = await datesFixture(t)
  const install = async name => db.exec(await readFile(new URL('../../supabase/security-stage2/'+name+'.sql',import.meta.url),'utf8'))
  for (const name of ['017_production','018_production_staff','019_production_assignments']) await install(name)
  await db.exec(`insert into products(id,name,price,stock,unit) values ('${id(990)}','Test',100000,0,'pcs');
    update pos_security.user_access set active=true where admin_id='${second}';
    insert into admin_book_access(admin_id,book_id) values ('${first}','${book}'), ('${second}','${book}');
    insert into pos_security.production_staff values ('${first}','Desain'),('${second}','Desain');`)
  const run = async (actor,sql,args=[]) => (await actorQuery(db,'select '+sql+' as result',args,{actor}))[0].result
  const checkout = (designerId,op=id(820)) => run('cashier','pos_checkout($1,$2)',[op,{...draft,designerId}])
  const start = (oid,step=0) => run('cashier',"production_step($1,'jersey',$2,$3,'')",[oid,step,photo])
  const finish = (actor,oid,step=1) => run(actor,"production_finish($1,'jersey',$2,$3,'')",[oid,step,photo])
  const jobs = async actor => (await run(actor,'production_queue()')).jobs.map(j=>j.id)
  const designers = (actor='owner',target=book) => run(actor,'production_designers($1)',[target])
  const assign = (oid,designer,prev=null,actor='owner') => run(actor,'production_set_designer($1,$2,$3)',[oid,designer,prev])
  const overview = (oid,actor='cashier') => run(actor,'production_overview($1)',[[oid]])
  const migrate = () => install('020_design_assignment')
  return {db,checkout,start,finish,jobs,designers,assign,overview,run,migrate}
}

test('checkout binds the chosen designer and only their queue can finish the design', async t => {
  const f = await setup(t)
  await f.migrate()
  const result = await f.checkout(first)
  const oid = result.result.id
  assert.equal(result.request.designerId,first)
  assert.equal((await f.overview(oid)).designers[oid].id,first)
  assert.deepEqual(await f.jobs('foreign'),[])
  const started = await f.start(oid)
  assert.deepEqual(await f.jobs('foreign'),[oid])
  assert.deepEqual(await f.jobs('inactive'),[])
  await assert.rejects(f.finish('inactive',oid))
  await assert.rejects(f.assign(oid,second,first,'foreign'))
  await f.assign(oid,second,first)
  await assert.rejects(f.assign(oid,first,first))
  assert.deepEqual(await f.checkout(first),result)
  await assert.rejects(f.checkout(second))
  assert.deepEqual(await f.jobs('foreign'),[])
  await assert.rejects(f.finish('foreign',oid))
  assert.deepEqual(await f.jobs('inactive'),[oid])
  const current = (await f.designers()).find(d=>d.id===second)
  assert.equal(current.open,1)
  assert.equal(current.completed,0)
  await f.finish('inactive',oid)
  await assert.rejects(f.finish('inactive',oid))
  await assert.rejects(f.assign(oid,first,second))
  const done = (await f.designers()).find(d=>d.id===second)
  assert.deepEqual([done.open,done.today,done.month,done.completed],[0,1,1,1])
  const [track] = await actorQuery(f.db,'select production_track($1) as job',[started.token],{role:'anon'})
  assert.doesNotMatch(JSON.stringify(track.job),/designer|inactive|foreign|operator/i)
  await f.run('owner',"production_team($1,'Cetak')",[first])
  assert.deepEqual(await f.jobs('foreign'),[oid])
  await f.finish('foreign',oid,2)
  assert.equal((await f.designers()).find(d=>d.id===second).completed,1)
})

test('untagged sales stay valid, invalid or wrong-book designers roll back and workers cannot see the directory',async t=>{
  const f=await setup(t)
  await f.migrate()
  await f.db.query('delete from admin_book_access where admin_id=$1',[first])
  assert.deepEqual((await f.designers('cashier')).map(d=>d.id),[second])
  assert.equal((await f.designers('cashier'))[0].completed,undefined)
  await assert.rejects(f.designers('foreign'))
  await assert.rejects(f.designers('cashier',id(876)))
  await assert.rejects(f.designers('cashier',null))
  await assert.rejects(actorQuery(f.db,'select production_designers($1)',[book],{role:'anon'}))
  for (const bad of [first,actors.owner.admin,actors.cashier.admin,id(999)]) await assert.rejects(f.checkout(bad))
  assert.equal((await f.db.query('select count(*)::int n from transactions')).rows[0].n,1)
  const plain = await f.checkout()
  assert.deepEqual(plain.request,draft)
  await f.start(plain.result.id)
  assert.deepEqual(await f.jobs('inactive'),[])
  await f.assign(plain.result.id, second, null,'cashier')
  assert.deepEqual(await f.jobs('inactive'),[plain.result.id])
  await f.start(plain.result.id,1)
  assert.equal((await f.designers('owner',null))[0].completed,1)
})

test('the recap preserves prior designer uploads and ignores later stage photos and cancelled orders', async t=>{
  const f=await setup(t)
  await f.start(order)
  await f.finish('foreign',order)
  await f.db.query("update pos_security.production set history=jsonb_set(history,'{1,at}',to_jsonb('2020-01-01T00:00:00Z'::text))")
  await f.migrate()
  const done=(await f.designers()).find(d=>d.id===first)
  assert.deepEqual([done.today,done.month,done.completed],[0,0,1])
  assert.equal((await f.overview(order)).designers[order].id,first)
  assert.deepEqual((await f.overview(order,'inactive')).designers,{})
  await change(f.db,{ kind:'cancel', payload:{reason:'Cancelled'} })
  assert.equal((await f.designers()).find(d=>d.id===first).completed,0)
})

test('a cashier on the same book cannot change another cashier’s assignment, and an inactive designer cannot take new work', async t=>{
  const f=await setup(t)
  await f.migrate()
  await f.run('owner','production_team($1,null)',[second])
  const receipt=await f.checkout(first)
  const oid=receipt.result.id
  assert.deepEqual((await f.overview(oid,'inactive')).designers,{})
  await assert.rejects(f.assign(oid,first,first,'inactive'),{code:'42501'})
  await f.db.query('update pos_security.user_access set active=false where admin_id=$1',[first])
  await assert.rejects(f.checkout(first,id(823)),{code:'22023'})
  assert.deepEqual(await f.checkout(first),receipt)
  assert.equal((await f.designers('owner')).find(p=>p.id===first).eligible,false)
})
