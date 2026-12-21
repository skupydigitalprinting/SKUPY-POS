import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fixture, snapshot, debt, order } from './invoice-lifecycle-fixture.js'

const repair = () => readFile(new URL('../../supabase/maintenance/archive_cancelled_debts.sql', import.meta.url), 'utf8')
const target = { invoice: 'INV-LIFE', debt, amount: 500000 }
const cancel = db => db.exec("update transactions set order_status='dibatalkan'")
async function apply(db, targets) {
  const sql = await repair()
  return db.transaction(async tx => {
    await tx.query("select set_config('skupy.archive_targets', $1, true)", [JSON.stringify(targets)])
    await tx.exec(sql)
  })
}

test('archive the selected historical unpaid debt only, keep sale, original amounts and all money history', async t => {
  const db = await fixture(t, { paid: 0, mutate: cancel })
  await db.query('select public.recalculate_customer_summary(customer_id) from debts')
  const before = await snapshot(db)
  assert.equal(before.customers[0].row.total_debt, 500000)
  await apply(db, [target])
  const after = await snapshot(db)
  const saved = after.debts[0].row
  assert.equal(saved.transaction_id, order)
  assert.ok(saved.deleted_at)
  assert.equal(saved.status, 'dibatalkan')
  assert.equal(after.customers[0].row.total_debt, 0)
  for (const key of ['status', 'deleted_at', 'updated_at']) before.debts[0].row[key] = saved[key]
  for (const key of ['total_debt', 'updated_at']) before.customers[0].row[key] = after.customers[0].row[key]
  assert.deepEqual(after, before)
  await assert.rejects(apply(db, [target]), /archive refused/)
  assert.deepEqual(await snapshot(db), after)
})

test('archive is atomic on missing, duplicated or changed targets', async t => {
  const db = await fixture(t, { paid: 0, mutate: cancel })
  const before = await snapshot(db)
  for (const list of [[], [target, target], [target, { ...target, invoice: 'other' }], [{ ...target, amount: 1 }]]) {
    await assert.rejects(apply(db, list), /archive refused/)
    assert.deepEqual(await snapshot(db), before)
  }
})

test('a legacy customer summary may overstate totals by exactly the cancelled invoice', async t => {
  const db = await fixture(t, { paid: 0, mutate: cancel })
  await db.exec('update customers set total_transactions=1, total_spent=500001, total_debt=500000')
  await assert.rejects(apply(db, [target]), /archive refused/)
  await db.exec('update customers set total_spent=500000')
  await apply(db, [target])
  assert.equal((await db.query('select count(*) from customers where total_debt=0 and total_spent=0 and total_transactions=0')).rows[0].count, 1)
})

for (const [label, options] of [['active order', { paid: 0 }], ['prior DP', { mutate: cancel }],
  ['previous receipt', { paid: 0, mutate: async db => {
    await cancel(db)
    await db.query("insert into debt_payments(debt_id,invoice_no,amount,deleted_at) values ($1,'INV-LIFE',1000,now())", [debt])
  } }]]) {
  test('archive preserves ' + label, async t => {
    const db = await fixture(t, options)
    const before = await snapshot(db)
    await assert.rejects(apply(db, [target]), /archive refused/)
    assert.deepEqual(await snapshot(db), before)
  })
}
