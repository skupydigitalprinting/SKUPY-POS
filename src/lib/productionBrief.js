export const emptyBrief = () => ({po:'', note:'', photos:[]})
export const hasBrief = value => Boolean(value?.po?.trim() || value?.note?.trim() || value?.photos?.length || value?.photoCount)

// Canonical field order matters to checkout retry fingerprints.
export function normalizeBrief(value) {
  if (typeof value?.po !== 'string' || value.po.length > 120 ||
      typeof value.note !== 'string' || value.note.length > 2000 ||
      !Array.isArray(value.photos) || value.photos.length > 3 ||
      value.photos.some(photo => typeof photo !== 'string' || photo.length < 400 || photo.length > 400000 ||
        !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(photo))) {
    throw new Error('Periksa nomor PO, instruksi dan foto referensi.')
  }
  return {po:value.po.trim(), note:value.note.trim(), photos:value.photos}
}
