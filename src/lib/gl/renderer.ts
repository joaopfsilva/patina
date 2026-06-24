import type { ColorGradeRegion, EditState } from '../../types'
import { defaultEdits, isDefaultColorGrade } from '../edits'
import { buildCurveLut, isIdentityCurve } from '../curve'
import { HSL_BAND_HUES } from '../edits'
import { halfToFloat } from '../color'
import type { SourceImage } from '../imageStore'
import { identityLut } from '../lut'
import { FRAGMENT_SHADER, MAX_MASKS, VERTEX_SHADER } from './shaders'
import { DISPLAY_FRAGMENT_SHADER, DISPLAY_VERTEX_SHADER } from './displayShader'

export interface RenderOptions {
  /** Render with default develop settings (crop preserved) — used for Before view. */
  before?: boolean
  /** Ignore the crop rect and show the full image — used while the crop tool is active. */
  ignoreCrop?: boolean
  /** Tiled export: this tile's top-left pixel offset + the full output size. The
   *  tile's own pixel dimensions are the canvas size. Omitted = whole-image render. */
  tile?: { x0: number; y0: number; fullW: number; fullH: number }
  /** Profile / film-sim 3D LUT to apply (uploaded + cached by `id`). */
  lut?: { id: string; size: number; data: Float32Array } | null
}

/** Stats read back from the linear float framebuffer (headroom verification). */
export interface FboStats {
  width: number
  height: number
  max: number
  min: number
  /** True when any RGB component exceeds 1.0 — i.e. the float buffer kept headroom. */
  headroom: boolean
}

interface TexEntry {
  tex: WebGLTexture
  width: number
  height: number
  /** True when the texture holds linear data (native f16) — shader skips sRGB→linear. */
  linear: boolean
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

/**
 * Two-pass WebGL2 renderer.
 *   1. Develop pass  — runs the stage chain into an offscreen RGBA16F framebuffer
 *      in linear light (headroom > 1.0 preserved).
 *   2. Display pass  — tone-maps that float buffer to the 8-bit canvas (sRGB OETF).
 * Export (Phase 3) will read the float framebuffer directly, so preview and
 * export share the one develop shader.
 */
export class GLRenderer {
  readonly canvas: HTMLCanvasElement
  private gl: WebGL2RenderingContext
  private program: WebGLProgram
  private displayProgram: WebGLProgram
  private uniforms = new Map<string, WebGLUniformLocation | null>()
  private uFbo: WebGLUniformLocation | null
  private textures = new Map<string, TexEntry>()
  private curveTex: WebGLTexture
  private curveKey = ''
  private lut3dTex: WebGLTexture
  private lutKey = ''
  private tick = 0
  // Offscreen linear float framebuffer (the develop-pass target).
  private fbo: WebGLFramebuffer | null = null
  private fboTex: WebGLTexture | null = null
  private fboW = 0
  private fboH = 0

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', {
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
      antialias: false,
    })
    if (!gl) throw new Error('WebGL2 is required but not available in this browser')
    this.gl = gl

    // RGBA16F must be color-renderable before we attach it to a framebuffer.
    if (
      !gl.getExtension('EXT_color_buffer_float') &&
      !gl.getExtension('EXT_color_buffer_half_float')
    ) {
      throw new Error('WebGL2 float render targets (EXT_color_buffer_float) are not available')
    }

    this.program = this.buildProgram(VERTEX_SHADER, FRAGMENT_SHADER)
    this.displayProgram = this.buildProgram(DISPLAY_VERTEX_SHADER, DISPLAY_FRAGMENT_SHADER)
    this.uFbo = gl.getUniformLocation(this.displayProgram, 'uFbo')

    // Fullscreen quad. Both programs bind aPos to location 0, so one setup serves both.
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    )
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

    this.curveTex = this.createLutTexture()
    this.lut3dTex = this.createLut3dTexture()
  }

  private buildProgram(vsrc: string, fsrc: string): WebGLProgram {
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
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsrc))
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsrc))
    // Pin aPos to attribute 0 so a single vertex-attrib setup drives both programs.
    gl.bindAttribLocation(prog, 0, 'aPos')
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

  /** (Re)create the linear RGBA16F framebuffer when the output size changes. */
  private ensureFbo(w: number, h: number) {
    const gl = this.gl
    if (this.fbo && this.fboW === w && this.fboH === h) return
    if (!this.fboTex) this.fboTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.fboTex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    // Display pass samples 1:1, so nearest is exact and needs no float-linear ext.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
    if (!this.fbo) this.fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex, 0)
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER)
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('Float framebuffer incomplete: 0x' + status.toString(16))
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.fboW = w
    this.fboH = h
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

  /** A 3D LUT texture (profile/film-sim), trilinear-filtered. Starts as identity. */
  private createLut3dTexture(): WebGLTexture {
    const gl = this.gl
    const tex = gl.createTexture()
    if (!tex) throw new Error('Failed to create 3D LUT texture')
    this.lut3dTex = tex
    gl.bindTexture(gl.TEXTURE_3D, tex)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    const id = identityLut(2)
    this.uploadLut3d(id.size, id.data)
    return tex
  }

  /** Upload a 3D LUT (RGB floats, red-fastest) as an `RGBA8` 3D texture. */
  private uploadLut3d(size: number, data: Float32Array) {
    const gl = this.gl
    const n = size
    const rgba = new Uint8Array(n * n * n * 4)
    for (let i = 0; i < n * n * n; i++) {
      rgba[i * 4] = Math.round(Math.min(1, Math.max(0, data[i * 3])) * 255)
      rgba[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, data[i * 3 + 1])) * 255)
      rgba[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, data[i * 3 + 2])) * 255)
      rgba[i * 4 + 3] = 255
    }
    gl.bindTexture(gl.TEXTURE_3D, this.lut3dTex)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, n, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
  }

  /** Swap the active profile LUT (no-op if the same id is already uploaded). */
  private setLut(id: string, size: number, data: Float32Array) {
    if (id === this.lutKey) return
    this.uploadLut3d(size, data)
    this.lutKey = id
  }

  /** Upload (or fetch cached) texture for an image, keyed by photo id. */
  setImage(key: string, source: SourceImage): TexEntry {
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
    if (source.kind === 'f16') {
      // Native RAW: 16-bit linear, uploaded losslessly as RGBA16F / HALF_FLOAT.
      // (Linear filtering of half-float textures is core in WebGL2.)
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA16F,
        source.width,
        source.height,
        0,
        gl.RGBA,
        gl.HALF_FLOAT,
        source.data,
      )
    } else {
      // 8-bit sRGB (web imports/samples); the develop shader linearizes it.
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source.bitmap)
    }
    const entry: TexEntry = {
      tex,
      width: source.width,
      height: source.height,
      linear: source.kind === 'f16',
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
    const w = this.canvas.width
    const h = this.canvas.height
    const e = opts.before ? { ...defaultEdits(), crop: edits.crop } : edits

    // --- Develop pass: stage chain -> linear RGBA16F framebuffer.
    this.ensureFbo(w, h)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.viewport(0, 0, w, h)
    gl.useProgram(this.program)

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, entry.tex)
    gl.uniform1i(this.loc('uImage'), 0)
    // Native f16 sources are already linear; tell the shader to skip sRGB→linear
    // on sample (it re-derives the perceptual carrier instead).
    gl.uniform1f(this.loc('uInputLinear'), entry.linear ? 1 : 0)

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

    // Profile / film-sim 3D LUT on texture unit 2 (off for the Before view).
    const activeLut = opts.before ? null : (opts.lut ?? null)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_3D, this.lut3dTex)
    gl.uniform1i(this.loc('uLut'), 2)
    if (activeLut) {
      this.setLut(activeLut.id, activeLut.size, activeLut.data)
      gl.uniform1f(this.loc('uUseLut'), 1)
      gl.uniform1f(this.loc('uLutSize'), activeLut.size)
    } else {
      gl.uniform1f(this.loc('uUseLut'), 0)
    }

    const crop = !opts.ignoreCrop && e.crop ? e.crop : { x: 0, y: 0, w: 1, h: 1 }
    gl.uniform4f(this.loc('uCrop'), crop.x, crop.y, crop.w, crop.h)
    gl.uniform2f(this.loc('uTexel'), 1 / entry.width, 1 / entry.height)
    // Tiled export: derive the fragment's full-image coordinate from integer
    // pixel offsets (see the shader's fUv), so each tile is bit-identical to the
    // whole-image render. Whole-image render: offset 0, full size = canvas size.
    gl.uniform4f(this.loc('uTileRect'), opts.tile?.x0 ?? 0, opts.tile?.y0 ?? 0, w, h)
    gl.uniform2f(this.loc('uFullSize'), opts.tile?.fullW ?? w, opts.tile?.fullH ?? h)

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
    gl.uniform1fv(
      this.loc('uHslHue'),
      e.hsl.hue.map((v) => v / 100),
    )
    gl.uniform1fv(
      this.loc('uHslSat'),
      e.hsl.sat.map((v) => v / 100),
    )
    gl.uniform1fv(
      this.loc('uHslLum'),
      e.hsl.lum.map((v) => v / 100),
    )
    gl.uniform1fv(this.loc('uBandHues'), HSL_BAND_HUES)

    this.setColorGrade(e)
    this.setMasks(opts.ignoreCrop ? { ...e, masks: [] } : e)

    gl.drawArrays(gl.TRIANGLES, 0, 6)

    // --- Display pass: linear float buffer -> sRGB 8-bit canvas.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, w, h)
    gl.useProgram(this.displayProgram)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.fboTex)
    gl.uniform1i(this.uFbo, 0)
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

  /** Current GL error code (0 = none). For verification of a clean render. */
  glError(): number {
    return this.gl.getError()
  }

  /**
   * Read the linear develop framebuffer back as raw RGBA half-float bit patterns
   * (`Uint16Array`, length `w*h*4`, bottom-origin). This is the lossless 16-bit
   * develop result — the export path applies the output transform to it, and the
   * headroom test inspects it. Returns an empty array if no FBO exists yet.
   */
  readFboHalf(): { data: Uint16Array; width: number; height: number } {
    const gl = this.gl
    if (!this.fbo || this.fboW === 0) return { data: new Uint16Array(0), width: 0, height: 0 }
    const w = this.fboW
    const h = this.fboH
    const data = new Uint16Array(w * h * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.HALF_FLOAT, data)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return { data, width: w, height: h }
  }

  /**
   * Read back the linear float framebuffer and report component range. Used by
   * the headroom test to confirm values > 1.0 survive in RGBA16F (in 8-bit they
   * would be clamped). Diagnostic only — not on the hot path.
   */
  fboStats(): FboStats {
    const { data, width, height } = this.readFboHalf()
    let max = -Infinity
    let min = Infinity
    for (let i = 0; i < data.length; i++) {
      if (i % 4 === 3) continue // skip alpha
      const v = halfToFloat(data[i])
      if (v > max) max = v
      if (v < min) min = v
    }
    if (!data.length) return { width: 0, height: 0, max: 0, min: 0, headroom: false }
    return { width, height, max, min, headroom: max > 1.0 }
  }

  dispose() {
    const gl = this.gl
    for (const key of [...this.textures.keys()]) this.dropImage(key)
    if (this.fbo) gl.deleteFramebuffer(this.fbo)
    if (this.fboTex) gl.deleteTexture(this.fboTex)
    gl.deleteTexture(this.curveTex)
    gl.deleteTexture(this.lut3dTex)
    gl.deleteProgram(this.program)
    gl.deleteProgram(this.displayProgram)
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
