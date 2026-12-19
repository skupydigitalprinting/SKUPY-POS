import { stages } from '../utils/productionStages'

// Each stage's last photo closes the stage. Earlier photos are progress updates.
const timeline = {
  Desain: [
    ['09:15', 'sketsa', 'Sketsa awal jersey dan posisi logo di dada.'],
    ['09:40', 'warna', 'Motif ungu dengan aksen hijau mint.'],
    ['10:05', 'nomor', 'Contoh posisi nama dan nomor punggung.'],
    ['10:20', 'desain-akhir', 'Desain akhir tampak depan dan belakang.'],
  ],
  Cetak: [
    ['10:35', 'cetak-motif', 'Motif ungu dan hijau mint mulai dicetak.'],
    ['10:50', 'cetak-punggung', 'Cetak bagian belakang jersey dengan nomor 07.'],
    ['11:00', 'cetak-akhir', 'Hasil cetak siap untuk tahap Press.'],
  ],
  Press: [
    ['11:10', 'press-siap', 'Kertas transfer dan kain diselaraskan.'],
    ['11:25', 'press-mesin', 'Mesin press memindahkan motif ke kain.'],
    ['11:40', 'press-akhir', 'Motif sudah menempel pada kain.'],
  ],
  Cutting: [
    ['11:50', 'cutting-pola', 'Pola badan jersey ditandai.'],
    ['12:05', 'cutting-gunting', 'Kain lengan dipotong mengikuti pola.'],
    ['12:20', 'cutting-akhir', 'Potongan kain siap dijahit.'],
  ],
  Jahit: [
    ['13:00', 'jahit-lengan', 'Lengan dijahit ke badan jersey.'],
    ['13:25', 'jahit-kerah', 'Kerah V dipasang dan dijahit.'],
    ['13:50', 'jahit-akhir', 'Semua bagian jersey sudah terjahit.'],
  ],
  Finishing: [
    ['14:00', 'finishing-benang', 'Sisa benang di ujung lengan dirapikan.'],
    ['14:15', 'finishing-ukur', 'Lebar dada jersey diperiksa.'],
    ['14:25', 'finishing-akhir', 'Jersey lolos pemeriksaan akhir.'],
  ],
  Selesai: [
    ['14:35', 'selesai-lipat', 'Jersey dilipat sebelum dikemas.'],
    ['14:40', 'selesai-kemas', 'Kemasan pelindung direkatkan.'],
    ['14:45', 'selesai-akhir', 'Jersey nomor 07 siap diambil.'],
  ],
}

const timestamp = time => `2026-12-18T${time}:00+07:00`
const files = import.meta.glob('./*.jpg', { eager:true, import:'default', query:'?url' })

// Mirror the customer gallery's photo keys without using a live order or POS session.
export const job = { token:'demo', mode:'jersey', history:[{ at:timestamp('09:00') }], updates:[] }
export const images = {}
for (const [step, name] of stages(job.mode).entries()) {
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
