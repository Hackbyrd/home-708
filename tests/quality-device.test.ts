import { describe, expect, it } from 'vitest'
import {
  CONSTRAINED_LIMITS,
  detectConstrainedDevice,
  resolveMinAdaptiveScale,
  resolvePixelRatio,
  resolveShadowMapSize,
} from '../packages/scene/src/quality'
import { defaultQualityPreset, detectConstrainedDevice as detectInApp } from '../apps/web/src/device'

const phone = {
  matchMedia: (query: string) => ({ matches: query === '(pointer: coarse)' }),
  screen: { width: 390, height: 844 },
  navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14) Mobile Safari', maxTouchPoints: 5 },
}
const iPadDesktopUa = {
  matchMedia: () => ({ matches: false }),
  screen: { width: 1024, height: 1366 },
  navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', platform: 'MacIntel', maxTouchPoints: 5 },
}
const desktop = {
  matchMedia: () => ({ matches: false }),
  screen: { width: 2560, height: 1440 },
  navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome', platform: 'MacIntel', maxTouchPoints: 0, deviceMemory: 8 },
}
const touchLaptop = { ...desktop, matchMedia: (query: string) => ({ matches: query === '(pointer: coarse)' }) }
const lowMemoryLaptop = { ...desktop, navigator: { ...desktop.navigator, deviceMemory: 4 } }

describe('constrained device detection', () => {
  it('flags phones, iPads with desktop user agents, and low-memory machines', () => {
    for (const detect of [detectConstrainedDevice, detectInApp]) {
      expect(detect(phone)).toBe(true)
      expect(detect(iPadDesktopUa)).toBe(true)
      expect(detect(lowMemoryLaptop)).toBe(true)
      expect(detect(desktop)).toBe(false)
      expect(detect(touchLaptop)).toBe(false)
      expect(detect({})).toBe(false)
    }
  })

  it('starts constrained devices on Smooth and everything else on Balanced', () => {
    expect(defaultQualityPreset(phone)).toBe('low')
    expect(defaultQualityPreset(desktop)).toBe('balanced')
  })
})

describe('quality ceilings', () => {
  it('caps the pixel ratio and shadow map for constrained devices in every preset', () => {
    expect(resolvePixelRatio('high', 3)).toBe(2)
    expect(resolvePixelRatio('high', 3, 1, CONSTRAINED_LIMITS)).toBe(1.5)
    expect(resolvePixelRatio('balanced', 3, 1, CONSTRAINED_LIMITS)).toBe(1.5)
    expect(resolvePixelRatio('low', 3, 1, CONSTRAINED_LIMITS)).toBe(1)
    expect(resolveShadowMapSize('high')).toBe(4096)
    expect(resolveShadowMapSize('high', CONSTRAINED_LIMITS)).toBe(2048)
    expect(resolveShadowMapSize('low', CONSTRAINED_LIMITS)).toBe(512)
  })

  it('scales the capped ratio, so every adaptive step lowers the resolution down to the preset floor', () => {
    // A 3x phone renders at the 1.5 ceiling; scaling used to multiply the raw
    // device ratio and never got below that ceiling.
    expect(resolvePixelRatio('balanced', 3, 0.9, CONSTRAINED_LIMITS)).toBe(1.35)
    expect(resolvePixelRatio('balanced', 3, 0.6, CONSTRAINED_LIMITS)).toBe(0.9)
    expect(resolvePixelRatio('high', 3, 0.8, CONSTRAINED_LIMITS)).toBe(1.2)
    expect(resolvePixelRatio('high', 3, 0.5, CONSTRAINED_LIMITS)).toBe(1)
    expect(resolvePixelRatio('high', 2, 0.6, CONSTRAINED_LIMITS)).toBe(1)
    expect(resolvePixelRatio('high', 1, 0.5, CONSTRAINED_LIMITS)).toBe(1)
    expect(resolvePixelRatio('balanced', 2, 0.8)).toBe(1.2)
  })

  it('never exceeds the constrained ceiling at any adaptive scale', () => {
    for (const preset of ['low', 'balanced', 'high'] as const) {
      for (const devicePixelRatio of [1, 2, 3, 4]) {
        for (const scale of [0.6, 0.8, 1, 1.5]) {
          const ratio = resolvePixelRatio(preset, devicePixelRatio, Math.min(1, scale), CONSTRAINED_LIMITS)
          expect(ratio).toBeLessThanOrEqual(CONSTRAINED_LIMITS.maxPixelRatio)
          expect(ratio).toBeLessThanOrEqual(resolvePixelRatio(preset, devicePixelRatio, 1, CONSTRAINED_LIMITS))
        }
      }
    }
  })

  it('reports the smallest adaptive scale that still changes the resolution', () => {
    // Balanced at 1x can only go from 1 to its 0.85 floor.
    expect(resolveMinAdaptiveScale('balanced', 1)).toBeCloseTo(0.85)
    expect(resolveMinAdaptiveScale('balanced', 3, CONSTRAINED_LIMITS)).toBeCloseTo(0.85 / 1.5)
    // Detailed at 1x is already at its minimum ratio: scaling would do nothing.
    expect(resolveMinAdaptiveScale('high', 1)).toBe(1)
    expect(resolveMinAdaptiveScale('high', 2)).toBe(0.5)
    expect(resolveMinAdaptiveScale('low', 0.5)).toBe(1)
  })
})
