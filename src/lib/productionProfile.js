export const divisions = ['Desain', 'Cetak', 'Press', 'Cutting', 'Jahit', 'Cutting + Jahit', 'Finishing', 'Selesai']

// Only try the isolated worker profile when the POS lookup succeeded with zero rows.
export async function loginProfile(client) {
  const pos = await client.rpc('pos_current_profile')
  if (pos.error || !Array.isArray(pos.data)) return null
  if (pos.data.length) {
    const row = pos.data[0]
    return pos.data.length === 1 && ['owner', 'admin', 'staff'].includes(row?.role) ? row : null
  }
  const worker = await client.rpc('production_profile')
  const row = worker.data?.[0]
  return !worker.error && Array.isArray(worker.data) && worker.data.length === 1 &&
    row?.role === 'production' && divisions.includes(row.division) ? row : null
}
