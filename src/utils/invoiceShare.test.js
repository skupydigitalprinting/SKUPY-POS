import test from 'node:test'
import assert from 'node:assert/strict'
import { invoiceLink, invoiceMessage, prepareInvoiceShare, progressUrl } from './invoiceShare.js'
import { buildWaLink } from './whatsapp.js'

const tx={id:crypto.randomUUID(),invoiceNo:'SKP-001',customer:'Ani & Co',customerId:null,customerPhone:'081234567890',
  version:0,total:90000,remaining:50000}
const token=crypto.randomUUID()
const origin='https://pos.skupy.id'
const png=new Blob(['invoice'],{type:'image/png'})
const link=progressUrl(token,origin)

test('one synchronous share call carries the PNG and the complete caption, even on retry',async()=>{
  const calls=[]
  const api={canShare:({files})=>files.length===1,share:payload=>{calls.push(payload);return Promise.resolve()}}
  const ready=prepareInvoiceShare(tx,png,link,'SKUPY',api)
  assert.equal(ready.mode,'native')
  assert.equal(calls.length,0)
  const first=ready.share()
  assert.equal(calls.length,1,'must invoke share before yielding user activation')
  await first
  assert.equal(calls[0].files[0].name,'Invoice-SKP-001.png')
  assert.equal(calls[0].files[0].type,'image/png')
  assert.equal(await calls[0].files[0].text(),'invoice')
  assert.equal(calls[0].text,invoiceMessage(tx,link))
  await ready.share()
  assert.equal(calls[0].files[0],calls[1].files[0])
})

test('cancellation or denial never opens another destination or touches the clipboard',async()=>{
  for(const name of ['AbortError','NotAllowedError']){
    const api={canShare:()=>true,share:async()=>{throw new DOMException('cancel',name)}}
    const ready=prepareInvoiceShare(tx,png,link,'SKUPY',api)
    await assert.rejects(ready.share(),{name})
  }
})

test('when file sharing is unavailable, copy the PNG and preserve the caption in the customer chat URL',async()=>{
  const writes=[]
  const api={canShare:()=>false,share:assert.fail,clipboard:{write:async items=>writes.push(items)}}
  class Item {constructor(types){this.types=types}}
  const ready=prepareInvoiceShare(tx,png,link,'SKUPY',api,Item)
  assert.equal(ready.mode,'clipboard')
  assert.equal(writes.length,0)
  await ready.copyImage()
  assert.equal(writes[0][0].types['image/png'],png)
  const url=new URL(ready.waUrl)
  assert.equal(url.pathname,'/6281234567890')
  assert.equal(url.searchParams.get('text'),invoiceMessage(tx,link))
})

test('without file or clipboard support an old invoice keeps an explicit text and download option',()=>{
  const ready=prepareInvoiceShare({...tx,customerPhone:'?'},png,null,'SKUPY',{})
  assert.equal(ready.mode,'manual')
  assert.equal(ready.blob,png)
  const url=new URL(ready.waUrl)
  assert.equal(url.pathname,'/')
  assert.doesNotMatch(url.searchParams.get('text'),/#track/)
})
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
