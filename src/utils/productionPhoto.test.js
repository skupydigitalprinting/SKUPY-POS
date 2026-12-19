import test from 'node:test'
import assert from 'node:assert/strict'
import { photoSize, photoRecord, nativeCaptureTime, photoTime } from './productionPhoto.js'

test('camera and gallery photos keep aspect ratio and never enlarge small designs', () => {
  assert.deepEqual(photoSize(4032,3024), [1200,900])
  assert.deepEqual(photoSize(3024,4032), [900,1200])
  assert.deepEqual(photoSize(320,180), [320,180])
  assert.throws(() => photoSize(0,0))
})
test('a file picker does not mislabel an old photo as a new camera capture', () => {
  const now=Date.parse('2026-12-19T17:01:00Z')
  assert.equal(nativeCaptureTime(now-3000,now-6000,now),'2026-12-19T17:00:57.000Z')
  for (const time of [0,undefined,now-300000,now+100000]) assert.equal(nativeCaptureTime(time,now-6000,now),null)
  assert.match(photoTime(now),/20 Des 2026.*00[.:]01.*WIB/)
})
test('only the compressed image and capture metadata go into the authenticated upload',()=>{
  const photo={url:'data:image/jpeg;base64,/9j/123',takenAt:'2026-12-19T16:00:00Z',name:'spoof'}
  const args=photoRecord('o','jersey',1,photo,'  cek  ')
  assert.deepEqual(args,{oid:'o',kind:'jersey',idx:1,jpeg:'/9j/123',note:'cek',source:'camera',taken_at:photo.takenAt})
  const gallery=photoRecord('o','press',3,{url:photo.url,takenAt:null},'')
  assert.equal(gallery.source,'gallery')
  assert.equal(gallery.taken_at,null)
})

test('gallery orders updates, appends the separate final photo and never mixes stages',async()=>{
  const {stagePhotos}=await import('./productionPhoto.js')
  const job={history:[{at:'09:00'}],updates:[
    {id:'photo1',step:1,at:'10:00',note:'draft'},{id:'photo2',step:1,at:'10:01',note:'warna'},
    {id:'photo3',step:2,at:'11:00'}]}
  assert.deepEqual(stagePhotos(job,1).map(p=>p.picture),['photo1','photo2'])
  job.history.push({at:'10:30',note:'akhir'})
  const photos=stagePhotos(job,1)
  assert.deepEqual(photos.map(p=>p.picture),['photo1','photo2',1])
  assert.equal(photos[2].note,'akhir')
  assert.equal(stagePhotos({history:[{at:'09:00'}]},0)[0].picture,0)
})
