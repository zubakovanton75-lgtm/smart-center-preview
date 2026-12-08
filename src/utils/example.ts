export async function createExample() {
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 675
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.fillStyle = '#123a2a'
  ctx.fillRect(0, 0, 1200, 675)
  ctx.strokeStyle = '#91ae7e'
  ctx.lineWidth = 2
  for (let i = 0; i < 9; i++) {
    ctx.beginPath()
    ctx.ellipse(560, 330, 145 + i * 34, 85 + i * 25, -0.48, 0, 2 * Math.PI)
    ctx.stroke()
  }
  ctx.fillStyle = '#f6f1db'
  ctx.fillRect(323, 246, 454, 185)
  ctx.fillStyle = '#123a2a'
  ctx.font = 'bold 72px Georgia'
  ctx.fillText('За город', 353, 329)
  ctx.font = '26px system-ui'
  ctx.fillText('Маршруты на выходные', 357, 384)
  ctx.fillStyle = '#dbf18d'
  ctx.fillRect(768, 108, 116, 52)
  ctx.fillStyle = '#123a2a'
  ctx.font = 'bold 23px system-ui'
  ctx.fillText('ТРОПА', 784, 142)
  return await new Promise<File>((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(new File([blob], 'Пример — Тропа.png', { type: 'image/png' }))
    else reject(new Error('Example unavailable'))
  }))
}
