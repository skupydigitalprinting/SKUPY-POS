const valid = /^[2-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}$/
const formatter = new Intl.DateTimeFormat('id-ID', {
  day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'Asia/Jakarta',
})

export function deadlineTime(value) {
  if (typeof value !== 'string' || !valid.test(value)) return NaN
  const ms = Date.parse(value + ':00+07:00')
  return Number.isFinite(ms) && new Date(ms + 7*3600000).toISOString().slice(0,16) === value ? ms : NaN
}

export function deadlineStatus(value, now = Date.now(), done = false) {
  const left = deadlineTime(value) - now
  if (done || !Number.isFinite(left)) return ''
  if (left <= 0) return 'late'
  if (left <= 2*3600000) return 'soon'
  return left <= 24*3600000 ? 'day' : 'scheduled'
}

export function deadlineLabel(value) {
  const time = deadlineTime(value)
  return Number.isFinite(time) ? formatter.format(time) + ' WIB' : ''
}
