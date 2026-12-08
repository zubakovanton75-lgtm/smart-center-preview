import type { ImageFile } from '../types'
import type { Rect } from './draft'

interface ReviewFormat {
  label: string
  frame: Rect
}

function bounds(rect: Rect) {
  return 'X ' + Math.round(rect.x) + '–' + Math.round(rect.x + rect.w)
    + '   Y ' + Math.round(rect.y) + '–' + Math.round(rect.y + rect.h) + ' px'
}

export async function renderReview(image: ImageFile, formats: ReviewFormat[], safe: Rect | null, mark: Rect | null) {
  const source = new Image()
  source.src = image.url
  await source.decode()

  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')

  const padding = 24
  const gap = 16
  const header = 112
  const scale = Math.min(560 / image.width, 420 / image.height)
  const imageWidth = image.width * scale
  const imageHeight = image.height * scale
  const cardWidth = Math.max(350, Math.ceil(imageWidth) + 32)
  const cardHeight = Math.ceil(imageHeight) + 92

  canvas.width = 2 * padding + 2 * cardWidth + gap
  canvas.height = header + Math.ceil(formats.length / 2) * (cardHeight + gap) - gap + padding
  ctx.fillStyle = '#f3f4f6'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#171717'
  ctx.font = 'bold 26px system-ui'
  ctx.fillText('Проверка кадрирования', padding, 36)
  ctx.font = '16px system-ui'
  ctx.fillText(image.name + ' · ' + image.width + ' × ' + image.height + ' px', padding, 63, canvas.width - 2 * padding)
  ctx.font = '14px system-ui'
  const legend = [
    'Оранжевая рамка — смарт-центр',
    safe && 'бирюзовая — общая зона',
    mark && 'синий пунктир — выделение',
  ].filter(Boolean).join('   ·   ')
  ctx.fillText(legend, padding, 88, canvas.width - 2 * padding)

  formats.forEach(({ label, frame }, index) => {
    const left = padding + (index % 2) * (cardWidth + gap)
    const top = header + Math.floor(index / 2) * (cardHeight + gap)
    const x = left + (cardWidth - imageWidth) / 2
    const y = top + 44

    ctx.fillStyle = '#fff'
    ctx.fillRect(left, top, cardWidth, cardHeight)
    ctx.fillStyle = '#171717'
    ctx.font = 'bold 17px system-ui'
    ctx.fillText(label, left + 16, top + 28, cardWidth - 32)
    ctx.drawImage(source, x, y, imageWidth, imageHeight)

    const rectangle = (rect: Rect) =>
      ctx.rect(x + rect.x * scale, y + rect.y * scale, rect.w * scale, rect.h * scale)

    ctx.save()
    ctx.beginPath()
    ctx.rect(x, y, imageWidth, imageHeight)
    ctx.clip()
    ctx.beginPath()
    ctx.rect(x, y, imageWidth, imageHeight)
    rectangle(frame)
    ctx.fillStyle = '#0007'
    ctx.fill('evenodd')
    ctx.restore()

    const outline = (rect: Rect, color: string, dash: number[] = []) => {
      ctx.beginPath()
      rectangle(rect)
      ctx.strokeStyle = color
      ctx.lineWidth = 3
      ctx.setLineDash(dash)
      ctx.stroke()
    }
    outline(frame, '#FC3F1D')
    if (safe) outline(safe, '#14b8a6')
    if (mark) outline(mark, '#2563eb', [8, 5])

    ctx.fillStyle = '#171717'
    ctx.font = '14px system-ui'
    ctx.fillText(bounds(frame), left + 16, y + imageHeight + 27, cardWidth - 32)
  })

  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG unavailable')), 'image/png'))
}
