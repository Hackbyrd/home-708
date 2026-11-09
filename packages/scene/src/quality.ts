import {
  PCFShadowMap,
  PCFSoftShadowMap,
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

export function resolvePixelRatio(
  preset: QualityPreset,
  devicePixelRatio = 1,
  adaptiveScale = 1,
  limits?: QualityLimits,
): number {
  const profile = QUALITY_PROFILES[preset];
  const maxPixelRatio = Math.min(profile.maxPixelRatio, limits?.maxPixelRatio ?? Infinity);
  return Math.max(
    Math.min(profile.minPixelRatio, maxPixelRatio),
    Math.min(maxPixelRatio, devicePixelRatio * adaptiveScale),
  );
}

export function resolveShadowMapSize(preset: QualityPreset, limits?: QualityLimits): number {
  return Math.min(QUALITY_PROFILES[preset].shadowMapSize, limits?.shadowMapSize ?? Infinity);
}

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
  renderer.setPixelRatio(ratio);
  renderer.shadowMap.enabled = profile.shadows;
  renderer.shadowMap.type = profile.softShadows ? PCFSoftShadowMap : PCFShadowMap;
  sun.castShadow = profile.shadows;
  if (sun.shadow.mapSize.x !== shadowMapSize) {
    sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
  }
  return ratio;
}

export class AdaptiveQuality {
  private sampleTime = 0;
  private frames = 0;
  private cooldown = 0;
  private scale = 1;
  private readonly onScale: (scale: number) => void;
  private preset: QualityPreset;

  constructor(
    onScale: (scale: number) => void,
    preset: QualityPreset,
  ) {
    this.onScale = onScale;
    this.preset = preset;
  }

  setPreset(preset: QualityPreset): void {
    this.preset = preset;
    this.scale = 1;
    this.reset();
    this.onScale(this.scale);
  }

  sample(deltaSeconds: number): void {
    this.sampleTime += deltaSeconds;
    this.frames++;
    this.cooldown = Math.max(0, this.cooldown - deltaSeconds);
    if (this.sampleTime < 2 || this.cooldown > 0) return;

    const fps = this.frames / this.sampleTime;
    const target = QUALITY_PROFILES[this.preset].targetFps;
    const next =
      fps < target * 0.78 ? Math.max(0.62, this.scale - 0.1)
      : fps > target * 1.08 ? Math.min(1, this.scale + 0.05)
      : this.scale;

    this.reset();
    if (next !== this.scale) {
      this.scale = next;
      this.cooldown = 3;
      this.onScale(next);
    }
  }

  getScale(): number {
    return this.scale;
  }

  private reset(): void {
    this.sampleTime = 0;
    this.frames = 0;
  }
}
