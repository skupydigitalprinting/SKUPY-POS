export const modes = { jersey: 'Produksi Jersey', press: 'Print Press Saja' }
export function stages(mode) {
  return ['Order', 'Desain', 'Cetak', 'Press', ...(mode === 'jersey' ? ['Cutting', 'Jahit', 'Finishing'] : []), 'Selesai']
}
