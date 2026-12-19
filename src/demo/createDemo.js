import { stages } from '../utils/productionStages'

const timestamp = time => `2026-12-18T${time}:00+07:00`

// The customer gallery uses stage numbers for final photos and IDs for updates.
export function createDemo(mode, timeline, files) {
  const job = { token:`demo-${mode}`, mode, history:[{ at:timestamp('09:00') }], updates:[] }
  const images = {}
  for (const [step, name] of stages(mode).entries()) {
    if (step === 0) continue
    const photos = timeline[name]
    for (const [index, [time, id, note]] of photos.entries()) {
      const final = index === photos.length - 1
      images[final ? step : id] = files[`./${id}.jpg`]
      const at = timestamp(time)
      if (final) job.history.push({ at, note })
      else job.updates.push({ id, step, at, note })
    }
  }
  return { job, images }
}
