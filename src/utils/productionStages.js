export const modes = { jersey: 'Produksi Jersey', press: 'Print Press Saja' }
export function stages(mode) {
  return ['Order', 'Desain', 'Cetak', 'Press', ...(mode === 'jersey' ? ['Cutting', 'Jahit', 'Finishing'] : []), 'Selesai']
}

export function productionStatus(job) {
  if (!job?.mode || !job.history?.length) return 'Belum mulai'
  return stages(job.mode)[job.history.length] || 'Tuntas'
}
