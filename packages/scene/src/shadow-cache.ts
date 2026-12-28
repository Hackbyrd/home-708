import type { DirectionalLight, Object3D } from 'three';

/**
 * The sun does not move between time-of-day changes, so its shadow map only
 * has to be redrawn when a caster moves, appears or disappears. This keeps
 * the map and redraws it on demand: `invalidate()` marks it stale and the
 * next rendered frame refreshes it once.
 */
export class ShadowCache {
  private readonly light: DirectionalLight;
  /** Frames still owed a redraw. */
  private pending = 2;
  private signature = Number.NaN;
  private redraws = 0;

  constructor(light: DirectionalLight) {
    this.light = light;
    light.shadow.autoUpdate = false;
    light.shadow.needsUpdate = true;
  }

  /** Number of shadow-map redraws requested since the scene started. */
  get updates(): number {
    return this.redraws;
  }

  /**
   * Redraw on the next frame. Ask for two frames after the set of lights
   * changed: three builds the depth-pass shaders against the lighting of the
   * previous frame, so the second redraw compiles them while the switch is
   * still on screen instead of at the first furniture drag later on. The
   * first two frames of the scene are redrawn for the same reason.
   */
  invalidate(frames = 1): void {
    if (frames > this.pending) this.pending = frames;
  }

  /**
   * Invalidates when a cheap fingerprint of movable casters changes. This is
   * the catch-all for the layout editor, which moves furniture from its own
   * pointer and keyboard handlers without telling anyone.
   */
  track(signature: number): void {
    if (signature === this.signature) return;
    this.signature = signature;
    this.invalidate();
  }

  /**
   * Call once per frame, before rendering. Returns true when this frame
   * redraws the map. A missing map (first frame, new size, restored context)
   * always redraws: sampling a map that was never drawn shadows everything.
   */
  beforeRender(enabled: boolean): boolean {
    const shadow = this.light.shadow;
    if (!enabled) {
      // Stay stale so the map is drawn as soon as shadows come back.
      this.invalidate();
      shadow.needsUpdate = false;
      return false;
    }
    if (this.pending <= 0 && shadow.map !== null) return false;
    if (this.pending > 0) this.pending--;
    shadow.needsUpdate = true;
    this.redraws++;
    return true;
  }
}

/**
 * Fingerprint of the direct children of each root: identity, visibility,
 * transform and child count. Covers moving, rotating, resizing, mirroring,
 * hiding, adding, removing and rebuilding a piece. Allocation-free; a few
 * hundred pieces cost microseconds.
 */
export function transformSignature(roots: readonly Object3D[], seed = 0): number {
  let hash = seed;
  for (const root of roots) {
    const children = root.children;
    hash = mix(hash, children.length + (root.visible ? 0.5 : 0));
    for (let index = 0; index < children.length; index++) {
      const child = children[index]!;
      const { position, quaternion, scale } = child;
      hash = mix(hash, child.id + (child.visible ? 0.5 : 0));
      hash = mix(hash, position.x);
      hash = mix(hash, position.y);
      hash = mix(hash, position.z);
      hash = mix(hash, quaternion.x);
      hash = mix(hash, quaternion.y);
      hash = mix(hash, quaternion.z);
      hash = mix(hash, quaternion.w);
      hash = mix(hash, scale.x);
      hash = mix(hash, scale.y);
      hash = mix(hash, scale.z);
      hash = mix(hash, child.children.length);
    }
  }
  return hash;
}

// Rolling hash kept well inside the range where doubles still resolve a
// change of a thousandth of a foot.
function mix(hash: number, value: number): number {
  return (hash * 31 + value * 1009.7 + 0.123) % 1000003;
}
