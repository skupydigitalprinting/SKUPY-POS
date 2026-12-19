import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { datesFixture, actorQuery, actors, id } from './payment-dates-fixture.js'

const read=name=>readFile(new URL('../../supabase/security-stage2/'+name+'.sql',import.meta.url),'utf8')
async function setup(t) {
  const db=await datesFixture(t)
  await db.exec('alter table auth.sessions add column not_after timestamptz')
  for(const name of ['007_account_lifecycle','017_production','018_production_staff','019_production_assignments',
    '020_design_assignment','021_production_deadlines','022_production_push']) await db.exec(await read(name))
  await db.query("insert into pos_security.production_staff values ($1,'Desain')",[actors.foreign.admin])
  const profile=(actor,sql)=>actorQuery(db,'select * from '+sql,[],{actor})
  const login=async(actor,shared=false,session=actors[actor].session,role='service_role')=>
    (await actorQuery(db,'select pos_staff_login($1,$2,$3) result',[actors[actor].auth,session,shared],{actor,role}))[0].result
  const install=async name=>db.exec(await read(name))
  return {db,profile,login,install}
}

test('new staff gate denies unapproved, default, mismatched and stale sessions, including direct profile and table reads',async t=>{
  const {db,profile,login,install}=await setup(t)
  await install('024_staff_login')
  assert.equal((await profile('cashier','pos_current_profile()')).length,1)
  await install('025_staff_pin_gate')
  assert.equal((await profile('owner','pos_current_profile()')).length,1)
  assert.equal(await login('owner',true),'privileged')
  assert.equal(await login('inactive'),null)
  assert.equal(await login('cashier',false,actors.foreign.session),null)
  for (const role of ['anon','authenticated']) {
    await assert.rejects(login('cashier',false,actors.cashier.session,role))
    await assert.rejects(profile('cashier','pos_security.staff_sessions'))
  }
  for(const actor of ['cashier','foreign']) {
    assert.equal(await login(actor,true),'pin_required')
    for(const table of ['pos_current_profile()','production_profile()','transactions'])
      assert.deepEqual(await profile(actor,table),[])
  }
  assert.equal(await login('cashier'),'staff')
  assert.equal(await login('foreign'),'staff')
  assert.equal((await profile('cashier','pos_current_profile()')).length,1)
  assert.equal((await profile('cashier','transactions')).length,1)
  assert.equal((await profile('foreign','production_profile()'))[0].division,'Desain')
  assert.deepEqual(await profile('foreign','pos_current_profile()'),[])
  await db.exec("update auth.sessions set not_after=now()-interval '1 minute'")
  assert.equal(await login('cashier'),null)
  assert.deepEqual(await profile('foreign','production_profile()'),[])
})

test('one default login can rotate once, old approvals stay invalid and only a fresh session restores access',async t=>{
  const {db,profile,login,install}=await setup(t)
  await install('024_staff_login')
  await install('025_staff_pin_gate')
  const actor=actors.foreign
  const session=id(610)
  await db.query('insert into auth.sessions(id,user_id,created_at) values($1,$2,clock_timestamp())',[session,actor.auth])
  assert.equal(await login('foreign',false,session),'staff')
  assert.equal(await login('foreign',true),'pin_required')
  const operation=id(620)
  const rpc=(name,args)=>actorQuery(db,'select '+name+' result',args,{role:'service_role'})
  const begin=(op)=>rpc('pos_self_password_begin($1,$2,$3,$4)',[actor.auth,actor.session,op,'a'.repeat(64)])
  const [started]=await begin(operation)
  assert.equal(started.result.dispatch,true)
  await assert.rejects(begin(id(621)))
  assert.equal(await login('foreign',false,session),null)
  await rpc('pos_self_password_finish($1,$2,$3)',[actor.auth,actor.session,operation])
  assert.equal(await login('foreign',false,session),null)
  assert.deepEqual(await profile('foreign','production_profile()'),[])
  await db.query('insert into auth.sessions(id,user_id,created_at) values($1,$2,clock_timestamp())',[id(622),actor.auth])
  assert.equal(await login('foreign',false,id(622)),'staff')
})
