import { createDemo } from '../createDemo'

const timeline = {
  Desain: [
    ['09:10', 'desain-sketsa', 'Sketsa awal motif ombak.'],
    ['09:25', 'desain-warna', 'Pemilihan warna biru, toska, dan emas.'],
    ['09:40', 'desain-akhir', 'Motif ombak siap dicetak.'],
  ],
  Cetak: [
    ['09:50', 'cetak-awal', 'Cetakan pertama pada kertas transfer.'],
    ['10:05', 'cetak-proses', 'Motif dicetak sepanjang gulungan kertas.'],
    ['10:20', 'cetak-akhir', 'Warna hasil cetak sudah diperiksa.'],
  ],
  Press: [
    ['10:30', 'press-siap', 'Tepi kain dan kertas transfer disejajarkan.'],
    ['10:45', 'press-proses', 'Mesin press memindahkan motif ke kain.'],
    ['11:00', 'press-akhir', 'Motif ombak sudah berpindah ke kain.'],
  ],
  Selesai: [
    ['11:10', 'selesai-gulung', 'Kain digulung dengan rapi.'],
    ['11:20', 'selesai-kemas', 'Gulungan dibungkus plastik pelindung.'],
    ['11:30', 'selesai-akhir', 'Gulungan kain siap diambil.'],
  ],
}

const files = import.meta.glob('./*.jpg', { eager:true, import:'default', query:'?url' })
export default createDemo('press', timeline, files)
