import { describe, expect, it } from 'vitest'
import { parseXmp } from './xmp'
import { parsePreset } from './index'

const SAMPLE = `<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
    crs:Version="13.0"
    crs:Exposure2012="+0.75"
    crs:Contrast2012="+25"
    crs:Highlights2012="-40"
    crs:Shadows2012="+30"
    crs:Whites2012="+15"
    crs:Blacks2012="-10"
    crs:Clarity2012="+20"
    crs:Dehaze="+12"
    crs:Vibrance="+18"
    crs:Saturation="-5"
    crs:Tint="+8"
    crs:Temperature="7000"
    crs:Sharpness="60"
    crs:LuminanceSmoothing="25"
    crs:ColorNoiseReduction="30"
    crs:PostCropVignetteAmount="-22"
    crs:GrainAmount="35"
    crs:HueAdjustmentRed="+10"
    crs:SaturationAdjustmentOrange="-20"
    crs:LuminanceAdjustmentBlue="+15"
    crs:ColorGradeShadowHue="220"
    crs:ColorGradeShadowSat="30"
    crs:ColorGradeHighlightHue="40"
    crs:ColorGradeHighlightSat="25"
    crs:ColorGradeBalance="-10">
   <crs:ToneCurvePV2012>
    <rdf:Seq>
     <rdf:li>0, 10</rdf:li>
     <rdf:li>128, 140</rdf:li>
     <rdf:li>255, 245</rdf:li>
    </rdf:Seq>
   </crs:ToneCurvePV2012>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>`

describe('parseXmp', () => {
  it('maps the Basic / Detail / Effects sliders', () => {
    const s = parseXmp(SAMPLE) as Record<string, number>
    expect(s.exposure).toBeCloseTo(0.75, 4)
    expect(s.contrast).toBe(25)
    expect(s.highlights).toBe(-40)
    expect(s.shadows).toBe(30)
    expect(s.whites).toBe(15)
    expect(s.blacks).toBe(-10)
    expect(s.clarity).toBe(20)
    expect(s.dehaze).toBe(12)
    expect(s.vibrance).toBe(18)
    expect(s.saturation).toBe(-5)
    expect(s.tint).toBe(8)
    expect(s.sharpen).toBe(60)
    expect(s.lumNR).toBe(25)
    expect(s.colorNR).toBe(30)
    expect(s.vignette).toBe(-22)
    expect(s.grain).toBe(35)
  })

  it('maps Temperature (Kelvin) to an approximate temp', () => {
    // (7000 - 6500) / 60 ≈ 8
    expect((parseXmp(SAMPLE) as Record<string, number>).temp).toBe(8)
  })

  it('maps the tone curve from 0..255 to 0..1', () => {
    const curve = (parseXmp(SAMPLE) as { curve: { x: number; y: number }[] }).curve
    expect(curve).toHaveLength(3)
    expect(curve[0]).toMatchObject({ x: 0 })
    expect(curve[0].y).toBeCloseTo(10 / 255, 4)
    expect(curve[1].x).toBeCloseTo(128 / 255, 4)
    expect(curve[2].y).toBeCloseTo(245 / 255, 4)
  })

  it('maps HSL bands (Adobe order == ours) and color grading', () => {
    const s = parseXmp(SAMPLE) as {
      hsl: { hue: number[]; sat: number[]; lum: number[] }
      colorGrade: {
        shadows: { hue: number; sat: number }
        highlights: { hue: number; sat: number }
        balance: number
      }
    }
    expect(s.hsl.hue[0]).toBe(10) // Red
    expect(s.hsl.sat[1]).toBe(-20) // Orange
    expect(s.hsl.lum[5]).toBe(15) // Blue
    expect(s.colorGrade.shadows).toMatchObject({ hue: 220, sat: 30 })
    expect(s.colorGrade.highlights).toMatchObject({ hue: 40, sat: 25 })
    expect(s.colorGrade.balance).toBe(-10)
  })

  it('returns {} for non-XMP / empty input', () => {
    expect(parseXmp('<note>hello</note>')).toEqual({})
  })
})

describe('parsePreset dispatcher', () => {
  it('routes .xmp through the mapper + sanitizer and flags it approximate', () => {
    const presets = parsePreset('My Look.xmp', SAMPLE)
    expect(presets).toHaveLength(1)
    expect(presets[0].name).toBe('My Look')
    expect(presets[0].approximate).toBe(true)
    // Sanitized values survive (within slider ranges).
    expect(presets[0].settings.contrast).toBe(25)
    expect(presets[0].settings.curve).toHaveLength(3)
    expect(presets[0].settings.colorGrade?.shadows.hue).toBe(220)
  })

  it('routes native .lrwpreset JSON through the existing parser', () => {
    const json = JSON.stringify({ name: 'JSON One', settings: { exposure: 1.2, contrast: 10 } })
    const presets = parsePreset('thing.lrwpreset', json)
    expect(presets).toHaveLength(1)
    expect(presets[0].name).toBe('JSON One')
    expect(presets[0].settings.exposure).toBe(1.2)
    expect(presets[0].approximate).toBeUndefined()
  })
})
