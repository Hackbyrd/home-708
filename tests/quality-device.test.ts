import { describe, expect, it } from 'vitest'
import {
  CONSTRAINED_LIMITS,
  detectConstrainedDevice,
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

  it('still lets adaptive scaling lower the ratio below the ceiling', () => {
    expect(resolvePixelRatio('high', 3, 0.5, CONSTRAINED_LIMITS)).toBe(1.5)
    expect(resolvePixelRatio('high', 2, 0.6, CONSTRAINED_LIMITS)).toBe(1.2)
    expect(resolvePixelRatio('high', 1, 0.5, CONSTRAINED_LIMITS)).toBe(1)
  })
})
