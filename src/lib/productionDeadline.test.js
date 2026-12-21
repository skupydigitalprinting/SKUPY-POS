import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deadlineStatus, deadlineTime } from './productionDeadline.js'
import { normalizeCheckoutRequest } from './checkoutClient.js'

test('WIB cutoffs, blank and completed jobs', () => {
  const end = '2027-01-01T01:30'
  const now = Date.parse('2026-12-31T18:30Z')
  assert.equal(deadlineTime(end), now)
  assert.deepEqual([1441,1440,121,120,1,0,-1].map(m=>deadlineStatus(end,now-m*60000)),
    ['scheduled','day','day','soon','soon','late','late'])
  assert.equal(deadlineStatus(null,now),'')
  assert.equal(deadlineStatus(end,now,true),'')
})

test('optional production deadline survives checkout without changing payment dates or legacy drafts', () => {
  const id='00000000-0000-0000-0000-000000000001'
  const draft={bookId:id,customerId:null,customerName:'Test',productionMode:'press',items:[{name:'Test',unit:'pcs',price:50,qty:1,productId:id}],
    method:'cash',discount:0,paid:50,dueDate:null,notes:''}
  assert.equal('productionDeadline' in normalizeCheckoutRequest(draft),false)
  const value=normalizeCheckoutRequest({...draft,productionDeadline:'2027-01-01T01:30'})
  assert.equal(value.productionDeadline,'2027-01-01T01:30')
  assert.equal(value.dueDate,null)
  for(const bad of ['2027-02-29T01:30','2027-02-02','2027-01-01T24:00','2027-01-01T01:30Z']) {
    assert.throws(()=>normalizeCheckoutRequest({...draft,productionDeadline:bad}))
  }
})
