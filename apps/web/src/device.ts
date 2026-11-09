import type { QualityPreset } from './types'

type DeviceWindow = {
  matchMedia?: (query: string) => { matches: boolean }
  screen?: { width?: number; height?: number }
  navigator?: { userAgent?: string; platform?: string; maxTouchPoints?: number; deviceMemory?: number }
}

/**
 * Phones, tablets and devices with 4 GB of memory or less. Mirrors the scene
 * package's detection so the UI picks a preset the renderer can sustain.
 */
export function detectConstrainedDevice(win: DeviceWindow = globalThis as DeviceWindow): boolean {
  const nav = win.navigator ?? {}
  const coarse = win.matchMedia?.('(pointer: coarse)')?.matches ?? false
  const shortSide = Math.min(win.screen?.width ?? Infinity, win.screen?.height ?? Infinity)
  const touchPhone = coarse && shortSide < 1024
  const lowMemory = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4
  const appleTouch = /iPhone|iPad|iPod/.test(nav.userAgent ?? '')
    || (nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1)
  return touchPhone || lowMemory || appleTouch
}

/** Smooth on constrained devices, Balanced everywhere else. */
export function defaultQualityPreset(win: DeviceWindow = globalThis as DeviceWindow): QualityPreset {
  return detectConstrainedDevice(win) ? 'low' : 'balanced'
}
