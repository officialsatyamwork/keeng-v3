import QRCode from 'qrcode'
import posterTemplate from '../assets/catalogue-qr-poster.png'

const TEMPLATE_WIDTH = 704
const TEMPLATE_HEIGHT = 771
const CARD = { x: 204, y: 256, w: 295, h: 280 }
const SCALE = 2

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Could not load the QR poster'))
    image.src = src
  })
}

function wrapName(ctx, name, maxWidth) {
  const words = String(name || 'Salon').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return ['Salon']
  const lines = []
  let current = words[0]
  for (const word of words.slice(1)) {
    const next = `${current} ${word}`
    if (ctx.measureText(next).width <= maxWidth) current = next
    else {
      lines.push(current)
      current = word
    }
  }
  lines.push(current)
  return lines.slice(0, 3)
}

function drawSalonHeader(ctx, salonName, canvasWidth) {
  const label = String(salonName || 'Salon').trim() || 'Salon'
  const maxWidth = canvasWidth * 0.62
  let fontSize = Math.round(42 * SCALE)
  let lines = [label]
  while (fontSize >= 22) {
    ctx.font = `800 ${fontSize}px Arial, sans-serif`
    lines = wrapName(ctx, label, maxWidth)
    const widest = Math.max(...lines.map(line => ctx.measureText(line).width))
    const height = lines.length * fontSize * 1.12
    if (widest <= maxWidth && height <= 88 * SCALE) break
    fontSize -= 2
  }
  ctx.fillStyle = '#111111'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const lineHeight = fontSize * 1.12
  const cy = 50 * SCALE
  const top = cy - ((lines.length - 1) * lineHeight) / 2
  lines.forEach((line, index) => {
    ctx.fillText(line, canvasWidth / 2, top + index * lineHeight, maxWidth)
  })

  ctx.fillStyle = '#5C5654'
  ctx.font = `500 ${Math.round(15 * SCALE)}px Arial, sans-serif`
  ctx.fillText('Premium Salon & Grooming Studio', canvasWidth / 2, 92 * SCALE, maxWidth)
}

function drawSalonBadge(ctx, salonName, cx, cy, size) {
  const radius = size * 0.22
  ctx.fillStyle = '#111111'
  ctx.beginPath()
  ctx.roundRect(cx - size / 2, cy - size / 2, size, size, radius)
  ctx.fill()
  ctx.strokeStyle = '#FFFFFF'
  ctx.lineWidth = Math.max(3, size * 0.06)
  ctx.stroke()

  const label = String(salonName || 'Salon').trim() || 'Salon'
  const maxWidth = size * 0.78
  let fontSize = Math.round(size * 0.22)
  let lines = [label]
  while (fontSize >= 9) {
    ctx.font = `700 ${fontSize}px Arial, sans-serif`
    lines = wrapName(ctx, label, maxWidth)
    const widest = Math.max(...lines.map(line => ctx.measureText(line).width))
    const height = lines.length * fontSize * 1.15
    if (widest <= maxWidth && height <= size * 0.72) break
    fontSize -= 1
  }

  ctx.fillStyle = '#FFFFFF'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const lineHeight = fontSize * 1.15
  const top = cy - ((lines.length - 1) * lineHeight) / 2
  lines.forEach((line, index) => {
    ctx.fillText(line, cx, top + index * lineHeight, maxWidth)
  })
}

export async function buildCatalogueQrImage({ url, salonName, size = 336 }) {
  if (!url) throw new Error('Catalogue link is missing')
  const qrUrl = await QRCode.toDataURL(url, {
    width: size,
    margin: 1,
    errorCorrectionLevel: 'H',
    color: { dark: '#111111', light: '#FFFFFF' },
  })
  const qr = await loadImage(qrUrl)
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(qr, 0, 0, size, size)
  const badge = Math.round(size * 0.28)
  drawSalonBadge(ctx, salonName, size / 2, size / 2, badge)
  return canvas.toDataURL('image/png')
}

export async function buildCatalogueQrPoster({ url, salonName }) {
  if (!url) throw new Error('Catalogue link is missing')
  const [template, qrUrl] = await Promise.all([
    loadImage(posterTemplate),
    buildCatalogueQrImage({ url, salonName, size: 720 }),
  ])
  const qr = await loadImage(qrUrl)
  const canvas = document.createElement('canvas')
  canvas.width = TEMPLATE_WIDTH * SCALE
  canvas.height = TEMPLATE_HEIGHT * SCALE
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(template, 0, 0, canvas.width, canvas.height)
  drawSalonHeader(ctx, salonName, canvas.width)

  const cardX = CARD.x * SCALE
  const cardY = CARD.y * SCALE
  const cardW = CARD.w * SCALE
  const cardH = CARD.h * SCALE
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(cardX, cardY, cardW, cardH)

  const qrSize = Math.min(cardW, cardH) - 16 * SCALE
  const qrX = cardX + (cardW - qrSize) / 2
  const qrY = cardY + (cardH - qrSize) / 2
  ctx.drawImage(qr, qrX, qrY, qrSize, qrSize)
  return canvas
}

export async function downloadCatalogueQrPoster({ url, salonName, fileName }) {
  const canvas = await buildCatalogueQrPoster({ url, salonName })
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(result => (result ? resolve(result) : reject(new Error('Could not create the QR poster'))), 'image/png')
  })
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = fileName || 'catalogue-qr.png'
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(href)
}
