import * as webpush from 'web-push'

export function validEndpoint(endpoint) {
  try {
    const url = new URL(endpoint)
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      (['web.push.apple.com','fcm.googleapis.com','updates.push.services.mozilla.com'].includes(url.hostname) ||
        /^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname))
  } catch { return false }
}

const labels = { brief:'Ada instruksi admin', test:'Notifikasi aktif', new:'Tugas produksi', day:'Deadline dalam 24 jam',
  soon:'Deadline dalam 2 jam', late:'Deadline terlewat' }

export async function deliver(job, keys, send = webpush.sendNotification) {
  const receipt = { id: job.id, attempt: job.attempt }
  if (!validEndpoint(job.subscription?.endpoint)) return { ...receipt, status:'expired' }
  const deadline = job.deadline && job.deadline.split('T')
  const body = job.kind === 'brief' ? 'Buka tugas dan konfirmasi setelah membaca instruksi terbaru.'
    : job.kind === 'test' ? 'HP ini siap menerima notifikasi produksi.' : deadline
    ? 'Target ' + deadline[0].split('-').reverse().join('/') + ' · ' + deadline[1] + ' WIB'
    : 'Buka antrean untuk melihat pekerjaan.'
  const payload = { title:job.stage + ' · ' + labels[job.kind], body, tag:(job.kind === 'brief' ? 'instruksi-' : 'produksi-') + (job.order || 'test') }
  try {
    await send(job.subscription, JSON.stringify(payload), {
      vapidDetails:{ subject:'https://pos.skupy.id', ...keys }, TTL:300, timeout:5000,
      urgency:['soon','late','test'].includes(job.kind) ? 'high' : 'normal',
    })
    return { ...receipt, status:'sent' }
  } catch (error) {
    return { ...receipt, status:[404,410].includes(error?.statusCode) ? 'expired' : 'retry' }
  }
}

export function createPushHandler(rpc) {
  async function getKeys() {
    const existing = await rpc('production_push_keys')
    return existing || rpc('production_push_keys',{candidate:webpush.generateVAPIDKeys()})
  }
  return async (req,res) => {
    res.setHeader('Cache-Control','no-store')
    try {
      if (req.method === 'GET') {
        const { publicKey } = await getKeys()
        return res.status(200).json({publicKey})
      }
      if (req.method !== 'POST') return res.status(405).json({error:'Method not allowed'})
      const ticket = req.body?.ticket
      if (typeof ticket !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(ticket))
        return res.status(403).json({error:'Forbidden'})
      const jobs = await rpc('production_push_claim',{ticket_id:ticket})
      if (!Array.isArray(jobs)) return res.status(403).json({error:'Forbidden'})
      if (jobs.length) {
        const keys = await getKeys()
        const results = await Promise.all(jobs.map(job=>deliver(job,keys)))
        await rpc('production_push_ack',{results})
      }
      return res.status(200).json({processed:jobs.length})
    } catch {
      return res.status(503).json({error:'Notifikasi belum tersedia'})
    }
  }
}
