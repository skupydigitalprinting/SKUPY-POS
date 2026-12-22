import test from 'node:test'
import assert from 'node:assert/strict'
import { deliver, validEndpoint, createPushHandler } from '../server/productionPush.js'

test('push only goes to supported browser services',()=>{
  for (const host of ['web.push.apple.com','fcm.googleapis.com','updates.push.services.mozilla.com','wns2-by3p.notify.windows.com'])
    assert.ok(validEndpoint('https://'+host+'/path'))
  for (const url of ['http://web.push.apple.com/x','https://fcm.googleapis.com.evil.org/x',
    'https://web.push.apple.com:456/x','https://user@web.push.apple.com/x','https://127.0.0.1/x'])
    assert.equal(validEndpoint(url),false)
})

test('send one safe stage alert, drop expired devices, retry transient errors',async()=>{
  const job={id:5,attempt:1,order:'order',stage:'Cetak',kind:'soon',deadline:'2027-01-01T10:00',
    subscription:{endpoint:'https://fcm.googleapis.com/test'},customer:'Sensitive',note:'Sensitive'}
  let count=0
  const result=await deliver(job,{},async (sub,body,options)=>{
    count++
    assert.equal(sub,job.subscription)
    assert.match(body,/Cetak/)
    assert.match(body,/10:00 WIB/)
    assert.doesNotMatch(body,/Sensitive/)
    assert.ok(options.TTL<=600)
  })
  assert.equal(count,1)
  assert.deepEqual(result,{id:5,attempt:1,status:'sent'})
  for (const [statusCode,status] of [[410,'expired'],[404,'expired'],[429,'retry'],[503,'retry']]) {
    assert.equal((await deliver(job,{},async()=>{throw {statusCode}})).status,status)
  }
})
test('push endpoint only publishes the public key and requires valid dispatch tickets', async()=>{
  const res={setHeader(){},status(code){this.code=code;return this},json(body){this.body=body}}
  const rpc=async name=>name==='production_push_keys'?{publicKey:'public',privateKey:'private'}:null
  const handler=createPushHandler(rpc)
  await handler({method:'GET'},res)
  assert.deepEqual(res.body,{publicKey:'public'})
  await handler({method:'POST',body:{}},res)
  assert.equal(res.code,403)
  await handler({method:'POST',body:{ticket:'11111111-2222-4333-8444-555555555555'}},res)
  assert.equal(res.code,403)
})

test('actual push library can prepare a notification without contacting a phone',async()=>{
  const {generateVAPIDKeys,generateRequestDetails}=await import('web-push')
  const {randomBytes}=await import('node:crypto')
  const subscription={endpoint:'https://web.push.apple.com/example',
    keys:{auth:randomBytes(16).toString('base64url'),p256dh:generateVAPIDKeys().publicKey}}
  const result=await deliver({id:1,attempt:1,stage:'Jahit',kind:'new',subscription},generateVAPIDKeys(),
    (...args)=>{const request=generateRequestDetails(...args);assert.ok(request.body.length>0)})
  assert.equal(result.status,'sent')
})

test('design notification prompts confirmation without disclosing instructions',async()=>{
  let payload
  await deliver({stage:'Desain',kind:'brief',order:'job',note:'secret',po:'secret',
    subscription:{endpoint:'https://web.push.apple.com/test'}},{},async (_,body)=>{payload=JSON.parse(body)})
  assert.match(payload.title,/instruksi admin/i)
  assert.match(payload.body,/baca/i)
  assert.doesNotMatch(JSON.stringify(payload),/secret|undefined/)
  assert.notEqual(payload.tag,'produksi-job')
})
