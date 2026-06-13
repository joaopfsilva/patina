import type { ColorGradeRegion, EditState } from '../../types'
import { defaultEdits, isDefaultColorGrade } from '../edits'
import { buildCurveLut, isIdentityCurve } from '../curve'
import { HSL_BAND_HUES } from '../edits'
import { FRAGMENT_SHADER, MAX_MASKS, VERTEX_SHADER } from './shaders'

export interface RenderOptions {
  /** Render with default develop settings (crop preserved) — used for Before view. */
  before?: boolean
  /** Ignore the crop rect and show the full image — used while the crop tool is active. */
  ignoreCrop?: boolean
}

interface TexEntry {
  tex: WebGLTexture
  width: number
  height: number
  lastUsed: number
}

const MAX_CACHED_TEXTURES = 8

const rendererCache = new WeakMap<HTMLCanvasElement, GLRenderer>()

/**
 * Get (or create) the renderer bound to a canvas. A canvas can only ever hand
 * out one WebGL context, so the renderer must be reused across React remounts
 * (StrictMode re-runs effects on the same DOM node).
 */
export function rendererFor(canvas: HTMLCanvasElement): GLRenderer {
  let r = rendererCache.get(canvas)
  if (!r) {
    r = new GLRenderer(canvas)
    rendererCache.set(canvas, r)
  }
  return r
}

export class GLRenderer {
  readonly canvas: HTMLCanvasElement
  private gl: WebGLRenderingContext
  private program: WebGLProgram
  private uniforms = new Map<string, WebGLUniformLocation | null>()
  private textures = new Map<string, TexEntry>()
  private curveTex: WebGLTexture
  private curveKey = ''
  private tick = 0

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl', {
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
      antialias: false,
    })
    if (!gl) throw new Error('WebGL is not available')
    this.gl = gl

    this.program = this.buildProgram()
    gl.useProgram(this.program)

    // Fullscreen quad
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    )
    const aPos = gl.getAttribLocation(this.program, 'aPos')
    gl.enableVertexAttribArray(aPos)
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

    this.curveTex = this.createLutTexture()
  }

  private buildProgram(): WebGLProgram {
    const gl = this.gl
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)
      if (!sh) throw new Error('Failed to create shader')
      gl.shaderSource(sh, src)
      gl.compileShader(sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error('Shader compile error: ' + gl.getShaderInfoLog(sh))
      }
      return sh
    }
    const prog = gl.createProgram()
    if (!prog) throw new Error('Failed to create program')
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERTEX_SHADER))
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER))
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error('Program link error: ' + gl.getProgramInfoLog(prog))
    }
    return prog
  }

  private loc(name: string): WebGLUniformLocation | null {
    if (!this.uniforms.has(name)) {
      this.uniforms.set(name, this.gl.getUniformLocation(this.program, name))
    }
    return this.uniforms.get(name) ?? null
  }

  private createLutTexture(): WebGLTexture {
    const gl = this.gl
    const tex = gl.createTexture()
    if (!tex) throw new Error('Failed to create LUT texture')
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    this.uploadLut(new Uint8Array(256).map((_, i) => i))
    return tex
  }

  private uploadLut(lut: Uint8Array) {
    const gl = this.gl
    const rgba = new Uint8Array(256 * 4)
    for (let i = 0; i < 256; i++) {
      rgba[i * 4] = lut[i]
      rgba[i * 4 + 1] = lut[i]
      rgba[i * 4 + 2] = lut[i]
      rgba[i * 4 + 3] = 255
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
  }

  /** Upload (or fetch cached) texture for an image, keyed by photo id. */
  setImage(key: string, source: ImageBitmap | HTMLCanvasElement): TexEntry {
    const cached = this.textures.get(key)
    if (cached) {
      cached.lastUsed = ++this.tick
      return cached
    }
    const gl = this.gl
    const tex = gl.createTexture()
    if (!tex) throw new Error('Failed to create texture')
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    const entry: TexEntry = {
      tex,
      width: source.width,
      height: source.height,
      lastUsed: ++this.tick,
    }
    this.textures.set(key, entry)
    this.evictOldTextures()
    return entry
  }

  hasImage(key: string): boolean {
    return this.textures.has(key)
  }

  dropImage(key: string) {
    const entry = this.textures.get(key)
    if (entry) {
      this.gl.deleteTexture(entry.tex)
      this.textures.delete(key)
    }
  }

  private evictOldTextures() {
    while (this.textures.size > MAX_CACHED_TEXTURES) {
      let oldestKey: string | null = null
      let oldest = Infinity
      for (const [k, v] of this.textures) {
        if (v.lastUsed < oldest) {
          oldest = v.lastUsed
          oldestKey = k
        }
      }
      if (!oldestKey) break
      this.dropImage(oldestKey)
    }
  }

  /**
   * Render a photo with the given edits into the canvas.
   * The canvas pixel size must already be set by the caller.
   */
  render(key: string, edits: EditState, opts: RenderOptions = {}) {
    const entry = this.textures.get(key)
    if (!entry) return
    entry.lastUsed = ++this.tick

    const gl = this.gl
    const e = opts.before ? { ...defaultEdits(), crop: edits.crop } : edits

    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    gl.useProgram(this.program)

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, entry.tex)
    gl.uniform1i(this.loc('uImage'), 0)

    const useCurve = !isIdentityCurve(e.curve)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex)
    if (useCurve) {
      const curveJson = JSON.stringify(e.curve)
      if (curveJson !== this.curveKey) {
        this.uploadLut(buildCurveLut(e.curve))
        this.curveKey = curveJson
      }
    }
    gl.uniform1i(this.loc('uCurve'), 1)

    const crop = !opts.ignoreCrop && e.crop ? e.crop : { x: 0, y: 0, w: 1, h: 1 }
    gl.uniform4f(this.loc('uCrop'), crop.x, crop.y, crop.w, crop.h)
    gl.uniform2f(this.loc('uTexel'), 1 / entry.width, 1 / entry.height)

    gl.uniform1f(this.loc('uTemp'), e.temp / 100)
    gl.uniform1f(this.loc('uTint'), e.tint / 100)
    gl.uniform1f(this.loc('uExposure'), e.exposure)
    gl.uniform1f(this.loc('uContrast'), e.contrast / 100)
    gl.uniform1f(this.loc('uHighlights'), e.highlights / 100)
    gl.uniform1f(this.loc('uShadows'), e.shadows / 100)
    gl.uniform1f(this.loc('uWhites'), e.whites / 100)
    gl.uniform1f(this.loc('uBlacks'), e.blacks / 100)
    gl.uniform1f(this.loc('uClarity'), e.clarity / 100)
    gl.uniform1f(this.loc('uDehaze'), e.dehaze / 100)
    gl.uniform1f(this.loc('uVibrance'), e.vibrance / 100)
    gl.uniform1f(this.loc('uSaturation'), e.saturation / 100)
    gl.uniform1f(this.loc('uSharpen'), e.sharpen / 150)
    gl.uniform1f(this.loc('uLumNR'), e.lumNR / 100)
    gl.uniform1f(this.loc('uColorNR'), e.colorNR / 100)
    gl.uniform1f(this.loc('uVignette'), e.vignette / 100)
    gl.uniform1f(this.loc('uGrain'), e.grain / 100)
    gl.uniform1f(this.loc('uGrainSeed'), seedFromKey(key))
    gl.uniform1f(this.loc('uUseCurve'), useCurve ? 1 : 0)

    const anyHsl =
      e.hsl.hue.some((v) => v !== 0) ||
      e.hsl.sat.some((v) => v !== 0) ||
      e.hsl.lum.some((v) => v !== 0)
    gl.uniform1f(this.loc('uUseHsl'), anyHsl ? 1 : 0)
    gl.uniform1fv(this.loc('uHslHue'), e.hsl.hue.map((v) => v / 100))
    gl.uniform1fv(this.loc('uHslSat'), e.hsl.sat.map((v) => v / 100))
    gl.uniform1fv(this.loc('uHslLum'), e.hsl.lum.map((v) => v / 100))
    gl.uniform1fv(this.loc('uBandHues'), HSL_BAND_HUES)

    this.setColorGrade(e)
    this.setMasks(opts.ignoreCrop ? { ...e, masks: [] } : e)

    gl.drawArrays(gl.TRIANGLES, 0, 6)
  }

  private setColorGrade(e: EditState) {
    const gl = this.gl
    const cg = e.colorGrade
    gl.uniform1f(this.loc('uUseCG'), isDefaultColorGrade(cg) ? 0 : 1)
    gl.uniform3fv(this.loc('uCGShadow'), hueChroma(cg.shadows))
    gl.uniform3fv(this.loc('uCGMid'), hueChroma(cg.midtones))
    gl.uniform3fv(this.loc('uCGHigh'), hueChroma(cg.highlights))
    gl.uniform3fv(this.loc('uCGGlobal'), hueChroma(cg.global))
    gl.uniform1f(this.loc('uCGShadowLum'), cg.shadows.lum / 100)
    gl.uniform1f(this.loc('uCGMidLum'), cg.midtones.lum / 100)
    gl.uniform1f(this.loc('uCGHighLum'), cg.highlights.lum / 100)
    gl.uniform1f(this.loc('uCGGlobalLum'), cg.global.lum / 100)
    gl.uniform1f(this.loc('uCGBalance'), cg.balance / 100)
  }

  private setMasks(e: EditState) {
    const gl = this.gl
    const masks = e.masks.slice(0, MAX_MASKS)
    const type = new Float32Array(MAX_MASKS)
    const invert = new Float32Array(MAX_MASKS)
    const feather = new Float32Array(MAX_MASKS)
    const geoA = new Float32Array(MAX_MASKS * 4)
    const tone = new Float32Array(MAX_MASKS * 4)
    const tone2 = new Float32Array(MAX_MASKS * 4)
    const wb = new Float32Array(MAX_MASKS * 4)
    masks.forEach((m, i) => {
      type[i] = m.type === 'linear' ? 1 : 0
      invert[i] = m.invert ? 1 : 0
      feather[i] = m.feather
      if (m.type === 'linear') geoA.set([m.x1, m.y1, m.x2, m.y2], i * 4)
      else geoA.set([m.cx, m.cy, m.rx, m.ry], i * 4)
      const a = m.adjust
      tone.set([a.exposure, a.contrast / 100, a.highlights / 100, a.shadows / 100], i * 4)
      tone2.set([a.whites / 100, a.blacks / 100, a.clarity / 100, a.saturation / 100], i * 4)
      wb.set([a.temp / 100, a.tint / 100, 0, 0], i * 4)
    })
    gl.uniform1f(this.loc('uMaskCount'), masks.length)
    gl.uniform1fv(this.loc('uMaskType'), type)
    gl.uniform1fv(this.loc('uMaskInvert'), invert)
    gl.uniform1fv(this.loc('uMaskFeather'), feather)
    gl.uniform4fv(this.loc('uMaskGeoA'), geoA)
    gl.uniform4fv(this.loc('uMaskTone'), tone)
    gl.uniform4fv(this.loc('uMaskTone2'), tone2)
    gl.uniform4fv(this.loc('uMaskWB'), wb)
  }

  /** Read back the current canvas contents as RGBA bytes (used for histograms). */
  readPixels(): Uint8Array {
    const gl = this.gl
    const w = this.canvas.width
    const h = this.canvas.height
    const out = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out)
    return out
  }

  dispose() {
    const gl = this.gl
    for (const key of [...this.textures.keys()]) this.dropImage(key)
    gl.deleteTexture(this.curveTex)
    gl.deleteProgram(this.program)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}

function seedFromKey(key: string): number {
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) % 997
  return h / 997
}

/** Convert a color-grading region (hue 0..360, sat 0..100) to a zero-luma chroma vector. */
function hueChroma(region: ColorGradeRegion): Float32Array {
  const [r, g, b] = hsvToRgb(region.hue / 360, 1, 1)
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const s = region.sat / 100
  return new Float32Array([(r - luma) * s, (g - luma) * s, (b - luma) * s])
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const i = Math.floor(h * 6)
  const f = h * 6 - i
  const p = v * (1 - s)
  const q = v * (1 - f * s)
  const t = v * (1 - (1 - f) * s)
  switch (i % 6) {
    case 0:
      return [v, t, p]
    case 1:
      return [q, v, p]
    case 2:
      return [p, v, t]
    case 3:
      return [p, q, v]
    case 4:
      return [t, p, v]
    default:
      return [v, p, q]
  }
}
