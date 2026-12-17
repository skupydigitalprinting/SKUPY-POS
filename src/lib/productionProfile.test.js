import test from 'node:test'
import assert from 'node:assert/strict'
import { loginProfile } from './productionProfile.js'

const worker = {id:'staff-a',role:'production',division:'Jahit'}
test('only an empty verified POS result can select a production profile', async ()=>{
  for (const pos of [{error:true,data:[]},{data:[worker]},{data:[worker,worker]}]) {
    assert.equal(await loginProfile({rpc:async name=>{
      assert.equal(name,'pos_current_profile')
      return pos
    }}),null)
  }
  for (const row of [worker,{...worker,role:'owner'},{...worker,division:'Kasir'}]) {
    const profile=await loginProfile({rpc:async name=>({data:name==='production_profile'?[row]:[]})})
    assert.equal(profile,row===worker?worker:null)
  }
})
