import test from 'node:test'
import assert from 'node:assert/strict'
import { invoiceLink, invoiceMessage, progressUrl } from './invoiceShare.js'
import { buildWaLink } from './whatsapp.js'

const tx={id:crypto.randomUUID(),invoiceNo:'SKP-001',customer:'Ani & Co',customerId:null,customerPhone:'081234567890',
  version:0,total:90000,remaining:50000}
const token=crypto.randomUUID()
const origin='https://pos.skupy.id'
test('WhatsApp shares one clickable, stable tracking link, including through URL encoding',async()=>{
  const client={rpc:async (name,args)=>{
    assert.equal(name,'production_invoice_link')
    assert.deepEqual(args,{oid:tx.id,expected_invoice:'SKP-001',expected_customer:null,expected_phone:tx.customerPhone,expected_version:0})
    return {data:token}
  }}
  const link=await invoiceLink(client,tx,origin)
  assert.equal(link,origin+'/#track/'+token)
  const msg=invoiceMessage(tx,link,'SKUPY')
  assert.match(msg,/Ani & Co/)
  assert.match(msg,/SKP-001/)
  assert.match(msg,/Sisa tagihan.*50\.000/)
  assert.equal(msg.split('\n').filter(l=>l===link).length,1)
  const wa=new URL(buildWaLink(tx.customerPhone,msg))
  assert.equal(wa.pathname,'/6281234567890')
  assert.equal(wa.searchParams.get('text'),msg)
  assert.match(invoiceMessage({...tx,remaining:0},link,'SKUPY'),/Lunas/)
  assert.equal(progressUrl(token,origin),link)
})
test('no bogus link for historic invoices, unavailable data, or invalid tokens',async()=>{
  const old=await invoiceLink({rpc:async()=>({data:null})},tx,origin)
  assert.equal(old,null)
  assert.doesNotMatch(invoiceMessage(tx,old,'SKUPY'),/progres|#track|null|undefined/)
  for(const response of [{error:{message:'secret'}},{data:'https://other.test'},{data:undefined}])
    await assert.rejects(invoiceLink({rpc:async()=>response},tx,origin),/tautan progres/i)
})
