import type {
  Camera,
  Group,
  Material,
  Object3D,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { SnapshotStats } from './snapshot.js';

export type Floor = 'all' | 0 | 1 | 2 | 3;
export type Season = 'spring' | 'summer' | 'fall' | 'winter';
export type TimeOfDay = 'day' | 'evening';
export type QualityPreset = 'low' | 'balanced' | 'high';
export type SceneLayer =
  | 'house'
  | 'roof'
  | 'site'
  | 'landscape'
  | 'sky'
  | 'furniture'
  | 'labels'
  | 'optional';

export interface HouseModel {
  levels: [Group, Group, Group, Group];
  furn: [Group, Group, Group, Group];
  ceilings: [Group, Group, Group, Group];
  roof: Group;
  site: Group;
  optional: Group;
  labels: Object3D[][];
  evLights: Object3D[];
  floorPicks: Object3D[];
  tray: Group | null;
  garageDoors: Group[];
  smoke: Group | null;
}

export interface MaterialKit {
  [name: string]: Material;
  warmGlow: Material & { emissiveIntensity: number };
  onyx: Material & { emissiveIntensity: number };
  screenGlow: Material & { emissiveIntensity: number };
}

export type FurnitureFactory = (...args: unknown[]) => Group;
export type FurnitureKit = Record<string, FurnitureFactory>;

export interface Landscape {
  ground: Group;
  sky: Group;
  evening: Object3D[];
  treeMats: Array<Material & { color: { setHex(value: number): void } }>;
  treeLeaves: Object3D[];
  setNight(night: boolean): void;
  tick(deltaSeconds: number): void;
}

export interface SeasonsController {
  setFloor(floor: Floor): void;
  setSeason(season: Season): void;
  setSnowing(enabled: boolean): void;
  setXmas(enabled: boolean): void;
  setHalloween(enabled: boolean): void;
  tick(deltaSeconds: number, evening: boolean): void;
}

export interface AudioController {
  readonly on?: boolean;
  readonly active?: boolean;
  start(mode?: 'xmas' | 'halloween'): Promise<void>;
  stop(): void;
  toggle?(): boolean;
}

export interface EditorController {
  readonly enabled: boolean;
  readonly focusedRoom: { level?: number } | null;
  readonly selection: { id: string; kind: string } | null;
  applyOverrides(): void;
  getState(): Record<string, unknown>;
  clearSelection(): void;
  setEnabled(enabled: boolean): void;
  tick(deltaSeconds: number): void;
  beginPlace(kind: string, label: string, args?: unknown[]): void;
  beginPaint(key: string | null): void;
  resizeSelected(axis: string, direction: number): void;
  modifySofa(operation: string): void;
  styleSelected(slot: 'p' | 'a', materialKey: string | null): void;
  setRoomFloor(materialKey: string | null): void;
  exitRoom(): void;
  resetFloor(floor: string): void;
  exportLayout(): void;
  importLayout(json: unknown): void;
  listLayouts(): string[];
  saveLayoutAs(name: string): void;
  loadLayout(name: string): boolean;
  deleteLayout(name: string): void;
}

export interface SceneState {
  floor: Floor;
  timeOfDay: TimeOfDay;
  season: Season;
  snowing: boolean;
  xmas: boolean;
  halloween: boolean;
  mode: 'orbit' | 'walk';
  garageOpen: boolean;
  editing: boolean;
  quality: QualityPreset;
}

export interface SceneEventMap {
  state: SceneState;
  ui: Record<string, unknown>;
  resize: { width: number; height: number; pixelRatio: number };
  /** The same object is reused for every frame; copy the values to keep them. */
  frame: { deltaSeconds: number; elapsedSeconds: number };
  error: { message: string; recoverable: boolean };
  /** A recoverable error is over (the WebGL context came back and the scene is drawing again). */
  recovered: undefined;
  dispose: undefined;
}

export type PbrHook = (context: {
  scene: Scene;
  world: Group;
  materials: MaterialKit;
  renderer: WebGLRenderer;
}) => void | (() => void);

export type RenderPipeline = (context: {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: Camera;
  deltaSeconds: number;
}) => void;

export interface SceneControllerOptions {
  container: HTMLElement;
  quality?: QualityPreset;
  /** Force or disable the mobile memory ceilings; detected from the window when omitted. */
  constrained?: boolean;
  /** Set false to keep every authored mesh separate (slower; useful when debugging geometry). */
  mergeGeometry?: boolean;
  /**
   * Draw each level that is not being edited as one baked mesh per material
   * (far fewer draw calls). On by default wherever geometry is merged; set
   * false to always draw the individual meshes.
   */
  staticSnapshots?: boolean;
  /**
   * The most realtime fixture lights rendered at once (the evening pool);
   * defaults to 10 point + 6 spot, or 6 + 4 on constrained devices. Fewer are
   * rendered when fewer are asked for: none by day, and `pointSteps` (4 and 8
   * by default) for the holiday sets that glow by day.
   */
  lightBudget?: { point: number; spot: number; pointSteps?: readonly number[] };
  /**
   * Compile the other lighting shader variants (the evening pool by day, no
   * pool by evening) while idle after load, so the first switch does not
   * stall. Off by default on constrained devices, which then compile on the
   * first switch as before.
   */
  prewarmShaders?: boolean;
  autoStart?: boolean;
  editor?: boolean;
  antialias?: boolean;
  alpha?: boolean;
  debug?: boolean;
  pbrHooks?: PbrHook[];
  renderPipeline?: RenderPipeline;
  onUI?: (event: Record<string, unknown>) => void;
  rendererFactory?: (parameters: {
    antialias: boolean;
    alpha: boolean;
    powerPreference: WebGLPowerPreference;
  }) => WebGLRenderer;
}

/** Counters for the most recently rendered frame, summed over every render pass. */
export interface RenderStats {
  drawCalls: number;
  triangles: number;
  /** Shader programs alive in the renderer. */
  programs: number;
  pixelRatio: number;
  adaptiveScale: number;
  /** Sun shadow-map redraws since the scene started. */
  shadowUpdates: number;
  /** Fixture lights contributing realtime light in the last frame. */
  activeLights: number;
  /** Pool lights rendered (the count the shaders loop over): 0 by day, the whole pool in the evening. */
  lightSlots: number;
  /** True while the other lighting shader variants are still being compiled in idle time. */
  shadersWarming: boolean;
}

export interface SceneDebugApi {
  readonly scene: Scene;
  readonly world: Group;
  readonly camera: PerspectiveCamera;
  readonly renderer: WebGLRenderer;
  readonly orbit: OrbitControls;
  readonly house: HouseModel;
  readonly materials: MaterialKit;
  readonly furniture: FurnitureKit;
  readonly editor: EditorController | null;
  getState(): SceneState;
  getMergeReport(): { before: number; after: number };
  getAudioMode(): 'off' | 'lobby' | 'xmas' | 'halloween';
  /** Resumes the frame loop after `stop()`. */
  start(): void;
  stop(): void;
  /** Draws one frame in place, with the static snapshots brought up to date first. */
  renderOnce(): void;
  setFloor(floor: Floor): void;
  setTimeOfDay(time: TimeOfDay): void;
  setQuality(preset: QualityPreset): void;
  /** Enters or leaves walk mode without requesting pointer lock. */
  setWalk(enabled: boolean): void;
  /** Forces the cached sun shadow to be redrawn on the next frame. */
  invalidateShadows(): void;
  getRenderStats(): RenderStats;
  /** Static per-level snapshots: inspect them, or force the originals back for comparison. */
  readonly snapshots: {
    stats(): SnapshotStats;
    setForcedOff(off: boolean): void;
    flush(): void;
    invalidate(level?: number): void;
  };
  view(position: [number, number, number], target: [number, number, number]): void;
}
