import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('production requires photos in order and isolates tracking links', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`create role anon; create role authenticated; create schema pos_security;
    create table public.transactions(id uuid primary key, customer_id uuid, cashier_id uuid, book_id uuid,
      invoice_no text,total numeric,paid numeric,deleted_at timestamptz,status text,order_status text);
    create table public.settings(id int,phone text,name text);
    create table pos_security.invoice_states(order_id uuid,state text);
    create function pos_security.business_manager() returns boolean language sql as 'select true';
    create function pos_security.business_book(uuid) returns boolean language sql as 'select true';
    create function pos_security.business_admin_id() returns uuid language sql as 'select null::uuid';`)
  await db.exec(await readFile(new URL('../../supabase/security-stage2/017_production.sql',import.meta.url),'utf8'))
  const jpeg = Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(400),Buffer.from('ffd9','hex')]).toString('base64')
  for (const [mode,n] of [['press',5],['jersey',8]]) {
    const id = crypto.randomUUID()
    await db.query('insert into transactions(id) values($1)',[id])
    const save = (i,photo=jpeg) => db.query("select production_step($1,$2,$3,$4,'') as job",[id,mode,i,photo])
    await db.exec('set role authenticated')
    await assert.rejects(save(0,''))
    await assert.rejects(save(1))
    for(let i=0;i<n;i++) assert.equal((await save(i)).rows[0].job.history.length,i+1)
    await assert.rejects(save(n))
    await assert.rejects(save(0))
    const token=(await db.query('select production_list(array[$1::uuid]) as jobs',[id])).rows[0].jobs[id].token
    await db.exec('set role anon')
    await assert.rejects(save(0))
    await assert.rejects(db.query('select production_list(array[]::uuid[])'))
    const track=async (key,i=null)=>(await db.query('select production_track($1,$2) as result',[key,i])).rows[0].result
    assert.equal(await track(crypto.randomUUID()),null)
    assert.equal(await track(token,0),jpeg)
    assert.equal((await track(token)).history.length,n)
    await db.exec('reset role')
    await db.query("update transactions set order_status='dibatalkan' where id=$1",[id])
    assert.equal(await track(token),null)
  }
})

test('worker profiles isolate POS, books, steps, public links and money', async t => {
  const db = new PGlite()
  t.after(()=>db.close())
  await db.exec(`create role anon; create role authenticated; create schema pos_security;
    create table public.transactions(id uuid primary key, customer_id uuid, cashier_id uuid, book_id uuid,
      invoice_no text,total numeric,paid numeric,deleted_at timestamptz,status text,order_status text,customer text,items jsonb);
    create table public.settings(id int,phone text,name text);
    create table pos_security.invoice_states(order_id uuid,state text);
    create table public.admins(id uuid primary key,name text,username text);
    create table pos_security.user_access(admin_id uuid unique,role text,active boolean);
    create table public.books(id uuid,is_active boolean,deleted_at timestamptz);
    create table public.admin_book_access(admin_id uuid,book_id uuid);
    create function public.pos_current_profile() returns table(id uuid,username text,name text,role text,auth_user_id uuid)
      language sql as $$select admin_id,'test','test',role,admin_id from pos_security.user_access where active and admin_id=current_setting('test.actor')::uuid$$;
    create function pos_security.business_owner() returns boolean language sql as $$select exists(select from public.pos_current_profile() where role='owner')$$;
    create function pos_security.business_manager() returns boolean language sql as 'select pos_security.business_owner()';
    create function pos_security.business_book(uuid) returns boolean language sql as 'select true';
    create function pos_security.business_admin_id() returns uuid language sql as 'select id from public.pos_current_profile()';`)
  for (const file of ['017_production','018_production_staff','019_production_assignments'])
    await db.exec(await readFile(new URL('../../supabase/security-stage2/'+file+'.sql',import.meta.url),'utf8'))
  const [owner,worker,book,id]=Array.from({length:4},()=>crypto.randomUUID())
  await db.exec(`insert into admins values('${worker}','Andi','andi');
    insert into pos_security.user_access values('${owner}','owner',true),('${worker}','staff',true);
    insert into books values('${book}',true,null);
    insert into transactions(id,book_id,total,items) values('${id}','${book}',90000,'[{"name":"Kaos","qty":2,"price":45000}]');
    set role authenticated; set test.actor='${owner}'`)
  const jpeg=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(400),Buffer.from('ffd9','hex')]).toString('base64')
  const assign=division=>db.query('select production_team($1,$2)',[worker,division])
  const finish=(idx,photo=jpeg)=>db.query("select production_finish($1,'press',$2,$3,'')",[id,idx,photo])
  const queue=async()=> (await db.query('select production_queue() as q')).rows[0].q
  await assign('Desain')
  await db.query("select production_step($1,'press',0,$2,'')",[id,jpeg])
  await db.exec(`set test.actor='${worker}'`)
  assert.equal((await db.query('select * from pos_current_profile()')).rows.length,0)
  await assert.rejects(assign('Cetak'))
  assert.equal((await queue()).jobs.length,0)
  await assert.rejects(finish(1))
  await db.exec(`reset role; insert into admin_book_access values('${worker}','${book}'); set role authenticated`)
  const q=await queue()
  assert.equal(q.jobs.length,1)
  assert.doesNotMatch(JSON.stringify(q),/price|paid|total|token|45000/)
  await assert.rejects(finish(2))
  await assert.rejects(finish(1,''))
  await finish(1)
  await assert.rejects(finish(1))
  await assert.rejects(finish(2))
  assert.equal((await queue()).jobs.length,0)
  for(const [idx,division] of [[2,'Cetak'],[3,'Press']]) {
    await db.exec(`set test.actor='${owner}'`)
    await assign(division)
    await db.exec(`set test.actor='${worker}'`)
    assert.equal((await queue()).jobs.length,1)
    await finish(idx)
  }
  assert.equal((await queue()).jobs.length,0)
  await db.exec(`set test.actor='${owner}'`)
  await db.query("select production_step($1,'press',4,$2,'')",[id,jpeg])
  await assign(null)
  await db.exec(`set test.actor='${worker}'`)
  assert.equal((await db.query('select * from pos_current_profile()')).rows.length,1)
  assert.equal(await queue(),null)
})

import { datesFixture, actorQuery, order, actors } from './payment-dates-fixture.js'

test('rollout on the POS schema preserves existing policy dependencies and staff access until assigned', async t => {
  const db = await datesFixture(t)
  await db.exec(`create schema storage;
    create table storage.objects(name text,bucket_id text);
    create table storage.buckets(id text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    insert into storage.buckets(id) values ('products'),('logos'),('invoices');
    insert into storage.objects values ('icon.png','products');`)
  const install = async file => {
    try {await db.exec(await readFile(new URL('../../supabase/security-stage2/'+file+'.sql',import.meta.url),'utf8'))}
    catch(e){delete e.query; throw e}
  }
  await install('008_storage_access')
  const read = sql => actorQuery(db,sql)
  const store = 'select * from storage.objects'
  const sales = 'select id from public.transactions'
  const before = await read(store)
  assert.equal(before.length,1)
  await install('017_production')
  await install('018_production_staff')
  await install('019_production_assignments')
  assert.deepEqual(await read(store),before)
  assert.equal((await read(sales)).length,1)
  const assign = division => actorQuery(db,'select production_team($1,$2)',[actors.cashier.admin,division],{actor:'owner'})
  const jpeg=Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(500),Buffer.from('ffd9','hex')]).toString('base64')
  const save = step => actorQuery(db,"select production_step($1,'jersey',$2,$3,'') as result",[order,step,jpeg])
  const [{result}] = await save(0)
  await assign('Desain')
  assert.deepEqual(await read(store),[])
  assert.deepEqual(await read(sales),[])
  await assert.rejects(read('select * from pos_security.pos_current_profile()'))
  assert.equal((await read('select * from production_profile()'))[0].division,'Desain')
  await assert.rejects(save(1))
  const [{q}] = await read('select production_queue() q')
  assert.equal(q.jobs[0].id,order)
  await actorQuery(db,"select production_finish($1,'jersey',1,$2,'')",[order,jpeg])
  const [{link}] = await actorQuery(db,'select production_track($1) link',[result.token],{role:'anon'})
  assert.equal(link.history.length,2)
  assert.equal(link.total,500000)
  await assign(null)
  assert.deepEqual(await read(store),before)
  assert.equal((await read(sales)).length,1)
})

for (const mode of ['jersey','press']) {
  test(mode+' routes only the two sewing steps to a joint worker and the last photo to Selesai', async t => {
    const db = await datesFixture(t)
    for (const name of ['017_production','018_production_staff','019_production_assignments'])
      await db.exec(await readFile(new URL('../../supabase/security-stage2/'+name+'.sql',import.meta.url),'utf8'))
    const jpeg = Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(500),Buffer.from('ffd9','hex')]).toString('base64')
    const assign = division => actorQuery(db,'select production_team($1,$2)',[actors.cashier.admin,division],{actor:'owner'})
    const step = idx => actorQuery(db,"select production_step($1,$2,$3,$4,'')",[order,mode,idx,jpeg],{actor:'owner'})
    const finish = (idx,photo=jpeg) => actorQuery(db,"select production_finish($1,$2,$3,$4,'')",[order,mode,idx,photo])
    const jobs = async () => (await actorQuery(db,'select production_queue() q'))[0].q.jobs.map(j=>j.history.length)
    for (const idx of [0,1,2]) await step(idx)
    await assert.rejects(assign('Order'))
    await assign('Cutting + Jahit')
    assert.deepEqual(await actorQuery(db,'select * from pos_current_profile()'),[])
    assert.deepEqual(await jobs(),[])
    await assert.rejects(finish(3))
    await step(3)
    if (mode==='jersey') {
      assert.deepEqual(await jobs(),[4])
      await assert.rejects(finish(5))
      await finish(4)
      assert.deepEqual(await jobs(),[5])
      await assert.rejects(finish(4))
      await finish(5)
      assert.deepEqual(await jobs(),[])
      await assert.rejects(finish(6))
      await assign('Selesai')
      assert.deepEqual(await jobs(),[])
      await assert.rejects(finish(6))
      await step(6)
    } else {
      assert.deepEqual(await jobs(),[])
      await assert.rejects(finish(4))
      await assign('Selesai')
    }
    const last = mode==='jersey'?7:4
    assert.deepEqual(await actorQuery(db,'select * from public.transactions'),[])
    assert.deepEqual(await jobs(),[last])
    await assert.rejects(finish(last,''))
    await finish(last)
    assert.deepEqual(await jobs(),[])
    await assert.rejects(finish(last))
    const [row] = (await db.query('select operator_id from pos_security.production_photos where order_id=$1 and step=$2',[order,last])).rows
    assert.equal(row.operator_id,actors.cashier.admin)
  })
}
