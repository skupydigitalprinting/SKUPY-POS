import test from 'node:test'
import assert from 'node:assert/strict'
import { invoiceLink, invoiceMessage, prepareInvoiceShare, progressUrl, progressWhatsAppUrl } from './invoiceShare.js'
import { buildWaLink, TEMPLATES } from './whatsapp.js'

const tx={id:crypto.randomUUID(),invoiceNo:'SKP-001',customer:'Ani & Co',customerId:null,customerPhone:'081234567890',
  version:0,total:90000,remaining:50000}
const token=crypto.randomUUID()
const origin='https://pos.skupy.id'
const png=new Blob(['invoice'],{type:'image/png'})
const link=progressUrl(token,origin)

test('desktop skips the wa.me redirect and preserves emoji, line breaks, and the tracking fragment', () => {
  const text = `👋🏽 Halo Bima + A&B 🎉\n🧾 *#123* ✅\n📦 ${link}\n🙏`
  for (const platform of ['Win32','MacIntel','Linux x86_64']) {
    const draft = new URL(buildWaLink('+62 812-3456-7890', text, {platform}))
    assert.equal(draft.origin + draft.pathname, 'https://web.whatsapp.com/send/')
    assert.equal(draft.hash, '')
    assert.deepEqual([...draft.searchParams], [['phone','6281234567890'],['text',text]])
  }
})

test('mobile WhatsApp keeps its app links including iPads in desktop mode', () => {
  for (const api of [{userAgent:'Android'}, {userAgentData:{mobile:true}},
    {platform:'MacIntel',maxTouchPoints:5}, {platform:'iPhone'}]) {
    const url = new URL(buildWaLink('', 'Halo 👋', api))
    assert.equal(url.origin + url.pathname, 'https://wa.me/')
    assert.equal(url.searchParams.get('text'), 'Halo 👋')
  }
})

test('WhatsApp uses invoice for both sharing modes and preserves the optional tracking link', () => {
  for (const tracking of [null, link]) {
    const text = invoiceMessage(tx, tracking)
    assert.ok(text.includes('Berikut invoice pesanan Anda di *SKUPY*.'))
    assert.ok(text.includes('🧾 Invoice *SKP-001*'))
    assert.equal(text.includes(link), Boolean(tracking))
    assert.doesNotMatch(text, /faktur/i)
  }
  for (const template of [TEMPLATES.invoice, TEMPLATES.reminder, TEMPLATES.thanks]) {
    const text = template({ ...tx, name: tx.customer })
    assert.match(text, /invoice\*? SKP-001/i)
    assert.doesNotMatch(text, /faktur/i)
  }
})

test('standalone progress sharing opens a personalized WhatsApp draft without invoice payment data', () => {
  const draft = new URL(progressWhatsAppUrl(tx, link))
  assert.equal(draft.origin + draft.pathname, 'https://web.whatsapp.com/send/')
  assert.equal(draft.searchParams.get('phone'), '6281234567890')
  assert.equal(draft.searchParams.get('text'), `Halo Kak Ani & Co 👋

Kabar baik! 🎉 Pesanan Anda di *SKUPY* kini bisa dipantau secara langsung.

🧾 Invoice *SKP-001*

📦 *Pantau progres dan foto produksi melalui tautan berikut*

${link}

Setiap kali tim kami memperbarui progres produksi, Anda bisa melihatnya di tautan yang sama.

Terima kasih atas kepercayaannya kepada SKUPY 🙏`)
})

test('progress draft handles walk-ins, existing greetings, and the invoice store', () => {
  const draft = new URL(progressWhatsAppUrl({ ...tx, customer: 'Umum', customerPhone: '' }, link))
  assert.equal(draft.origin + draft.pathname, 'https://web.whatsapp.com/send/')
  assert.equal(draft.searchParams.has('phone'), false)
  assert.match(draft.searchParams.get('text'), /^Halo Kak 👋/)
  const other = new URL(progressWhatsAppUrl({ ...tx, customer: 'Kak Dini', storeNameSnapshot: 'THEWA' }, link))
  const text = other.searchParams.get('text')
  assert.match(text, /^Halo Kak Dini 👋/)
  assert.match(text, /di \*THEWA\*/)
  assert.match(text, /kepada THEWA 🙏$/)
  assert.equal(progressWhatsAppUrl(tx, null), null)
})

class ClipboardEntry {
  constructor(types) { this.types = types }
}

test('Apple uses a prefilled WhatsApp draft even if the OS claims it supports file and text sharing', async () => {
  for (const platform of ['MacIntel', 'iPhone', 'iPad']) {
    const writes = []
    const api = { platform, canShare: () => true, share: assert.fail,
      clipboard: { write: async items => writes.push(items) } }
    const ready = prepareInvoiceShare(tx, png, link, 'SKUPY', api, ClipboardEntry)
    assert.equal(ready.mode, 'caption')
    assert.equal(writes.length, 0)
    const target = new URL(ready.captionUrl(ready.phone))
    if (platform === 'MacIntel') {
      assert.equal(target.origin + target.pathname, 'https://web.whatsapp.com/send/')
      assert.equal(target.searchParams.get('phone'), '6281234567890')
    } else {
      assert.equal(target.origin + target.pathname, 'https://wa.me/6281234567890')
    }
    assert.equal(target.searchParams.get('text'), invoiceMessage(tx, link))
    assert.equal(target.searchParams.get('text').split(link).length, 2)
    await ready.copyImage()
    assert.equal(writes[0][0].types['image/png'], png)
    assert.equal(typeof ready.share, 'function')
  }
})

test('caption needs a specific recipient, allows a one-time self test, and never mutates the order', () => {
  const api = { platform: 'MacIntel', clipboard: { write: assert.fail } }
  const order = Object.freeze({ ...tx, customerPhone: '' })
  const ready = prepareInvoiceShare(order, png, link, 'SKUPY', api, ClipboardEntry)
  assert.equal(ready.mode, 'caption')
  assert.equal(ready.phone, '')
  for (const value of ['', '123', '081234567890abc', '081234567890&text=oops', '+155512345678', '0812345678901234567']) {
    assert.equal(ready.captionUrl(value), null)
  }
  const url = new URL(ready.captionUrl('+62 812-3456-7891'))
  assert.equal(url.searchParams.get('phone'), '6281234567891')
  assert.equal(url.searchParams.get('text'), invoiceMessage(order, link))
  assert.equal(order.customerPhone, '')
})

test('Android keeps direct native sharing plus caption option, and old invoices still share without a progress link', () => {
  const api = { platform: 'Linux armv8l', userAgent: 'Android', clipboard: { write: assert.fail },
    canShare: () => true, share: assert.fail }
  const android = prepareInvoiceShare(tx, png, link, 'SKUPY', api, ClipboardEntry)
  assert.equal(android.mode, 'native')
  assert.ok(new URL(android.captionUrl(tx.customerPhone)).searchParams.get('text').includes(link))
  const legacy = prepareInvoiceShare(tx, png, null, 'SKUPY', { ...api, platform: 'MacIntel' }, ClipboardEntry)
  assert.equal(legacy.mode, 'native')
  assert.equal(legacy.captionUrl, null)
})

test('one synchronous share call carries the PNG and the complete caption, even on retry',async()=>{
  const calls=[]
  const api={canShare:({files})=>files.length===1,share:payload=>{calls.push(payload);return Promise.resolve()}}
  const ready=prepareInvoiceShare(tx,png,link,'SKUPY',api)
  assert.equal(ready.mode,'native')
  assert.equal(calls.length,0)
  const first=ready.share()
  assert.equal(calls.length,1,'must invoke share before yielding user activation')
  await first
  assert.equal(calls[0].files[0].name,'Faktur-SKP-001.png')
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
  assert.equal(ready.mode,'caption')
  assert.equal(writes.length,0)
  await ready.copyImage()
  assert.equal(writes[0][0].types['image/png'],png)
  const url=new URL(ready.waUrl)
  assert.equal(url.searchParams.get('phone'),'6281234567890')
  assert.equal(url.searchParams.get('text'),invoiceMessage(tx,link))
})

test('without file or clipboard support an old invoice keeps an explicit text and download option',()=>{
  const ready=prepareInvoiceShare({...tx,customerPhone:'?'},png,null,'SKUPY',{})
  assert.equal(ready.mode,'manual')
  assert.equal(ready.blob,png)
  const url=new URL(ready.waUrl)
  assert.equal(url.searchParams.has('phone'),false)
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
  assert.equal(wa.searchParams.get('phone'),'6281234567890')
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
