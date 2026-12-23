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

test('desktop keeps the exact WhatsApp chat and copies the PNG before opening WhatsApp Web', async () => {
  for (const platform of ['MacIntel', 'Win32']) {
    for (const tracking of [null, link]) {
      const writes = [], opened = []
      const api = { platform, canShare: () => true, share: assert.fail,
        clipboard: { write: async items => writes.push(items) } }
      const order = Object.freeze({ ...tx, customerPhone: '+62 812-3456-7890' })
      const file = prepareInvoiceShare(order, png, tracking, 'SKUPY', api, ClipboardEntry)
      assert.equal(file.mode, 'direct')
      assert.equal(writes.length, 0)
      const result = file.open(url => opened.push(new URL(url)))
      assert.equal(opened.length, 1, 'open chat before clipboard promise settles')
      assert.equal(writes[0][0].types['image/png'], png)
      const [target] = opened
      assert.equal(target.origin + target.pathname, 'https://web.whatsapp.com/send/')
      assert.equal(target.searchParams.get('phone'), '6281234567890')
      assert.equal(target.searchParams.get('text'), invoiceMessage(order, tracking))
      assert.equal(await result, 'copied')
    }
  }
})

test('iPhone and iPad stage a complete caption before sharing, even if WhatsApp discards all text', async () => {
  for (const device of [{platform:'iPhone'}, {platform:'MacIntel',maxTouchPoints:5}, {userAgent:'iPad'}]) {
    for (const customerPhone of ['', tx.customerPhone]) {
      const calls = [], captions = []
      const api = { ...device, canShare: data => !!data.files,
        share: async ({ files }) => calls.push(files), clipboard: {
          writeText: async text => captions.push(text), write: assert.fail,
        } }
      const file = prepareInvoiceShare({...tx,customerPhone}, png, link, 'SKUPY', api, ClipboardEntry)
      assert.equal(captions.length, 0)
      assert.equal(await file.open(assert.fail), 'caption-copied')
      assert.equal(calls.length, 0)
      assert.equal(captions.length, 1)
      assert.match(captions[0], /Invoice \*SKP-001\*/)
      assert.equal(captions[0].split(link).length, 2)
      assert.equal(captions[0], file.text)
      const sharing = file.sharePrepared()
      assert.equal(calls.length, 1, 'second tap must hand off the file without waiting')
      await sharing
      assert.equal(calls[0].length, 1)
      assert.equal(calls[0][0].type, 'image/png')
      assert.equal(await calls[0][0].text(), 'invoice')
    }
  }
})

test('denied clipboard on iPhone leaves the caption available for manual copy before sharing', async () => {
  const images = []
  const api = {platform:'iPhone',canShare: data=>!data.text,
    clipboard:{writeText:async()=>{throw new Error('denied')}},
    share:async data=>images.push(data.files[0])}
  const file = prepareInvoiceShare(tx,png,link,'SKUPY',api)
  assert.equal(await file.open(assert.fail),'caption-manual')
  assert.equal(images.length,0)
  assert.ok(file.text.includes(link))
  await file.sharePrepared()
  assert.equal(images[0].name,'Invoice-SKP-001.png')
})

test('saved phone numbers must not bypass the mobile PNG attachment in favor of a text link', async () => {
  for (const device of [{platform:'iPhone'}, {platform:'Android'}, {platform:'MacIntel',maxTouchPoints:5}]) {
    for (const tracking of [null, link]) {
      if (tracking && device.platform !== 'Android') continue // Apple uses the caption step above.
      const calls = []
      const api = { ...device, canShare: ({files}) => files?.length === 1,
        share: async payload => calls.push(payload), clipboard: {write: assert.fail} }
      const file = prepareInvoiceShare(tx, png, tracking, 'SKUPY', api, ClipboardEntry)
      const result = file.open(assert.fail)
      assert.equal(calls.length, 1)
      assert.equal(await result, 'shared')
      assert.equal(calls[0].files.length, 1)
      assert.equal(calls[0].files[0].type, 'image/png')
      assert.equal(await calls[0].files[0].text(), 'invoice')
      assert.equal(calls[0].text.includes(link), Boolean(tracking))
      assert.match(calls[0].text, /Invoice \*SKP-001\*/)
      assert.equal(new URL(file.waUrl).pathname, '/6281234567890')
    }
  }
})

test('mobile hands off the PNG even if the browser cannot share a caption with it', async () => {
  const calls = []
  const api = { platform:'Android', canShare: data => !!data.files && !data.text,
    share: async data => calls.push(data) }
  const file = prepareInvoiceShare(tx, png, link, 'SKUPY', api)
  assert.equal(await file.open(assert.fail), 'image')
  assert.equal(calls[0].files[0].type, 'image/png')
  assert.equal(calls[0].text, undefined)
  assert.ok(file.text.includes(link))
})

test('empty number on a phone shares the PNG and text together for contact selection, including retries', async () => {
  for (const platform of ['iPhone','Android']) {
    for (const tracking of platform === 'iPhone' ? [null] : [null, link]) {
      const calls = []
      const api = { platform, canShare: ({files}) => files.length === 1,
        share: async payload => calls.push(payload), clipboard: {write: assert.fail} }
      const order = Object.freeze({ ...tx, customerPhone: '' })
      const file = prepareInvoiceShare(order, png, tracking, 'SKUPY', api, ClipboardEntry)
      assert.equal(file.mode, 'native')
      assert.equal(calls.length, 0)
      const first = file.open(assert.fail)
      assert.equal(calls.length, 1, 'must invoke share before yielding user activation')
      assert.equal(await first, 'shared')
      assert.equal(calls[0].files[0].name, 'Invoice-SKP-001.png')
      assert.equal(calls[0].files[0].type, 'image/png')
      assert.equal(await calls[0].files[0].text(), 'invoice')
      assert.equal(calls[0].text, invoiceMessage(order, tracking))
      await file.open(assert.fail)
      assert.equal(calls[0].files[0], calls[1].files[0])
    }
  }
})

test('empty or invalid numbers never guess a recipient or prevent opening the WhatsApp picker', async () => {
  for (const customerPhone of ['', undefined, '123', '081234567890abc', '081234567890&text=oops', '+155512345678', '0812345678901234567']) {
    for (const platform of ['MacIntel', 'iPhone']) {
      const order = Object.freeze({ ...tx, customerPhone })
      const api = { platform, canShare: () => false, share: assert.fail }
      const file = prepareInvoiceShare(order, png, link, 'SKUPY', api)
      const opened = []
      assert.equal(file.mode, 'picker')
      assert.equal(await file.open(url => opened.push(new URL(url))), 'text')
      assert.equal(opened.length, 1)
      const [target] = opened
      assert.equal(target.origin + target.pathname, platform === 'MacIntel' ? 'https://web.whatsapp.com/send/' : 'https://wa.me/')
      assert.equal(target.searchParams.has('phone'), false)
      assert.equal(target.searchParams.get('text'), invoiceMessage(order, link))
      assert.equal(file.blob, png)
    }
  }
})

test('native cancellation or denial never opens another destination or replaces the copied caption', async () => {
  for (const name of ['AbortError','NotAllowedError']) {
    const api = { platform: 'iPhone', canShare: () => true, share: async () => {throw new DOMException('cancel',name)},
      clipboard: {write: assert.fail, writeText: async () => {}} }
    for (const customerPhone of ['', tx.customerPhone]) {
      const file = prepareInvoiceShare({...tx,customerPhone},png,link,'SKUPY',api,ClipboardEntry)
      assert.equal(await file.open(assert.fail), 'caption-copied')
      await assert.rejects(file.sharePrepared(), { name })
      const withoutProgress = prepareInvoiceShare({...tx,customerPhone},png,null,'SKUPY',api,ClipboardEntry)
      await assert.rejects(withoutProgress.open(assert.fail), { name })
    }
  }
})

test('a blocked or unavailable clipboard cannot prevent opening a customer chat', async () => {
  for (const write of [undefined, () => {throw new Error('denied')}, async () => {throw new Error('denied')}]) {
    const file = prepareInvoiceShare(tx, png, null, 'SKUPY', {platform:'iPhone',clipboard:{write}}, ClipboardEntry)
    const opened = []
    assert.equal(await file.open(url => opened.push(url)), 'text')
    assert.equal(opened.length, 1)
    assert.equal(new URL(opened[0]).pathname, '/6281234567890')
    assert.equal(new URL(opened[0]).searchParams.get('text'), invoiceMessage(tx, null))
  }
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
  await assert.rejects(invoiceLink({rpc:async()=>({data:null})},{...tx,shareProgress:true},origin),/tautan progres/i)
  const old=await invoiceLink({rpc:async()=>({data:null})},tx,origin)
  assert.equal(old,null)
  assert.doesNotMatch(invoiceMessage(tx,old,'SKUPY'),/progres|#track|null|undefined/)
  for(const response of [{error:{message:'secret'}},{data:'https://other.test'},{data:undefined}])
    await assert.rejects(invoiceLink({rpc:async()=>response},tx,origin),/tautan progres/i)
})
