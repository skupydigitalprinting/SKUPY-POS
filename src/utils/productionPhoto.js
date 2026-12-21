const wib = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta',
})

export const photoTime = value => wib.format(new Date(value)) + ' WIB'

export function nativeCaptureTime(modified, opened, now = Date.now()) {
  // Some mobile pickers ignore capture and also offer existing photos.
  return modified >= opened - 2000 && modified <= now + 2000
    ? new Date(modified).toISOString() : null
}

export function photoRecord(oid, kind, idx, photo, note) {
  return {
    oid, kind, idx, note: note.trim(), jpeg: photo.url.split(',')[1],
    source: photo.takenAt ? 'camera' : 'gallery', taken_at: photo.takenAt,
  }
}

export function photoSize(width, height, limit = 1200) {
  if (!(width > 0 && height > 0)) throw new Error('Foto belum siap.')
  const scale = Math.min(1, limit / Math.max(width, height))
  return [width, height].map(value => Math.max(1, Math.round(value * scale)))
}

// Both inputs are redrawn locally. Only the JPEG pixels travel to the server,
// never the original file, filename or location metadata.
export function compressPhoto(image) {
  const canvas = document.createElement('canvas')
  const width = image.videoWidth || image.naturalWidth || image.width
  const height = image.videoHeight || image.naturalHeight || image.height
  for (const limit of [1200, 900, 640]) {
    const [w,h] = photoSize(width, height, limit)
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0,0,w,h)
    ctx.drawImage(image,0,0,w,h)
    for (const quality of [.84,.7,.55,.4]) {
      const url = canvas.toDataURL('image/jpeg',quality)
      if (url.startsWith('data:image/jpeg;base64,') && url.length < 400000) return url
    }
  }
  throw new Error('Foto terlalu besar.')
}

export async function readPhoto(file) {
  const src = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = src
    await image.decode()
    return compressPhoto(image)
  } finally { URL.revokeObjectURL(src) }
}

// A numeric picture selects the existing stage completion photo. UUIDs are
// progress photos available only through the same order's tracking ticket.
export function stagePhotos(job,step) {
  const photos=(job.updates || []).filter(item=>item.step===step)
    .map(item=>({...item,picture:item.id}))
  const end=job.history[step]
  if (end && end.photo!==false) photos.push({...end,picture:step})
  return photos
}
