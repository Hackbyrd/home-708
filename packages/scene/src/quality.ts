import {
  PCFShadowMap,
  type DirectionalLight,
  type WebGLRenderer,
} from 'three';
import type { QualityPreset } from './types.js';

export interface QualityProfile {
  maxPixelRatio: number;
  minPixelRatio: number;
  shadows: boolean;
  softShadows: boolean;
  shadowMapSize: number;
  targetFps: number;
}

export const QUALITY_PROFILES: Readonly<Record<QualityPreset, QualityProfile>> = {
  low: {
    maxPixelRatio: 1,
    minPixelRatio: 0.75,
    shadows: false,
    softShadows: false,
    shadowMapSize: 512,
    targetFps: 30,
  },
  balanced: {
    maxPixelRatio: 1.5,
    minPixelRatio: 0.85,
    shadows: true,
    softShadows: true,
    shadowMapSize: 2048,
    targetFps: 50,
  },
  high: {
    maxPixelRatio: 2,
    minPixelRatio: 1,
    shadows: true,
    softShadows: true,
    shadowMapSize: 4096,
    targetFps: 58,
  },
};

/**
 * Hard ceilings applied on top of any preset for phones, tablets and other
 * memory-constrained devices. Mobile browsers reclaim the WebGL context long
 * before a desktop GPU would, and a 4096-pixel shadow map plus a 2x-resolution
 * post-processing chain is most of that budget on its own.
 */
export interface QualityLimits {
  maxPixelRatio: number;
  shadowMapSize: number;
}

export const CONSTRAINED_LIMITS: Readonly<QualityLimits> = {
  maxPixelRatio: 1.5,
  shadowMapSize: 2048,
};

type DeviceWindow = {
  matchMedia?: (query: string) => { matches: boolean };
  screen?: { width?: number; height?: number };
  navigator?: {
    userAgent?: string;
    platform?: string;
    maxTouchPoints?: number;
    deviceMemory?: number;
  };
};

/** True for phones, tablets and devices reporting 4 GB of memory or less. */
export function detectConstrainedDevice(win: DeviceWindow): boolean {
  const nav = win.navigator ?? {};
  const coarse = win.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  const shortSide = Math.min(win.screen?.width ?? Infinity, win.screen?.height ?? Infinity);
  const touchPhone = coarse && shortSide < 1024;
  const lowMemory = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4;
  const appleTouch = /iPhone|iPad|iPod/.test(nav.userAgent ?? '')
    || (nav.platform === 'MacIntel' && (nav.maxTouchPoints ?? 0) > 1);
  return touchPhone || lowMemory || appleTouch;
}

/** Lowest pixel ratio a preset may be scaled down to on this display. */
function pixelRatioFloor(preset: QualityPreset, limits?: QualityLimits): number {
  const profile = QUALITY_PROFILES[preset];
  return Math.min(profile.minPixelRatio, limits?.maxPixelRatio ?? Infinity, profile.maxPixelRatio);
}

/** Pixel ratio a preset renders at before adaptive scaling. */
function pixelRatioCeiling(preset: QualityPreset, devicePixelRatio: number, limits?: QualityLimits): number {
  const profile = QUALITY_PROFILES[preset];
  return Math.min(profile.maxPixelRatio, limits?.maxPixelRatio ?? Infinity, devicePixelRatio);
}

/**
 * The adaptive scale multiplies the ratio the preset actually renders at (the
 * device ratio after the preset and device ceilings), so every step changes
 * the resolution. Scaling the raw device ratio instead left a 3x phone pinned
 * at its ceiling however low the scale went.
 */
export function resolvePixelRatio(
  preset: QualityPreset,
  devicePixelRatio = 1,
  adaptiveScale = 1,
  limits?: QualityLimits,
): number {
  const ceiling = pixelRatioCeiling(preset, devicePixelRatio, limits);
  const ratio = Math.max(pixelRatioFloor(preset, limits), ceiling * adaptiveScale);
  return Math.round(ratio * 1000) / 1000;
}

/**
 * Smallest adaptive scale that still lowers the resolution; below it the
 * preset's minimum pixel ratio takes over and further steps would be no-ops.
 */
export function resolveMinAdaptiveScale(
  preset: QualityPreset,
  devicePixelRatio = 1,
  limits?: QualityLimits,
): number {
  const ceiling = pixelRatioCeiling(preset, devicePixelRatio, limits);
  const floor = pixelRatioFloor(preset, limits);
  return ceiling > floor ? floor / ceiling : 1;
}

export function resolveShadowMapSize(preset: QualityPreset, limits?: QualityLimits): number {
  return Math.min(QUALITY_PROFILES[preset].shadowMapSize, limits?.shadowMapSize ?? Infinity);
}

/**
 * Applies a preset to the renderer and sun. Every write is guarded: setting
 * the pixel ratio resizes (and clears) the drawing buffer even when the value
 * is unchanged, and this runs again for each adaptive step and resize.
 */
export function applyQuality(
  renderer: WebGLRenderer,
  sun: DirectionalLight,
  preset: QualityPreset,
  adaptiveScale = 1,
  devicePixelRatio = globalThis.devicePixelRatio ?? 1,
  limits?: QualityLimits,
): number {
  const profile = QUALITY_PROFILES[preset];
  const ratio = resolvePixelRatio(preset, devicePixelRatio, adaptiveScale, limits);
  const shadowMapSize = resolveShadowMapSize(preset, limits);
  if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  renderer.shadowMap.enabled = profile.shadows;
  // Three r185 folds the soft variant into PCFShadowMap (and warns on every
  // frame it is asked for the old name), so both profile flavours map to it.
  renderer.shadowMap.type = PCFShadowMap;
  sun.castShadow = profile.shadows;
  if (sun.shadow.mapSize.x !== shadowMapSize) {
    sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
  }
  if (!profile.shadows && sun.shadow.map) {
    // Smooth never samples the map; release it rather than keep it resident.
    sun.shadow.map.dispose();
    sun.shadow.map = null;
  }
  return ratio;
}

export interface AdaptiveQualityOptions {
  /** Seconds ignored after start and after a preset change (shader compiles, first uploads). */
  warmupSeconds: number;
  /** Seconds ignored after a stall, a tab refocus or any `pause()`. */
  graceSeconds: number;
  /** Seconds ignored after a scale change while render targets are reallocated. */
  settleSeconds: number;
  /** Length of one measurement window. */
  windowSeconds: number;
  /** A single frame longer than this is a hitch or a hidden tab, not load. */
  stallSeconds: number;
  /** Consecutive slow windows required before stepping down. */
  slowWindows: number;
  /** A window is slow below `targetFps * slowRatio`. */
  slowRatio: number;
  /** A window is healthy at or above `targetFps * healthyRatio`. */
  healthyRatio: number;
  /** A step down is kept only if it raises the frame rate by this factor. */
  minGain: number;
  /** Size of one scale step. */
  step: number;
  /** Lowest scale ever used. */
  minScale: number;
  /** Healthy seconds required before the first attempt to step back up. */
  upgradeAfterSeconds: number;
  /** The wait doubles after each upgrade that did not hold, up to this. */
  maxUpgradeAfterSeconds: number;
  /** Seconds to leave the scale alone after a step down that did not help. */
  ineffectiveHoldSeconds: number;
  /** Upgrades that may fail to hold before the scale is left where it is. */
  maxFailedUpgrades: number;
}

export const ADAPTIVE_QUALITY_DEFAULTS: Readonly<AdaptiveQualityOptions> = {
  warmupSeconds: 4,
  graceSeconds: 2,
  settleSeconds: 1,
  windowSeconds: 1.5,
  stallSeconds: 0.25,
  slowWindows: 2,
  slowRatio: 0.8,
  healthyRatio: 0.95,
  minGain: 1.05,
  step: 0.1,
  minScale: 0.6,
  upgradeAfterSeconds: 20,
  maxUpgradeAfterSeconds: 300,
  ineffectiveHoldSeconds: 60,
  maxFailedUpgrades: 3,
};

/**
 * Lowers the render resolution under sustained load and restores it rarely.
 *
 * It is fed real elapsed frame times. It ignores warm-up, hitches and hidden
 * tabs, steps down only after several consecutive slow windows, undoes a step
 * that bought no frame rate (the scene was CPU or vsync bound, so resolution
 * was never the problem), and waits progressively longer before each attempt
 * to step back up, so the picture settles instead of pumping. A machine that
 * cannot hold the higher resolution after a few attempts keeps the lower one
 * until the preset, the canvas size or the tab's visibility changes.
 */
export class AdaptiveQuality {
  private readonly onScale: (scale: number) => void;
  private readonly options: AdaptiveQualityOptions;
  private preset: QualityPreset;
  private scale = 1;
  private floor: number;
  private holdoff: number;
  private windowTime = 0;
  private windowFrames = 0;
  private slowStreak = 0;
  private healthySeconds = 0;
  private upgradeDelay: number;
  private downLock = 0;
  private ineffectiveSteps = 0;
  private failedUpgrades = 0;
  /** The last change was a step up that has not yet proven it can hold. */
  private trial = false;
  /** Set after a step down until the next window confirms it helped. */
  private verify: { baselineFps: number; previousScale: number } | null = null;

  constructor(
    onScale: (scale: number) => void,
    preset: QualityPreset,
    options: Partial<AdaptiveQualityOptions> = {},
  ) {
    this.onScale = onScale;
    this.preset = preset;
    this.options = { ...ADAPTIVE_QUALITY_DEFAULTS, ...options };
    this.floor = this.options.minScale;
    this.holdoff = this.options.warmupSeconds;
    this.upgradeDelay = this.options.upgradeAfterSeconds;
  }

  /** Starts over at full resolution; reports only if the scale actually changed. */
  setPreset(preset: QualityPreset): void {
    this.preset = preset;
    this.resetWindow();
    this.holdoff = this.options.warmupSeconds;
    this.slowStreak = 0;
    this.healthySeconds = 0;
    this.upgradeDelay = this.options.upgradeAfterSeconds;
    this.downLock = 0;
    this.ineffectiveSteps = 0;
    this.failedUpgrades = 0;
    this.trial = false;
    this.verify = null;
    if (this.scale !== 1) {
      this.scale = 1;
      this.onScale(1);
    }
  }

  /**
   * The display decides how far scaling is useful (see resolveMinAdaptiveScale).
   * Never raises the resolution by itself: a scale already below the new floor
   * is only clamped up to it.
   */
  setMinScale(minScale: number): void {
    this.floor = Math.min(1, Math.max(this.options.minScale, roundScale(minScale)));
    if (this.scale < this.floor) this.change(this.floor);
  }

  /**
   * The load may have changed (another canvas size, the tab came back): a
   * machine that could not hold a higher resolution may try again, starting
   * from the shortest wait.
   */
  allowUpgrades(): void {
    this.failedUpgrades = 0;
    this.upgradeDelay = this.options.upgradeAfterSeconds;
    this.healthySeconds = 0;
  }

  /** Ignore the next seconds: a compile, a refocus or a reallocation is about to distort timing. */
  pause(seconds = this.options.graceSeconds): void {
    this.holdoff = Math.max(this.holdoff, seconds);
    this.resetWindow();
    this.slowStreak = 0;
    this.verify = null;
  }

  /** Feed the real (unclamped) time since the previous rendered frame. */
  sample(deltaSeconds: number): void {
    if (!(deltaSeconds > 0)) return;
    const options = this.options;
    if (deltaSeconds > options.stallSeconds) {
      this.pause(options.graceSeconds);
      return;
    }
    if (this.holdoff > 0) {
      this.holdoff -= deltaSeconds;
      return;
    }
    this.windowTime += deltaSeconds;
    this.windowFrames++;
    if (this.windowTime < options.windowSeconds) return;

    const elapsed = this.windowTime;
    const fps = this.windowFrames / elapsed;
    this.resetWindow();
    this.downLock = Math.max(0, this.downLock - elapsed);
    const target = QUALITY_PROFILES[this.preset].targetFps;

    if (this.verify) {
      const { baselineFps, previousScale } = this.verify;
      this.verify = null;
      if (fps < baselineFps * options.minGain) {
        // Fewer pixels bought nothing: give the resolution back and stop trying.
        this.ineffectiveSteps++;
        this.downLock = this.ineffectiveSteps >= 2 ? Infinity : options.ineffectiveHoldSeconds;
        this.slowStreak = 0;
        this.trial = false;
        this.change(previousScale);
        return;
      }
    }

    const slow = fps < target * options.slowRatio;
    if (slow) {
      this.slowStreak++;
      this.healthySeconds = 0;
    } else {
      this.slowStreak = 0;
      this.healthySeconds = fps >= target * options.healthyRatio ? this.healthySeconds + elapsed : 0;
    }

    if (slow && this.slowStreak >= options.slowWindows && this.scale > this.floor && this.downLock <= 0) {
      if (this.trial) {
        // The last step up did not hold; wait twice as long before the next one.
        this.upgradeDelay = Math.min(options.maxUpgradeAfterSeconds, this.upgradeDelay * 2);
        this.failedUpgrades++;
        this.trial = false;
      }
      const steps = fps < target * 0.5 ? 2 : 1;
      const previousScale = this.scale;
      this.slowStreak = 0;
      this.change(Math.max(this.floor, roundScale(this.scale - steps * options.step)));
      this.verify = { baselineFps: fps, previousScale };
      return;
    }

    if (this.trial && this.healthySeconds >= 2 * options.windowSeconds) this.trial = false;
    // Every failed attempt reallocates the render targets twice; stop asking.
    const mayUpgrade = this.failedUpgrades < options.maxFailedUpgrades;
    if (!slow && mayUpgrade && this.scale < 1 && this.healthySeconds >= this.upgradeDelay) {
      this.change(Math.min(1, roundScale(this.scale + options.step)));
      this.trial = true;
    }
  }

  getScale(): number {
    return this.scale;
  }

  private change(next: number): void {
    if (next === this.scale) return;
    this.scale = next;
    this.holdoff = Math.max(this.holdoff, this.options.settleSeconds);
    this.healthySeconds = 0;
    this.verify = null;
    this.resetWindow();
    this.onScale(next);
  }

  private resetWindow(): void {
    this.windowTime = 0;
    this.windowFrames = 0;
  }
}

function roundScale(value: number): number {
  return Math.round(value * 100) / 100;
}
