import {
  Frustum,
  Group,
  Matrix4,
  Object3D,
  PointLight,
  Sphere,
  SpotLight,
  Vector3,
  type Camera,
} from 'three';

/**
 * Evening used to switch on every fixture light in the house at once. Each
 * visible light is one more iteration of the lighting loop in every lit
 * fragment, and the light count is baked into every lit shader, so the first
 * Evening click recompiled the whole material set for ~50 lights.
 *
 * The budget renders a fixed, small pool of point and spot lights instead.
 * The authored fixtures stay in the scene as invisible "sources"; the pool
 * lights take over the position, colour and intensity of whichever sources
 * matter most for the current view.
 *
 * The number of pool lights that are rendered is the number the shaders loop
 * over, lit or not, so it follows what is asked for in a few fixed steps: none
 * by day, four or eight point lights for a holiday set that glows by day, and
 * the whole pool in the evening. That keeps the lighting shader variants to a
 * handful for the life of the scene without making a daytime holiday pay for
 * sixteen lights when it has four.
 */

export interface LightBudgetSize {
  point: number;
  spot: number;
  /**
   * Smaller point-light counts the pool may render when few sources ask for
   * light. Defaults to 4 and 8, the two daytime holiday sets.
   */
  pointSteps?: readonly number[];
}

const DEFAULT_POINT_STEPS: readonly number[] = [4, 8];

export const DEFAULT_LIGHT_BUDGET: Readonly<LightBudgetSize> = { point: 10, spot: 6 };
/** Phones and tablets pay for every extra light across the whole screen. */
export const CONSTRAINED_LIGHT_BUDGET: Readonly<LightBudgetSize> = { point: 6, spot: 4 };

export interface LightSourceOptions {
  /** Storey the fixture belongs to, or -1 for the site and landscape. */
  level?: number;
  /** Outside the building envelope (porch lanterns, bollards, facade spots). */
  exterior?: boolean;
  /**
   * Horizontal direction the fixture is seen from (unit vector, world space).
   * A facade uplight only matters to a camera on that side of the house.
   */
  outward?: { x: number; z: number } | null;
}

/** What the viewer is looking at; drives which sources get a pool light. */
export interface LightFocus {
  camera: Camera;
  /** Orbit target, or null when the camera is the only point of interest. */
  target: Vector3 | null;
  /** Top storey shown in a peeled orbit view, or null when the house is closed. */
  peelLevel: number | null;
  /** Storey the camera is standing on when it is inside the house, else null. */
  insideLevel: number | null;
}

type BudgetLight = PointLight | SpotLight;

interface Source {
  light: BudgetLight;
  spot: boolean;
  level: number;
  exterior: boolean;
  outward: { x: number; z: number } | null;
  position: Vector3;
  target: Vector3;
  /** Peak intensity seen recently; flashing holiday lights keep a steady rank. */
  nominal: number;
  score: number;
  slot: Slot | null;
}

/**
 * Where a fixture stands relative to the building, in plan coordinates
 * (x across the front, z front to back, both from 0).
 */
export interface FixturePlacement {
  planX: number;
  planZ: number;
  width: number;
  depth: number;
  /** Authored as open to the outside although it is inside the plan outline. */
  outdoors?: boolean;
}

/** Fixtures this close to the outline belong to the facade behind them. */
const FACADE_DEPTH = 5;

/**
 * Decides whether a fixture lights the outside of the house and, if so, from
 * which side it is seen. The outline alone is not enough: the entry recess and
 * the terraces lie inside it and are as visible from the street as a sconce.
 * `outward` is in plan space; mirror x for world space.
 */
export function classifyFixture(placement: FixturePlacement): {
  exterior: boolean;
  outward: { x: number; z: number } | null;
} {
  const { planX, planZ, width, depth } = placement;
  const outside = planX < 0 || planX > width || planZ < 0 || planZ > depth;
  if (outside) {
    const dx = planX - width / 2;
    const dz = planZ - depth / 2;
    const length = Math.hypot(dx, dz);
    return { exterior: true, outward: length > 1e-6 ? { x: dx / length, z: dz / length } : null };
  }
  if (!placement.outdoors) return { exterior: false, outward: null };
  // A recess belongs to the facade it opens onto; a terrace is seen from all round.
  const edges: Array<[number, number, number]> = [
    [planX, -1, 0],
    [width - planX, 1, 0],
    [planZ, 0, -1],
    [depth - planZ, 0, 1],
  ];
  let nearest = edges[0]!;
  for (const edge of edges) if (edge[0] < nearest[0]) nearest = edge;
  return { exterior: true, outward: nearest[0] <= FACADE_DEPTH ? { x: nearest[1], z: nearest[2] } : null };
}

interface Slot {
  light: BudgetLight;
  source: Source | null;
  fade: number;
  /** The source no longer earns the slot and is fading out before a swap. */
  leaving: boolean;
}

const EVALUATE_INTERVAL = 0.25;
const FADE_SECONDS = 0.35;
/** An incumbent keeps its slot until a challenger is clearly more relevant. */
const HYSTERESIS = 1.35;
const NOMINAL_DECAY = 0.9;
const MIN_NOMINAL = 0.01;

const _frustum = new Frustum();
const _matrix = new Matrix4();
const _sphere = new Sphere();
const _cameraPosition = new Vector3();

const byScore = (a: Source, b: Source): number => b.score - a.score;

export class LightBudget {
  /** Pool lights and spot targets; add this to the scene root (world space). */
  readonly group = new Group();
  readonly size: Readonly<LightBudgetSize>;

  private readonly sources: Source[] = [];
  private readonly pointSlots: Slot[] = [];
  private readonly spotSlots: Slot[] = [];
  private readonly candidates: Source[] = [];
  private readonly pointSteps: number[];
  private sinceEvaluate = 0;
  private snap = true;
  private active = false;
  private lit = 0;
  /** Slots of each kind currently rendered (the counts the shaders are built for). */
  private pointCount = 0;
  private spotCount = 0;
  private forced: 'none' | 'full' | null = null;

  constructor(size: LightBudgetSize = DEFAULT_LIGHT_BUDGET) {
    this.size = { point: Math.max(0, Math.floor(size.point)), spot: Math.max(0, Math.floor(size.spot)) };
    this.pointSteps = [...(size.pointSteps ?? DEFAULT_POINT_STEPS)]
      .map((step) => Math.floor(step))
      .filter((step) => step > 0 && step < this.size.point)
      .sort((a, b) => a - b);
    this.group.name = 'light-budget';
    for (let index = 0; index < this.size.point; index++) {
      const light = new PointLight(0xffffff, 0);
      this.pointSlots.push(this.addSlot(light));
    }
    for (let index = 0; index < this.size.spot; index++) {
      const light = new SpotLight(0xffffff, 0);
      this.group.add(light.target);
      this.spotSlots.push(this.addSlot(light));
    }
    this.applyVisibility();
  }

  /**
   * Hands an authored light to the budget. The light itself is hidden for
   * good; its `intensity` remains the wanted brightness, so whoever animates
   * it (time of day, the holiday tick) keeps working unchanged. A source
   * counts only while its ancestors are visible, which is how peeled floors,
   * layers and holiday sets drop out.
   */
  addSource(light: BudgetLight, options: LightSourceOptions = {}): void {
    light.visible = false;
    const spot = (light as SpotLight).isSpotLight === true;
    const source: Source = {
      light,
      spot,
      level: options.level ?? -1,
      exterior: options.exterior ?? false,
      outward: options.outward ?? null,
      position: new Vector3(),
      target: new Vector3(),
      nominal: 0,
      score: 0,
      slot: null,
    };
    this.sources.push(source);
    this.measure(source);
  }

  /** Re-reads world positions after the scene graph moved (sources are otherwise static). */
  refreshPositions(): void {
    for (const source of this.sources) this.measure(source);
    this.snap = true;
  }

  /**
   * Re-evaluate on the next update and jump straight to the result. Use for
   * hard cuts (time of day, floor change, camera jump) where a fade would lag
   * behind a picture that already changed in one frame.
   */
  refresh(): void {
    this.snap = true;
  }

  /** True while any pool light is rendered, i.e. while a lit shader variant is in use. */
  get enabled(): boolean {
    return this.active;
  }

  /** Pool lights rendered right now, per kind; each distinct pair is one shader variant. */
  get rendered(): Readonly<LightBudgetSize> {
    return { point: this.pointCount, spot: this.spotCount };
  }

  /** True while every slot is rendered (the evening variant). */
  get full(): boolean {
    return this.pointCount === this.size.point && this.spotCount === this.size.spot;
  }

  /** Pool lights currently contributing light. */
  get activeLights(): number {
    return this.lit;
  }

  /**
   * Shows the whole pool or none of it without touching assignments. Only for
   * compiling another shader variant ahead of time; `restoreVisible` puts the
   * real state back.
   */
  forceVisible(pool: 'none' | 'full'): void {
    this.forced = pool;
    this.applyVisibility();
  }

  restoreVisible(): void {
    this.forced = null;
    this.applyVisibility();
  }

  update(deltaSeconds: number, focus: LightFocus): void {
    this.sinceEvaluate += deltaSeconds;
    if (this.snap || this.sinceEvaluate >= EVALUATE_INTERVAL) {
      this.evaluate(focus, this.snap);
      this.sinceEvaluate = 0;
      this.snap = false;
    }
    const fadeStep = deltaSeconds / FADE_SECONDS;
    let lit = 0;
    lit += this.advance(this.pointSlots, fadeStep);
    lit += this.advance(this.spotSlots, fadeStep);
    this.lit = this.active ? lit : 0;
  }

  dispose(): void {
    for (const slot of [...this.pointSlots, ...this.spotSlots]) {
      slot.light.dispose();
      slot.source = null;
    }
    this.group.removeFromParent();
    this.sources.length = 0;
  }

  private addSlot(light: BudgetLight): Slot {
    light.castShadow = false;
    this.group.add(light);
    return { light, source: null, fade: 0, leaving: false };
  }

  private measure(source: Source): void {
    source.light.updateWorldMatrix(true, false);
    source.position.setFromMatrixPosition(source.light.matrixWorld);
    if (source.spot) {
      const target = (source.light as SpotLight).target;
      target.updateWorldMatrix(true, false);
      source.target.setFromMatrixPosition(target.matrixWorld);
    }
  }

  private evaluate(focus: LightFocus, snap: boolean): void {
    const camera = focus.camera;
    camera.updateMatrixWorld();
    _cameraPosition.setFromMatrixPosition(camera.matrixWorld);
    _matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_matrix);
    const reach = focus.target ? _cameraPosition.distanceTo(focus.target) : 0;

    let points = 0;
    let spots = 0;
    for (const source of this.sources) {
      const wanted = Math.max(0, source.light.intensity);
      source.nominal = snap ? wanted : Math.max(wanted, source.nominal * NOMINAL_DECAY);
      const available = source.nominal > MIN_NOMINAL && ancestorsVisible(source.light);
      source.score = available ? this.relevance(source, focus, reach) : 0;
      if (!available) continue;
      if (source.spot) spots++;
      else points++;
    }
    const any = points + spots > 0;
    this.active = any;

    // Changing a count recompiles every lit shader, so between hard cuts the
    // pool only ever grows; it shrinks again on the next refresh().
    const pointCount = this.pointTier(points);
    const spotCount = spots > 0 ? this.size.spot : 0;
    this.pointCount = snap ? pointCount : Math.max(this.pointCount, pointCount);
    this.spotCount = snap ? spotCount : Math.max(this.spotCount, spotCount);
    this.applyVisibility();

    this.assign(this.pointSlots, this.pointCount, false, snap || !any);
    this.assign(this.spotSlots, this.spotCount, true, snap || !any);
  }

  /** Smallest allowed number of rendered point lights that covers `wanted` sources. */
  private pointTier(wanted: number): number {
    if (wanted <= 0) return 0;
    for (const step of this.pointSteps) if (wanted <= step) return step;
    return this.size.point;
  }

  private applyVisibility(): void {
    const points = this.forced === 'full' ? this.size.point : this.forced === 'none' ? 0 : this.pointCount;
    const spots = this.forced === 'full' ? this.size.spot : this.forced === 'none' ? 0 : this.spotCount;
    this.pointSlots.forEach((slot, index) => { slot.light.visible = index < points; });
    this.spotSlots.forEach((slot, index) => { slot.light.visible = index < spots; });
    this.group.visible = points + spots > 0;
  }

  private relevance(source: Source, focus: LightFocus, reach: number): number {
    const light = source.light;
    const range = light.distance > 0 ? light.distance : 40;
    let score = Math.sqrt(source.nominal * range);

    // Distance to whatever is being looked at. A wide shot flattens the
    // falloff so every fixture in view competes on brightness alone.
    const toCamera = source.position.distanceTo(_cameraPosition);
    const inside = focus.insideLevel !== null;
    const distance = inside || !focus.target
      ? toCamera
      : Math.min(toCamera, source.position.distanceTo(focus.target));
    const falloff = inside ? 16 : Math.max(18, reach * 0.5);
    score /= 1 + (distance / falloff) * (distance / falloff);

    // Light does not stop at walls in this renderer, but what the viewer can
    // see does: weight by whether the lit surfaces are in front of the camera.
    if (inside) {
      if (source.exterior || source.level < 0) score *= 0.35;
      else if (source.level !== focus.insideLevel) score *= 0.25;
    } else if (focus.peelLevel !== null) {
      if (source.exterior || source.level < 0) score *= 0.6;
      else if (source.level > focus.peelLevel) score = 0;
      // The storey just below still washes the open one's walls and glazing
      // from underneath (nothing here casts a shadow but the sun).
      else if (source.level < focus.peelLevel) score *= source.level === focus.peelLevel - 1 ? 0.3 : 0.12;
    } else if (!source.exterior) {
      score *= 0.12;
    }

    if (source.outward && !inside) {
      const anchor = source.spot ? source.target : source.position;
      const dx = _cameraPosition.x - anchor.x;
      const dz = _cameraPosition.z - anchor.z;
      const length = Math.hypot(dx, dz) || 1;
      const facing = (dx * source.outward.x + dz * source.outward.z) / length;
      score *= 0.25 + 0.75 * smoothstep(-0.25, 0.25, facing);
    }

    _sphere.center.copy(source.position);
    _sphere.radius = range;
    if (!_frustum.intersectsSphere(_sphere)) score *= 0.45;
    return score;
  }

  /**
   * Keeps the best sources of one kind in the slots. Incumbents get a bonus
   * so two similar sources do not trade places; a displaced source fades out
   * before its slot is handed over, and the newcomer fades in.
   */
  private assign(slots: Slot[], count: number, spot: boolean, snap: boolean): void {
    const candidates = this.candidates;
    candidates.length = 0;
    for (const source of this.sources) {
      if (source.spot !== spot || source.score <= 0) continue;
      if (source.slot && !snap) source.score *= HYSTERESIS;
      candidates.push(source);
    }
    candidates.sort(byScore);
    if (candidates.length > count) candidates.length = count;

    for (const [index, slot] of slots.entries()) {
      const source = slot.source;
      if (!source) continue;
      // A slot that is no longer rendered cannot fade; it lets go at once.
      const keep = index < count && candidates.includes(source);
      slot.leaving = !keep;
      if (!keep && (snap || slot.fade <= 0 || index >= count)) this.release(slot);
    }
    for (const source of candidates) {
      if (source.slot) continue;
      const slot = slots.find((entry, index) => index < count && entry.source === null);
      if (!slot) break; // every free slot is still fading its old source out
      this.bind(slot, source, snap);
    }
    if (snap) {
      for (const slot of slots) if (slot.source) slot.fade = 1;
    }
  }

  private bind(slot: Slot, source: Source, snap: boolean): void {
    slot.source = source;
    slot.leaving = false;
    slot.fade = snap ? 1 : 0;
    source.slot = slot;
    const from = source.light;
    const to = slot.light;
    to.color.copy(from.color);
    to.distance = from.distance;
    to.decay = from.decay;
    to.position.copy(source.position);
    if (source.spot) {
      const spotFrom = from as SpotLight;
      const spotTo = to as SpotLight;
      spotTo.angle = spotFrom.angle;
      spotTo.penumbra = spotFrom.penumbra;
      spotTo.target.position.copy(source.target);
    }
  }

  private release(slot: Slot): void {
    if (slot.source) slot.source.slot = null;
    slot.source = null;
    slot.leaving = false;
    slot.fade = 0;
    slot.light.intensity = 0;
  }

  private advance(slots: Slot[], fadeStep: number): number {
    let lit = 0;
    for (const slot of slots) {
      const source = slot.source;
      if (!source) {
        slot.light.intensity = 0;
        continue;
      }
      slot.fade = slot.leaving
        ? Math.max(0, slot.fade - fadeStep)
        : Math.min(1, slot.fade + fadeStep);
      // Follow the source every frame so flashing holiday lights still flash.
      const intensity = Math.max(0, source.light.intensity) * slot.fade;
      slot.light.intensity = intensity;
      if (intensity > 0) lit++;
    }
    return lit;
  }
}

function ancestorsVisible(object: Object3D): boolean {
  for (let parent = object.parent; parent; parent = parent.parent) {
    if (!parent.visible) return false;
  }
  return true;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
