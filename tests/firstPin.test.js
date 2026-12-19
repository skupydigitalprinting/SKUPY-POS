import test from 'node:test'
import assert from 'node:assert/strict'
import { createSupabaseLoginDependencies } from '../server/supabaseUsername.js'
import { createUsernameLoginHandler } from '../server/usernameLogin.js'
import { createPosAuth } from '../src/lib/posAuth.js'
import { createAuthSessionController } from '../src/lib/authSessionController.js'

const uid='11111111-1111-4111-8111-111111111111'
const sid='22222222-2222-4222-8222-222222222222'
const token='header.'+Buffer.from(JSON.stringify({sub:uid,session_id:sid})).toString('base64url')+'.sig'
const origin='https://skupy.test'
const session={access_token:token,refresh_token:'test-refresh'}

function setup({role='production',wrong=false,fail='',mismatch=false}={}) {
  const events=[]
  const factory=(_,key)=>key==='service'?{
    rpc:async(name,args)=>{
      events.push([name,args])
      if (name===fail) return {error:{code:'invalid'}}
      if (name==='pos_staff_login') return {data:['admin','owner'].includes(role)?'privileged':args.p_default?'pin_required':'staff'}
      if (name==='pos_self_password_begin')return {data:{state:'auth_started',operationId:args.p_operation,dispatch:true}}
      if (name==='pos_self_password_finish')return {data:{state:'finished',operationId:args.p_operation,reauthenticationRequired:true}}
      throw Error('Unexpected RPC')
    },
    auth:{admin:{updateUserById:async(id,patch)=>{
      events.push(['update',id,patch])
      return fail==='update'?{error:{status:500}}:{data:{user:{id}}}
    }}}
  }:{
    auth:{
      signInWithPassword:async()=>wrong?{error:{}}:{data:{session}},
      getUser:async()=>({data:{user:{id:mismatch?'other':uid}}}),
      signOut:async()=>{events.push(['signOut']);return {}},
    },
    rpc:async name=>({data:(name==='production_profile')===(role==='production')?
      [{id:'mapped',role,division:'Cetak',auth_user_id:uid}]:[]}),
  }
  const secret='x'.repeat(64)
  const d=createSupabaseLoginDependencies({url:origin,anonKey:'anon',serviceKey:'service',hmacSecret:secret},factory)
  const handler=createUsernameLoginHandler({enabled:true,allowedOrigin:origin,hmacSecret:secret,getClientIp:()=> '192.0.2.3',
    ...d,consumeAttempt:async()=>true,resolveAuthUserId:async()=>uid,getAuthEmail:async()=>'staff@example.invalid',wait:async()=>{}})
  async function send(extra={}) {
    const r={setHeader(){},status(c){this.code=c;return this},json(b){this.body=b}}
    await handler({method:'POST',headers:{origin,'content-type':'application/json'},body:{username:'staff',password:'123456',...extra}},r)
    return r
  }
  return {events,send}
}

test('default staff credentials return only a change prompt and close the proof session',async()=>{
  for(const role of ['staff','production']) {
    const f=setup({role})
    const r=await f.send()
    assert.equal(r.code,200)
    assert.deepEqual(r.body,{pinChangeRequired:true})
    assert.deepEqual(f.events.map(e=>e[0]),['pos_staff_login','signOut'])
    assert.deepEqual(f.events[0][1],{p_actor:uid,p_session:sid,p_default:true})
  }
})
test('wrong proofs do not reveal account state, privileged and private logins work normally',async()=>{
  for(const options of [{wrong:true},{mismatch:true}]) {
    const f=setup(options)
    assert.equal((await f.send({newPin:'0123456'})).code,401)
    assert.equal(f.events.some(e=>e[0]==='update'),false)
  }
  for(const role of ['admin','owner','production','staff']) {
    const f=setup({role})
    const password=['owner','admin'].includes(role)?'123456':'0123456'
    assert.deepEqual((await f.send({password})).body,{session})
    const r=await f.send({password,newPin:'001234'})
    assert.notEqual(r.code,200)
    assert.equal(f.events.some(e=>e[0]==='update'),false)
  }
})
test('the server enforces numeric PINs without trimming or losing leading zeros',async()=>{
  for(const newPin of ['123456','12345','abcdef','abcdefabcdef','001234 ',1234567,null,'1'.repeat(73)]) {
    const f=setup()
    assert.equal((await f.send({newPin})).code,400)
    assert.equal(f.events.length,0)
  }
  for(const newPin of ['001234','00123456']) {
    const f=setup()
    const r=await f.send({newPin})
    assert.deepEqual(r.body,{pinChanged:true})
    assert.deepEqual(f.events.map(e=>e[0]),['pos_staff_login','pos_self_password_begin','update','pos_self_password_finish','signOut'])
    assert.deepEqual(f.events[2],['update',uid,{password:newPin}])
    assert.equal(f.events[1][1].p_operation,f.events[3][1].p_operation)
    assert.equal(JSON.stringify(f.events[1]).includes(newPin),false)
  }
})
test('missing authorization, uncertain updates and unconfirmed finish never issue a session',async()=>{
  for (const fail of ['pos_staff_login','pos_self_password_begin','update','pos_self_password_finish']) {
    const f=setup({fail})
    const r=await f.send({newPin:'789012'})
    assert.equal(r.code,503)
    assert.equal(r.body.session,undefined)
    assert.equal(f.events.filter(e=>e[0]==='update').length,fail==='update'||fail==='pos_self_password_finish'?1:0)
  }
})
test('a challenge never activates POS data and the new PIN must earn a fresh verified session',async()=>{
  const sent=[],activated=[]
  const client={auth:{
    signOut:async()=>({}), setSession:async s=>{assert.deepEqual(s,session);return {}},
    getUser:async()=>({data:{user:{id:uid}}}),
  },rpc:async name=>({data:name==='production_profile'?[{id:'mapped',username:'staff',role:'production',division:'Jahit',auth_user_id:uid}]:[]})}
  const auth=createPosAuth(client,{fetchImpl:async(url,init)=>{
    const body=JSON.parse(init.body)
    sent.push(body)
    return {ok:true,json:async()=>body.newPin?{pinChanged:true}:body.password==='123456'?{pinChangeRequired:true}:{session}}
  }})
  const controller=createAuthSessionController({auth,onActivate:user=>activated.push(user)})
  const result=await controller.signIn('staff','123456',true)
  assert.equal(result.pinChangeRequired,true)
  assert.equal(controller.getSnapshot().phase,'signedOut')
  assert.deepEqual(activated,[])
  assert.equal((await controller.signIn('staff','123456',true,'001234')).ok,true)
  assert.deepEqual(sent.map(s=>[s.password,s.newPin]),[['123456',undefined],['123456','001234'],['001234',undefined]])
  assert.equal(activated[0].division,'Jahit')
})
