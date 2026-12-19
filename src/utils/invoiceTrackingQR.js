import qrcode from 'qrcode-generator'

// Some share targets keep the image but discard its caption. Draw the same
// URL locally in the extra white space reserved only for the shared PNG.
export const trackingFooterHeight = 144

export function drawTrackingFooter(canvas, url, scale) {
  const qr = qrcode(0, 'M')
  qr.addData(url)
  qr.make()
  const count = qr.getModuleCount()
  const unit = Math.floor(132 * scale / (count + 8))
  const ctx = canvas.getContext('2d')
  // html2canvas leaves its scaled, translated transform on this context.
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  const top = canvas.height - trackingFooterHeight * scale
  const start = Math.round(top + (trackingFooterHeight * scale - count * unit) / 2)
  const left = canvas.width - 44 * scale - count * unit
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, top, canvas.width, canvas.height - top)
  ctx.fillStyle = '#dddbea'
  ctx.fillRect(40 * scale, top, canvas.width - 80 * scale, scale)
  ctx.fillStyle = '#16162c'
  ctx.font = 'bold ' + 20 * scale + 'px Arial, sans-serif'
  ctx.fillText('Pantau progres pesanan', 40 * scale, top + 65 * scale)
  ctx.fillStyle = '#50506a'
  ctx.font = 14 * scale + 'px Arial, sans-serif'
  ctx.fillText('Pindai QR untuk melihat tahapan dan foto produksi.', 40 * scale, top + 91 * scale)
  ctx.fillStyle = '#000'
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row,col)) ctx.fillRect(left + col * unit, start + row * unit, unit, unit)
    }
  }
}
