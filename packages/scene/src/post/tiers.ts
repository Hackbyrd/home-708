import type { QualityPreset } from '../types.js';

/**
 * What the post chain does for one quality preset on one class of device.
 * Kept free of three.js so the budget can be unit-tested without a GPU.
 */
export interface PostTier {
  /** Multisample count requested for the HDR scene target (0 = none). */
  samples: number;
  /** Post antialiasing, used only when the scene target is not multisampled. */
  fxaa: boolean;
  ao: AoTier | null;
  bloom: BloomTier;
}

export interface AoTier {
  /** Depth taps per half-resolution pixel. */
  taps: number;
  /** Spiral turns for the tap pattern; coprime with `taps` so arms do not line up. */
  turns: number;
  /** Half-width, in half-resolution pixels, of the depth-aware blur. */
  blurRadius: number;
}

export interface BloomTier {
  strength: number;
  /** The first bloom level is 1/divisor of the frame in each dimension. */
  divisor: 2 | 4;
  /**
   * Blur kernel radius, in texels, of each level; every level is half the
   * size of the one before.
   */
  radii: readonly number[];
}

/** World-space ambient occlusion tuning. The scene is measured in feet. */
export const AO_SETTINGS = {
  /** Reach of a contact shadow: about a chair leg to a skirting board. */
  radius: 1.5,
  /**
   * Kept as light as the SSAO pass Detailed used to have: it grounds furniture
   * and deepens corners without greying upholstery or planting.
   */
  intensity: 0.3,
  /** Floor for the occlusion term, so creases never go black. */
  minimum: 0.55,
  bias: 0.03,
  /** Largest screen radius as a fraction of the frame height (keeps close-ups cheap). */
  maxScreenRadius: 0.07,
  /** Occlusion fades out before the distance fog starts (fog begins at 200 ft). */
  fadeStart: 130,
  fadeEnd: 190,
} as const;

/**
 * The bloom is the one the app has always had (three's UnrealBloomPass at
 * threshold 1.05, radius 0.3), computed here without the composer: whatever is
 * brighter than the threshold is blurred at five sizes and added back. The
 * widest level is a haze a few hundred pixels across; it is what makes lamps
 * glow in the evening and gives sunlit snow and white brick their soft edge,
 * so the levels and weights are kept exactly.
 */
export const BLOOM_SETTINGS = {
  /** Scene-linear luminance above which a pixel blooms, with its whole colour. */
  threshold: 1.05,
  smoothWidth: 0.01,
  /** Blend between tight (0) and wide (1) weighting of the levels. */
  radius: 0.3,
  /** Weight of each level before the radius blend, tightest first. */
  factors: [1, 0.8, 0.6, 0.4, 0.2],
  /** UnrealBloomPass multiplies its strength by this. */
  gain: 3,
} as const;

/** Kernel radii of UnrealBloomPass (three r185), whose first level is half the frame. */
const BLOOM_RADII: readonly number[] = [6, 10, 14, 18, 22];
/**
 * The same five blurs started at a quarter of the frame: half the radius on a
 * grid twice as coarse covers the same part of the screen with a quarter of
 * the memory.
 */
const BLOOM_RADII_QUARTER: readonly number[] = [3, 5, 7, 9, 11];

/** Weight of a bloom level in the final image for a tier strength of 1. */
export function bloomLevelWeight(level: number): number {
  const factor = BLOOM_SETTINGS.factors[level] ?? 0;
  return BLOOM_SETTINGS.gain * (factor + (1.2 - 2 * factor) * BLOOM_SETTINGS.radius);
}

/** Frames above this pixel count drop from 4 to 2 samples to bound MSAA memory (for tiers that multisample). */
export const MSAA_FULL_SAMPLE_PIXELS = 4_500_000;

export function resolvePostTier(preset: QualityPreset, constrained: boolean): PostTier | null {
  if (preset === 'low') return null;
  const high = preset === 'high';
  const strength = high ? 0.12 : 0.06;
  if (constrained) {
    // Phones and tablets: no multisampled HDR target, the bloom at a quarter
    // of the frame, and ambient occlusion only when Detailed is asked for.
    return {
      samples: 0,
      fxaa: true,
      ao: high ? { taps: 8, turns: 3, blurRadius: 3 } : null,
      bloom: { strength, divisor: 4, radii: BLOOM_RADII_QUARTER },
    };
  }
  // Desktops run the chain the app has always had, in one scene pass: bloom
  // and FXAA, plus ambient occlusion on Detailed. A multisampled scene target
  // is supported (`samples`) but not used: with it the hairline gaps where
  // wall segments meet, which FXAA blurs away, show on every wall.
  return {
    samples: 0,
    fxaa: true,
    ao: high ? { taps: 16, turns: 7, blurRadius: 4 } : null,
    bloom: { strength, divisor: 2, radii: BLOOM_RADII },
  };
}

export function resolveSampleCount(tier: PostTier, width: number, height: number): number {
  if (tier.samples <= 2) return tier.samples;
  return width * height > MSAA_FULL_SAMPLE_PIXELS ? 2 : tier.samples;
}

/** Drawing-buffer size for a CSS size and pixel ratio, rounded as WebGLRenderer.setSize does. */
export function pixelSize(width: number, height: number, pixelRatio: number): [number, number] {
  const ratio = Math.max(0.5, pixelRatio);
  return [Math.max(1, Math.floor(width * ratio)), Math.max(1, Math.floor(height * ratio))];
}

export function halfSize(width: number, height: number): [number, number] {
  return [Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2))];
}

/** Size of every bloom level, rounded the way UnrealBloomPass rounds. */
export function bloomSizes(tier: BloomTier, width: number, height: number): Array<[number, number]> {
  const sizes: Array<[number, number]> = [];
  let w = Math.max(1, Math.round(width / tier.divisor));
  let h = Math.max(1, Math.round(height / tier.divisor));
  for (let level = 0; level < tier.radii.length; level++) {
    sizes.push([w, h]);
    w = Math.max(1, Math.round(w / 2));
    h = Math.max(1, Math.round(h / 2));
  }
  return sizes;
}

const RGBA16F = 8;
const RGBA8 = 4;
const DEPTH24 = 4;

/** Approximate GPU bytes held by the post chain's render targets. */
export function estimatePostMemory(tier: PostTier | null, width: number, height: number): number {
  if (!tier) return 0;
  const pixels = width * height;
  const samples = resolveSampleCount(tier, width, height);
  // Resolved colour plus depth, and the multisampled copies of both.
  let bytes = pixels * (RGBA16F + DEPTH24) * (1 + samples);
  if (tier.fxaa && samples === 0) bytes += pixels * RGBA8;
  if (tier.ao) {
    const [w, h] = halfSize(width, height);
    bytes += 2 * w * h * RGBA8;
  }
  // The bright pass, then a horizontal and a vertical blur target per level.
  const levels = bloomSizes(tier.bloom, width, height);
  bytes += levels[0]![0] * levels[0]![1] * RGBA16F;
  for (const [w, h] of levels) bytes += 2 * w * h * RGBA16F;
  return bytes;
}

/**
 * The chain this pipeline replaced (EffectComposer with two full-size HDR
 * buffers, UnrealBloomPass, and SSAOPass on Detailed). Kept as the yardstick
 * for the constrained-device memory budget.
 */
export function estimateLegacyPostMemory(preset: QualityPreset, width: number, height: number): number {
  if (preset === 'low') return 0;
  const pixels = width * height;
  let bytes = 2 * pixels * (RGBA16F + DEPTH24);
  // UnrealBloomPass: a half-size bright target plus two targets per mip, five mips.
  let w = Math.round(width / 2);
  let h = Math.round(height / 2);
  bytes += w * h * RGBA16F;
  for (let mip = 0; mip < 5; mip++) {
    bytes += 2 * w * h * RGBA16F;
    w = Math.round(w / 2);
    h = Math.round(h / 2);
  }
  // SSAOPass: normals with a depth texture, occlusion and blur, all full size.
  if (preset === 'high') bytes += pixels * (3 * RGBA16F + DEPTH24);
  return bytes;
}
