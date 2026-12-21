import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, sale, jpeg } from './checkout-tracking-fixture.js'
import { id } from './payment-dates-fixture.js'

async function prepare(t) {
  const ctx = await setup(t)
  await ctx.migrate()
  await ctx.install('027_production_camera')
  await ctx.install('028_production_updates')
  const correct = (oid, target, previous, step, actor='owner', role='authenticated') =>
    ctx.run('production_set_mode($1,$2,$3,$4)', [oid,target,previous,step], actor, role)
  const update = (oid, step, mode, n) =>
    ctx.run("production_add_update($1,$2,$3,$4,'note','gallery',null,$5)",[oid,mode,step,jpeg,id(n)])
  return { ...ctx, correct, update }
}

test('checkout stores the chosen mode immediately and preserves original receipts on replay', async t => {
  const { db, install, checkout, start, track, link, run, correct } = await prepare(t)
  const old = await checkout(801)
  const oldToken = await link(old.result)
  await install('029_production_mode')
  assert.deepEqual(await checkout(801),old)
  assert.equal((await track(oldToken)).mode,null)
  assert.equal((await start(old.result.id,'press')).token,oldToken)
  for (const productionMode of [undefined,null,'','bad',['press']]) {
    await assert.rejects(checkout(802, { ...sale, productionMode }), {code:'22023'})
    assert.equal((await run('pos_checkout_status($1)',[id(802)])).state,'unknown')
  }
  const request = {...sale, productionMode:'press'}
  const receipt = await checkout(802, request)
  const oid = receipt.result.id, token = await link(receipt.result)
  const job = await track(token)
  assert.equal(job.mode,'press')
  assert.deepEqual(job.history,[])
  assert.deepEqual((await run('production_queue()',[],'foreign')).jobs.map(j=>j.id),[old.result.id])
  await assert.rejects(start(oid,'jersey'))
  await assert.rejects(checkout(802,{...request, productionMode:'jersey'}))
  await correct(oid,'jersey','press',0)
  assert.deepEqual(await checkout(802, request),receipt)
  assert.equal((await track(token)).mode,'jersey')
  assert.equal((await start(oid,'jersey')).token,token)
  assert.equal((await db.query('select count(*)::int n from pos_security.production')).rows[0].n,2)
})

test('admin correction preserves existing link, stage, bytes, notes, assignment and deadline', async t => {
  const { install, checkout, start, track, link, run, correct, update } = await prepare(t)
  const r = (await checkout()).result, token = await link(r)
  await start(r.id,'jersey')
  await update(r.id,1,'jersey',9001)
  await update(r.id,1,'jersey',9002)
  await start(r.id,'jersey',jpeg,1)
  await update(r.id,2,'jersey',9003)
  const before = await track(token)
  const overview = () => run('production_overview($1)',[[r.id]])
  const original = await overview()
  await install('029_production_mode')
  for (const args of [['press','jersey',2,'cashier'], ['press','jersey',2,'foreign'],
    ['press','jersey',2,'owner','anon'], ['press','jersey',1], ['press','jersey',null],
    ['jersey','press',2], ['other','jersey',2], [null,'jersey',2]]) {
    await assert.rejects(correct(r.id,...args))
  }
  assert.deepEqual(await track(token), before)
  const changed = await correct(r.id,'press','jersey',2)
  assert.equal(changed.token, token)
  assert.equal(changed.mode,'press')
  assert.deepEqual(await track(token),{...before,mode:'press'})
  original.jobs[r.id].mode='press'
  assert.deepEqual(await overview(),original)
  for (const step of [0,1]) assert.equal(await track(token,step),jpeg)
  for (const u of before.updates) assert.equal(await run('production_update_photo($1,$2)',[token,u.id],'cashier','anon'),jpeg)
  await assert.rejects(update(r.id,2,'jersey',9004))
  await assert.rejects(start(r.id,'jersey',jpeg,2))
  await start(r.id,'press',jpeg,2)
  await start(r.id,'press',jpeg,3)
  await correct(r.id,'jersey','press',4)
  await update(r.id,4,'jersey',9005)
  await assert.rejects(correct(r.id,'press','jersey',4))
  await start(r.id,'jersey',jpeg,4)
  await assert.rejects(correct(r.id,'press','jersey',5))
})
