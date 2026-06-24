/**
 * Procedurally generated sample photographs so the catalog has content on
 * first launch without any network dependency.
 */

export interface SampleImage {
  name: string
  title: string
  canvas: HTMLCanvasElement
}

const W = 1600
const H = 1067

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function makeCanvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2D context unavailable')
  return [canvas, ctx]
}

function verticalGradient(
  ctx: CanvasRenderingContext2D,
  stops: [number, string][],
  y0 = 0,
  y1 = H,
) {
  const g = ctx.createLinearGradient(0, y0, 0, y1)
  for (const [pos, color] of stops) g.addColorStop(pos, color)
  ctx.fillStyle = g
  ctx.fillRect(0, y0, W, y1 - y0)
}

function addNoise(ctx: CanvasRenderingContext2D, rand: () => number, alpha = 0.05) {
  const tile = document.createElement('canvas')
  tile.width = 256
  tile.height = 256
  const tctx = tile.getContext('2d')
  if (!tctx) return
  const data = tctx.createImageData(256, 256)
  for (let i = 0; i < data.data.length; i += 4) {
    const v = Math.floor(rand() * 255)
    data.data[i] = v
    data.data[i + 1] = v
    data.data[i + 2] = v
    data.data[i + 3] = 255
  }
  tctx.putImageData(data, 0, 0)
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.globalCompositeOperation = 'overlay'
  for (let y = 0; y < H; y += 256) {
    for (let x = 0; x < W; x += 256) ctx.drawImage(tile, x, y)
  }
  ctx.restore()
}

function addVignette(ctx: CanvasRenderingContext2D, strength = 0.22) {
  const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, H * 0.95)
  g.addColorStop(0, 'rgba(0,0,0,0)')
  g.addColorStop(1, `rgba(0,0,0,${strength})`)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
}

function ridge(
  ctx: CanvasRenderingContext2D,
  rand: () => number,
  baseY: number,
  jag: number,
  color: string,
) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(0, H)
  let y = baseY + (rand() - 0.5) * jag
  ctx.lineTo(0, y)
  const steps = 24
  for (let i = 1; i <= steps; i++) {
    const x = (W / steps) * i
    y = baseY + (rand() - 0.5) * jag * 2
    ctx.lineTo(x, y)
  }
  ctx.lineTo(W, H)
  ctx.closePath()
  ctx.fill()
}

function alpineDawn(): SampleImage {
  const rand = mulberry32(101)
  const [canvas, ctx] = makeCanvas()
  verticalGradient(ctx, [
    [0, '#27355c'],
    [0.45, '#7d6a8e'],
    [0.68, '#e8a87c'],
    [0.82, '#f7d9a8'],
    [1, '#f9e7c4'],
  ])
  // Sun glow
  const g = ctx.createRadialGradient(W * 0.68, H * 0.58, 10, W * 0.68, H * 0.58, 420)
  g.addColorStop(0, 'rgba(255,236,200,0.95)')
  g.addColorStop(0.25, 'rgba(255,214,160,0.45)')
  g.addColorStop(1, 'rgba(255,214,160,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
  // Mountain layers, back to front
  ridge(ctx, rand, H * 0.6, 90, 'rgba(142,130,160,0.85)')
  ridge(ctx, rand, H * 0.68, 120, 'rgba(96,92,128,0.92)')
  ctx.fillStyle = 'rgba(247,231,200,0.28)'
  ctx.fillRect(0, H * 0.66, W, H * 0.05)
  ridge(ctx, rand, H * 0.78, 150, '#3c3f5e')
  ctx.fillStyle = 'rgba(247,231,200,0.18)'
  ctx.fillRect(0, H * 0.8, W, H * 0.04)
  ridge(ctx, rand, H * 0.9, 110, '#272a40')
  addNoise(ctx, rand)
  addVignette(ctx)
  return { name: 'DSC_0142.jpg', title: 'Alpine Dawn', canvas }
}

function pacificDusk(): SampleImage {
  const rand = mulberry32(202)
  const [canvas, ctx] = makeCanvas()
  const horizon = H * 0.62
  verticalGradient(
    ctx,
    [
      [0, '#1c2541'],
      [0.45, '#7a4566'],
      [0.8, '#c75146'],
      [1, '#f4a261'],
    ],
    0,
    horizon,
  )
  verticalGradient(
    ctx,
    [
      [0, '#b76a4d'],
      [0.15, '#5d4a6b'],
      [1, '#171f38'],
    ],
    horizon,
    H,
  )
  // Sun and glow
  const g = ctx.createRadialGradient(W * 0.5, horizon - 40, 5, W * 0.5, horizon - 40, 360)
  g.addColorStop(0, 'rgba(255,220,170,1)')
  g.addColorStop(0.12, 'rgba(255,190,120,0.7)')
  g.addColorStop(1, 'rgba(255,190,120,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = '#ffe9c2'
  ctx.beginPath()
  ctx.arc(W * 0.5, horizon - 40, 46, 0, Math.PI * 2)
  ctx.fill()
  // Reflection streaks
  for (let i = 0; i < 220; i++) {
    const t = rand()
    const y = horizon + t * (H - horizon) * 0.92 + 8
    const spread = 60 + t * 320
    const x = W * 0.5 + (rand() - 0.5) * spread
    const len = 18 + rand() * 90 * (0.3 + t)
    ctx.strokeStyle = `rgba(255,${180 + Math.floor(rand() * 50)},140,${0.12 + rand() * 0.25})`
    ctx.lineWidth = 1.5 + rand() * 2.5
    ctx.beginPath()
    ctx.moveTo(x - len / 2, y)
    ctx.lineTo(x + len / 2, y)
    ctx.stroke()
  }
  // Headland silhouette
  ctx.fillStyle = '#10162b'
  ctx.beginPath()
  ctx.moveTo(W, horizon - 70)
  ctx.quadraticCurveTo(W * 0.82, horizon - 60, W * 0.74, horizon)
  ctx.lineTo(W, horizon)
  ctx.closePath()
  ctx.fill()
  addNoise(ctx, rand)
  addVignette(ctx, 0.26)
  return { name: 'DSC_0287.jpg', title: 'Pacific Dusk', canvas }
}

function foggyPines(): SampleImage {
  const rand = mulberry32(303)
  const [canvas, ctx] = makeCanvas()
  verticalGradient(ctx, [
    [0, '#c2cdc9'],
    [0.5, '#9fb0a8'],
    [1, '#5c6b63'],
  ])
  const pine = (x: number, baseY: number, h: number, color: string) => {
    ctx.fillStyle = color
    const tiers = 4
    for (let t = 0; t < tiers; t++) {
      const ty = baseY - (h / tiers) * t
      const half = (h * 0.32 * (tiers - t)) / tiers + h * 0.06
      ctx.beginPath()
      ctx.moveTo(x - half, ty)
      ctx.lineTo(x + half, ty)
      ctx.lineTo(x, ty - h / tiers - h * 0.12)
      ctx.closePath()
      ctx.fill()
    }
    ctx.fillRect(x - h * 0.02, baseY - 2, h * 0.04, h * 0.06)
  }
  const rows: [number, number, string][] = [
    [H * 0.52, 90, 'rgba(124,138,128,0.55)'],
    [H * 0.62, 130, 'rgba(96,112,100,0.7)'],
    [H * 0.76, 190, 'rgba(64,82,70,0.85)'],
    [H * 0.95, 260, '#2c3a30'],
  ]
  for (const [baseY, size, color] of rows) {
    let x = -50
    while (x < W + 80) {
      pine(x, baseY + (rand() - 0.5) * 30, size * (0.75 + rand() * 0.5), color)
      x += size * (0.55 + rand() * 0.5)
    }
    ctx.fillStyle = 'rgba(194,205,201,0.32)'
    ctx.fillRect(0, baseY - size * 0.25, W, size * 0.5)
  }
  addNoise(ctx, rand, 0.06)
  addVignette(ctx, 0.18)
  return { name: 'DSC_0391.jpg', title: 'Foggy Pines', canvas }
}

function neonCity(): SampleImage {
  const rand = mulberry32(404)
  const [canvas, ctx] = makeCanvas()
  verticalGradient(ctx, [
    [0, '#070b1d'],
    [0.6, '#101936'],
    [1, '#1b2440'],
  ])
  // Moon
  ctx.fillStyle = 'rgba(220,230,255,0.9)'
  ctx.beginPath()
  ctx.arc(W * 0.78, H * 0.18, 34, 0, Math.PI * 2)
  ctx.fill()
  // Skyline
  let x = 0
  while (x < W) {
    const bw = 70 + rand() * 130
    const bh = H * (0.25 + rand() * 0.45)
    const by = H - bh
    ctx.fillStyle = `rgba(${10 + rand() * 8},${16 + rand() * 10},${36 + rand() * 14},1)`
    ctx.fillRect(x, by, bw, bh)
    // Windows
    const cols = Math.floor(bw / 18)
    const rows = Math.floor(bh / 26)
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        if (rand() < 0.38) {
          const warm = rand() < 0.7
          ctx.fillStyle = warm
            ? `rgba(255,${200 + rand() * 40},120,${0.5 + rand() * 0.5})`
            : `rgba(130,220,255,${0.4 + rand() * 0.5})`
          ctx.fillRect(x + 6 + c * 18, by + 8 + r * 26, 7, 10)
        }
      }
    }
    x += bw + 4 + rand() * 16
  }
  // Street glow
  verticalGradient(
    ctx,
    [
      [0, 'rgba(255,150,90,0)'],
      [1, 'rgba(255,150,90,0.35)'],
    ],
    H * 0.82,
    H,
  )
  // Bokeh
  for (let i = 0; i < 28; i++) {
    const r = 14 + rand() * 46
    const colors = ['255,170,110', '120,210,255', '255,120,180', '180,255,170']
    ctx.fillStyle = `rgba(${colors[Math.floor(rand() * colors.length)]},${0.05 + rand() * 0.12})`
    ctx.beginPath()
    ctx.arc(rand() * W, H * (0.55 + rand() * 0.45), r, 0, Math.PI * 2)
    ctx.fill()
  }
  addNoise(ctx, rand, 0.07)
  addVignette(ctx, 0.3)
  return { name: 'DSC_0510.jpg', title: 'Neon City', canvas }
}

function duneSea(): SampleImage {
  const rand = mulberry32(505)
  const [canvas, ctx] = makeCanvas()
  verticalGradient(ctx, [
    [0, '#cfe3f0'],
    [0.28, '#f0d9b8'],
    [0.3, '#e9c189'],
    [1, '#b97a3f'],
  ])
  // Dune ridges with lit/shadow faces
  const ridges = 5
  for (let i = 0; i < ridges; i++) {
    const baseY = H * (0.34 + (i / ridges) * 0.62)
    const amp = 40 + i * 26
    const lit = `rgba(${233 - i * 12},${190 - i * 16},${137 - i * 14},1)`
    const shade = `rgba(${160 - i * 14},${100 - i * 8},${52 - i * 4},1)`
    const phase = rand() * Math.PI * 2
    const path = (fill: string, offset: number) => {
      ctx.fillStyle = fill
      ctx.beginPath()
      ctx.moveTo(0, H)
      for (let px = 0; px <= W; px += 16) {
        const y = baseY + Math.sin((px / W) * Math.PI * 2.2 + phase) * amp + offset
        ctx.lineTo(px, y)
      }
      ctx.lineTo(W, H)
      ctx.closePath()
      ctx.fill()
    }
    path(shade, 0)
    path(lit, 12 + i * 4)
  }
  addNoise(ctx, rand, 0.05)
  addVignette(ctx, 0.2)
  return { name: 'DSC_0673.jpg', title: 'Dune Sea', canvas }
}

function wildflowerMeadow(): SampleImage {
  const rand = mulberry32(606)
  const [canvas, ctx] = makeCanvas()
  verticalGradient(ctx, [
    [0, '#bfe0f2'],
    [0.3, '#e6f4fa'],
    [0.34, '#9cc279'],
    [0.62, '#6ea054'],
    [1, '#3f5f33'],
  ])
  // Sun glow top-left
  const g = ctx.createRadialGradient(W * 0.16, H * 0.1, 20, W * 0.16, H * 0.1, 500)
  g.addColorStop(0, 'rgba(255,250,220,0.85)')
  g.addColorStop(1, 'rgba(255,250,220,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
  // Distant treeline
  ctx.fillStyle = 'rgba(74,104,62,0.8)'
  for (let x = 0; x < W; x += 24) {
    const h = 18 + rand() * 30
    ctx.beginPath()
    ctx.arc(x, H * 0.34, h, Math.PI, 0)
    ctx.fill()
  }
  // Flowers — denser and larger toward the bottom
  const colors = ['#e2453c', '#f2c84b', '#f5f0e6', '#9b59d0', '#f08a3c']
  for (let i = 0; i < 900; i++) {
    const t = rand()
    const y = H * 0.38 + t * t * H * 0.62
    const x = rand() * W
    const size = 2 + t * t * 11
    ctx.fillStyle = colors[Math.floor(rand() * colors.length)]
    ctx.globalAlpha = 0.55 + rand() * 0.45
    ctx.beginPath()
    ctx.arc(x, y, size, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
  addNoise(ctx, rand, 0.05)
  addVignette(ctx, 0.16)
  return { name: 'DSC_0848.jpg', title: 'Wildflower Meadow', canvas }
}

export function generateSamples(): SampleImage[] {
  return [alpineDawn(), pacificDusk(), foggyPines(), neonCity(), duneSea(), wildflowerMeadow()]
}
