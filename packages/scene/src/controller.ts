import {
  ACESFilmicToneMapping,
  AmbientLight,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
  type Material,
  type Object3D,
  type PointLight,
  type SpotLight,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { planToWorld, validateFurnitureIds } from './invariants.js';
import {
  BASE,
  CATALOG,
  D,
  W,
  buildHouse,
  createHolidayAudio,
  createLobbyAudio,
  makeEditor,
  makeFurnitureKit,
  makeLandscape,
  makeMaterials,
  makeSeasons,
} from './legacy.js';
import {
  AdaptiveQuality,
  CONSTRAINED_LIMITS,
  applyQuality,
  detectConstrainedDevice,
  resolveMinAdaptiveScale,
} from './quality.js';
import {
  CONSTRAINED_LIGHT_BUDGET,
  DEFAULT_LIGHT_BUDGET,
  LightBudget,
  classifyFixture,
  type LightFocus,
} from './light-budget.js';
import { ShadowCache, transformSignature } from './shadow-cache.js';
import { StaticSnapshots } from './snapshot.js';
import {
  collectGlassMaterials,
  createPbrEnvironmentHook,
  createProductionPipeline,
  type ProductionPipeline,
} from './pbr.js';
import { mergeHouseGeometry, type MergeReport } from './merge.js';
import { disposeObjectTree } from './resources.js';
import type {
  EditorController,
  Floor,
  PbrHook,
  QualityPreset,
  RenderStats,
  SceneControllerOptions,
  SceneDebugApi,
  SceneEventMap,
  SceneLayer,
  SceneState,
  Season,
  TimeOfDay,
} from './types.js';

type Listener<K extends keyof SceneEventMap> = (event: SceneEventMap[K]) => void;

const AERIAL_POSITION = new Vector3(56, 60, -62);
const AERIAL_TARGET = new Vector3(-W / 2, 13, D / 2 - 4);

/** Particles, smoke and doors never advance further than this in one frame. */
const MAX_SIMULATION_STEP = 0.05;
/** The camera follows real time down to 5 fps; slower than that it slows down. */
const MAX_CAMERA_STEP = 0.2;
const NOMINAL_STEP = 1 / 60;
/** Fraction of the remaining orbit motion applied per 60 Hz frame. */
const ORBIT_DAMPING = 0.08;
const GARAGE_OPEN_ANGLE = 1.45;
const UP = new Vector3(0, 1, 0);
/** Time one idle slice may spend preparing shaders. */
const PREWARM_SLICE_MS = 6;
/**
 * Slice for a page that never goes idle (the idle callback only fires on its
 * timeout). Frames are already late there, so a short slice every 150 ms
 * would stretch the warm-up to half a minute and leave an early Evening click
 * to compile everything at once.
 */
const PREWARM_BUSY_SLICE_MS = 24;

interface IdleDeadline {
  didTimeout: boolean;
  timeRemaining(): number;
}

type IdleWindow = Window & {
  requestIdleCallback?: (callback: (deadline: IdleDeadline) => void, options?: { timeout: number }) => number;
};

/** The parts of three's internal program object the shader pre-warm relies on. */
interface WarmableProgram {
  isReady?: () => boolean;
  getUniforms?: () => unknown;
  getAttributes?: () => unknown;
}

export class SceneController {
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly renderer: WebGLRenderer;
  readonly orbit: OrbitControls;
  readonly walkControls: PointerLockControls;
  readonly world = new Group();
  readonly materials = makeMaterials();
  readonly furniture = makeFurnitureKit(this.materials);
  readonly house = buildHouse(this.materials, this.furniture);
  readonly landscape = makeLandscape(this.materials);
  readonly seasons = makeSeasons(this.materials, this.landscape, this.world);
  readonly lobbyAudio = createLobbyAudio();
  readonly holidayAudio = createHolidayAudio();
  readonly editor: EditorController | null;

  private readonly container: HTMLElement;
  private readonly win: Window;
  /** Phones and tablets get hard pixel-ratio and shadow-map ceilings. */
  readonly constrained: boolean;
  private readonly sun = new DirectionalLight(0xfff2dd, 1.25);
  private readonly hemisphere = new HemisphereLight(0xd6e4ee, 0xa8a49a, 0.34);
  private readonly ambient = new AmbientLight(0xfff4e4, 0.12);
  private readonly keys = new Set<string>();
  private readonly listeners = new Map<keyof SceneEventMap, Set<(event: unknown) => void>>();
  private readonly hookCleanups: Array<() => void> = [];
  /** Unregisters the environment-map hook; replaced when the context is restored. */
  private removeEnvironment: () => void = () => undefined;
  private readonly resizeObserver: ResizeObserver | null;
  private readonly adaptiveQuality: AdaptiveQuality;
  private readonly labels = new Group();
  private readonly layers: Record<SceneLayer, Object3D>;
  private readonly renderPipeline: SceneControllerOptions['renderPipeline'];
  private readonly productionPipeline: ProductionPipeline | null;
  /** How far the static-geometry merge reduced the mesh count. */
  readonly mergeReport: MergeReport;
  /** Redraws the sun's shadow map only when a caster changed. */
  private readonly shadowCache = new ShadowCache(this.sun);
  /** Draws every level nobody is editing as one mesh per material; see snapshot.ts. */
  private readonly snapshots: StaticSnapshots;
  /** Fixed pool of realtime fixture lights; see light-budget.ts. */
  private readonly lightBudget: LightBudget;
  private readonly lightFocus: LightFocus;
  private readonly shadowRoots: Object3D[];
  private readonly frameEvent = { deltaSeconds: 0, elapsedSeconds: 0 };
  private readonly walkForward = new Vector3();
  private readonly walkRight = new Vector3();
  private readonly walkMove = new Vector3();
  private readonly frameStats = { drawCalls: 0, triangles: 0 };
  private readonly lastSize = { width: 0, height: 0, pixelRatio: 0 };
  private readonly prewarmShaders: boolean;
  /** Lit-scene shader variants already compiled ahead of use, as `target:pool`. */
  private readonly warmed = new Set<string>();
  private readonly finalizedPrograms = new WeakSet<object>();
  private prewarmGeneration = 0;
  private prewarmTimer: number | null = null;
  private prewarmTarget: WebGLRenderTarget | null = null;
  /** Where the active pipeline draws the lit scene; decides which variants to warm. */
  private drawsToScreen = false;
  private drawsOffscreen = false;
  private framesRendered = 0;
  private prewarmPending = false;
  /** Rendered pool lights as `point:spot`; a change means another shader variant. */
  private lightPoolVariant = '0:0';
  private animationFrame: number | null = null;
  private lastFrameTime: number | null = null;
  private previousFrameLong = false;
  private disposed = false;
  private elapsed = 0;
  private adaptiveScale = 1;
  private lastDevicePixelRatio = 0;
  private walkFloor = 0;
  private garageAngle = 0;
  private debugInstalled = false;
  private audioEnabled = false;
  private activeAudioMode: 'off' | 'lobby' | 'xmas' | 'halloween' = 'off';
  // Mobile browsers drop the WebGL context under memory pressure. Stop the
  // loop so nothing draws to a dead context, tell the UI, and resume when the
  // browser hands the context back (three.js re-uploads GPU resources itself).
  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.stop();
    this.emit('error', {
      message: 'The browser paused the 3D view to free graphics memory. Try the Smooth graphics preset if this keeps happening.',
      recoverable: true,
    });
  };
  private readonly onContextRestored = (): void => {
    if (this.disposed) return;
    // Every GPU object was lost with the context. Three re-uploads what it
    // still has the data for; the rest is rebuilt here: the environment map
    // (rendered once, so otherwise black and the picture dark), the snapshot
    // buffers (their CPU copies were released), the shadow map and the
    // off-screen shader variants.
    this.removeEnvironment();
    this.removeEnvironment = this.registerPbrHook(createPbrEnvironmentHook());
    this.snapshots.rebuild();
    this.flushSnapshots();
    this.shadowCache.invalidate();
    this.warmed.clear();
    this.applyQuality();
    this.resize(undefined, undefined, true);
    this.adaptiveQuality.pause(4);
    this.schedulePrewarm();
    this.start();
    this.emit('recovered', undefined);
  };
  // Frames do not run in a hidden tab; the gap is not a slow frame.
  private readonly onVisibilityChange = (): void => {
    this.lastFrameTime = null;
    this.adaptiveQuality.pause();
    // Whatever else was loading the machine may be gone when the tab returns.
    this.adaptiveQuality.allowUpgrades();
  };
  private readonly onBlur = (): void => {
    this.keys.clear();
  };
  private readonly onAudioUnlock = (): void => {
    if (!this.audioEnabled) return;
    const holiday = this.state.xmas || this.state.halloween;
    if ((holiday && !this.holidayAudio.active) || (!holiday && !this.lobbyAudio.on)) {
      this.setAudio(true);
    }
  };

  private state: SceneState;

  constructor(options: SceneControllerOptions) {
    if (!options.container) throw new TypeError('SceneController requires a container');
    const win = options.container.ownerDocument.defaultView;
    if (!win) throw new Error('SceneController requires a browser window');
    this.container = options.container;
    this.win = win;

    const quality = options.quality ?? 'balanced';
    this.constrained = options.constrained ?? detectConstrainedDevice(win);
    this.prewarmShaders = options.prewarmShaders ?? !this.constrained;
    // Integration seam: the post pipeline is created here and nowhere else.
    this.productionPipeline = options.renderPipeline
      ? null
      : createProductionPipeline(quality, { constrained: this.constrained });
    this.renderPipeline = options.renderPipeline ?? this.productionPipeline!.render;
    this.state = {
      floor: 'all',
      timeOfDay: 'day',
      season: 'summer',
      snowing: false,
      xmas: false,
      halloween: false,
      mode: 'orbit',
      garageOpen: false,
      editing: false,
      quality,
    };

    // Multisampling only helps the direct-render Smooth preset; the composer
    // presets draw through their own targets. On constrained devices it is
    // skipped entirely: the multisampled backbuffer alone costs tens of
    // megabytes at phone pixel densities.
    const antialias = options.antialias ?? !this.constrained;
    this.renderer = options.rendererFactory?.({
      antialias,
      alpha: options.alpha ?? false,
      powerPreference: 'high-performance',
    }) ?? new WebGLRenderer({
      antialias,
      alpha: options.alpha ?? false,
      powerPreference: 'high-performance',
    });
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.78;
    this.renderer.setClearColor(0xdce4e6, 1);
    this.renderer.domElement.dataset.scene = 'city-home';
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute('role', 'img');
    this.renderer.domElement.setAttribute('aria-label', 'Interactive 3D view of The City Home');
    this.container.appendChild(this.renderer.domElement);

    this.camera = new PerspectiveCamera(46, 1, 0.1, 600);
    this.camera.position.set(46, 52, -52);
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.target.copy(AERIAL_TARGET);
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = ORBIT_DAMPING;
    this.walkControls = new PointerLockControls(this.camera, this.renderer.domElement);

    this.configureLights();
    this.constructWorld();
    this.lightBudget = new LightBudget(
      options.lightBudget ?? (this.constrained ? CONSTRAINED_LIGHT_BUDGET : DEFAULT_LIGHT_BUDGET),
    );
    this.lightFocus = { camera: this.camera, target: this.orbit.target, peelLevel: null, insideLevel: null };
    this.registerLightSources();
    this.scene.add(this.lightBudget.group);
    // The editor adds its placement ghost straight under the world root.
    this.shadowRoots = [this.world, ...this.house.furn];
    // Fold the authored meshes per material; the snapshots below batch further per level.
    this.mergeReport = options.mergeGeometry === false ? { before: 0, after: 0 } : mergeHouseGeometry(this.house);
    this.layers = {
      house: this.world,
      roof: this.house.roof,
      site: this.house.site,
      landscape: this.landscape.ground,
      sky: this.landscape.sky,
      furniture: new Group(),
      labels: this.labels,
      optional: this.house.optional,
    };

    // Created before the editor, whose callbacks report to it; nothing is baked
    // until the saved layout has been applied (see the flush below). Unmerged
    // geometry is a debugging mode, so it keeps every authored mesh on screen.
    this.snapshots = new StaticSnapshots({
      house: this.house,
      constrained: this.constrained,
      enabled: options.staticSnapshots ?? options.mergeGeometry !== false,
    });

    this.editor = options.editor === false ? null : makeEditor({
      scene: this.scene,
      camera: this.camera,
      renderer: this.renderer,
      orbit: this.orbit,
      H: this.house,
      M: this.materials,
      K: this.furniture,
      BASE,
      getFloor: () => String(this.state.floor),
      setFloor: (floor) => this.setFloor(parseFloor(floor)),
      onUI: (event) => {
        if ('room' in event) this.syncSnapshots();
        options.onUI?.(event);
        this.emit('ui', event);
      },
      onChange: (layout) => {
        // Covers wall paint and other saves the per-frame fingerprint cannot see.
        this.shadowCache.invalidate();
        // Every save may have moved, restyled, added or removed something baked.
        this.snapshots.invalidate();
        this.emit('ui', { layout });
      },
    });
    this.editor?.applyOverrides();

    this.adaptiveQuality = new AdaptiveQuality((scale) => {
      this.adaptiveScale = scale;
      this.applyQuality();
      this.resize();
    }, quality);
    // Records where the pipeline draws the lit scene (canvas or a target):
    // the two need different shader variants, and the pre-warm must match.
    this.scene.onBeforeRender = (_renderer, scene, _camera, renderTarget) => {
      if ((scene as Scene).overrideMaterial) return;
      if (renderTarget) this.drawsOffscreen = true;
      else this.drawsToScreen = true;
    };
    this.applyQuality();
    this.applyFloor();
    // Bake before the first frame so the originals are never uploaded in browse mode.
    this.flushSnapshots();
    this.setTimeOfDay('day');
    this.removeEnvironment = this.registerPbrHook(createPbrEnvironmentHook());
    this.runPbrHooks(options.pbrHooks ?? []);
    // Catalogue pieces added later share these material instances.
    this.productionPipeline?.setOcclusionMask(collectGlassMaterials(this.world));

    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
    this.onWalkUnlock = this.onWalkUnlock.bind(this);
    this.win.addEventListener('keydown', this.onKeyDown);
    this.win.addEventListener('keyup', this.onKeyUp);
    this.win.addEventListener('pointerdown', this.onAudioUnlock);
    this.win.addEventListener('blur', this.onBlur);
    this.win.document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.walkControls.addEventListener('unlock', this.onWalkUnlock);

    this.resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => this.resize());
    this.resizeObserver?.observe(this.container);
    this.resize();

    if (options.debug) this.installDebugApi();
    if (options.autoStart !== false) this.start();
    this.schedulePrewarm();
  }

  on<K extends keyof SceneEventMap>(type: K, listener: Listener<K>): () => void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener as (event: unknown) => void);
    this.listeners.set(type, set);
    return () => set.delete(listener as (event: unknown) => void);
  }

  getState(): SceneState {
    return { ...this.state };
  }

  start(): void {
    this.assertActive();
    if (this.animationFrame !== null) return;
    this.lastFrameTime = null;
    // requestAnimationFrame's own timestamp is aligned to the display, so the
    // deltas do not carry the jitter of when the callback happened to run.
    const frame = (time: number): void => {
      if (this.disposed) return;
      this.animationFrame = this.win.requestAnimationFrame(frame);
      const real = this.lastFrameTime === null ? 0 : Math.max(0, (time - this.lastFrameTime) / 1000);
      this.lastFrameTime = time;
      this.advance(real);
    };
    this.animationFrame = this.win.requestAnimationFrame(frame);
  }

  stop(): void {
    if (this.animationFrame !== null) this.win.cancelAnimationFrame(this.animationFrame);
    this.animationFrame = null;
    this.lastFrameTime = null;
  }

  /** Renders one frame, advancing everything by the given time (0 redraws in place). */
  tick(deltaSeconds: number): void {
    this.assertActive();
    const dt = Math.max(0, Math.min(deltaSeconds, MAX_SIMULATION_STEP));
    this.step(dt, dt);
  }

  /** Marks the cached sun shadow stale; the next frame redraws it once. */
  invalidateShadows(): void {
    this.shadowCache.invalidate();
  }

  /** Counters for the most recent frame (all passes) plus pacing state. */
  getRenderStats(): RenderStats {
    return {
      drawCalls: this.frameStats.drawCalls,
      triangles: this.frameStats.triangles,
      programs: this.renderer.info.programs?.length ?? 0,
      pixelRatio: this.renderer.getPixelRatio(),
      adaptiveScale: this.adaptiveScale,
      shadowUpdates: this.shadowCache.updates,
      activeLights: this.lightBudget.activeLights,
      lightSlots: this.lightBudget.rendered.point + this.lightBudget.rendered.spot,
      shadersWarming: this.prewarmPending,
    };
  }

  /** One display frame: `realSeconds` is the true time since the previous one. */
  private advance(realSeconds: number): void {
    this.adaptiveQuality.sample(realSeconds);
    // The simulation clamp must not slow the camera: orbiting and walking
    // follow real time. A single long frame is a hitch (shader compile, tab
    // switch) and is not replayed as a lurch; only sustained slowness is capped.
    const long = realSeconds > MAX_CAMERA_STEP;
    const cameraSeconds = !long ? realSeconds : this.previousFrameLong ? MAX_CAMERA_STEP : NOMINAL_STEP;
    this.previousFrameLong = long;
    this.step(Math.min(realSeconds, MAX_SIMULATION_STEP), cameraSeconds);
  }

  private step(dt: number, cameraSeconds: number): void {
    this.elapsed += dt;
    const worldVisible = this.world.visible;
    if (this.landscape.sky.visible) this.landscape.tick(dt);
    this.editor?.tick(cameraSeconds);
    if (worldVisible) {
      this.seasons.tick(dt, this.state.timeOfDay === 'evening');
      this.stepSmoke(dt);
    }
    this.stepGarage(dt);
    if (this.state.mode === 'walk') {
      this.stepWalk(cameraSeconds);
    } else {
      // OrbitControls damps per call; rescale so it settles in the same time at any frame rate.
      this.orbit.dampingFactor = 1 - Math.pow(1 - ORBIT_DAMPING, cameraSeconds * 60);
      this.orbit.update(cameraSeconds);
    }
    this.updateLightBudget(cameraSeconds);
    // Swapping a level between its originals and its snapshot changes which
    // meshes cast; the transform fingerprint below does not look that deep.
    if (this.snapshots.update(cameraSeconds)) this.shadowCache.invalidate();
    this.updateShadowCache();

    // Count every pass of the frame, not just the last full-screen quad.
    const info = this.renderer.info;
    info.autoReset = false;
    info.reset();
    if (this.renderPipeline) {
      this.renderPipeline({ renderer: this.renderer, scene: this.scene, camera: this.camera, deltaSeconds: dt });
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    this.frameStats.drawCalls = info.render.calls;
    this.frameStats.triangles = info.render.triangles;
    this.framesRendered++;

    if (this.listeners.get('frame')?.size) {
      // One event object is reused for every frame; listeners must not keep it.
      this.frameEvent.deltaSeconds = dt;
      this.frameEvent.elapsedSeconds = this.elapsed;
      this.emit('frame', this.frameEvent);
    }
  }

  resize(width = this.container.clientWidth, height = this.container.clientHeight, force = false): void {
    if (this.disposed) return;
    const safeWidth = Math.max(1, Math.floor(width));
    const safeHeight = Math.max(1, Math.floor(height));
    // Moving to another monitor or zooming changes the device pixel ratio.
    if ((this.win.devicePixelRatio || 1) !== this.lastDevicePixelRatio) this.applyQuality();
    const pixelRatio = this.renderer.getPixelRatio();
    const last = this.lastSize;
    // Several observers report the same size; resizing again would clear the
    // canvas and make the pipeline reallocate its targets for nothing.
    if (!force && last.width === safeWidth && last.height === safeHeight && last.pixelRatio === pixelRatio) return;
    // A different canvas is a different load: resolution may be worth another try.
    if (last.width !== safeWidth || last.height !== safeHeight) this.adaptiveQuality.allowUpgrades();
    last.width = safeWidth;
    last.height = safeHeight;
    last.pixelRatio = pixelRatio;
    this.camera.aspect = safeWidth / safeHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(safeWidth, safeHeight, false);
    this.productionPipeline?.resize(safeWidth, safeHeight, pixelRatio);
    this.emit('resize', { width: safeWidth, height: safeHeight, pixelRatio });
  }

  setFloor(floor: Floor): void {
    this.assertActive();
    this.state.floor = floor;
    if (floor !== 'all') this.walkFloor = floor;
    this.applyFloor();
    this.emitState();
  }

  setTimeOfDay(time: TimeOfDay): void {
    this.assertActive();
    const evening = time === 'evening';
    this.state.timeOfDay = time;
    this.landscape.setNight(evening);
    if (evening) {
      this.scene.background = new Color(0x0a111d);
      this.scene.fog = new Fog(0x0d1522, 200, 480);
      this.sun.position.set(85, 185, -175);
      this.sun.intensity = 0.5;
      this.sun.color.set(0xa9bcd8);
      this.hemisphere.intensity = 0.2;
      this.ambient.intensity = 0.09;
      this.scene.environmentIntensity = 0.22;
      this.renderer.toneMappingExposure = 0.92;
    } else {
      this.scene.background = new Color(0xdce4e6);
      this.scene.fog = new Fog(0xdde7ea, 220, 500);
      this.sun.position.set(52, 78, -46);
      this.sun.intensity = 2.6;
      this.sun.color.set(0xfff2dd);
      this.hemisphere.intensity = 0.46;
      this.ambient.intensity = 0.09;
      this.scene.environmentIntensity = 0.6;
      this.renderer.toneMappingExposure = 0.82;
    }
    // The fixtures themselves are never rendered: their intensity is the
    // brightness the light budget hands to whichever pool light stands in.
    for (const light of this.house.evLights) this.setFixtureIntensity(light, evening);
    for (const light of this.landscape.evening) this.setFixtureIntensity(light, evening);
    this.lightBudget.refresh();
    this.shadowCache.invalidate();
    // Switching lighting swaps shader variants; that frame is not a load sample.
    this.adaptiveQuality.pause();
    this.materials.warmGlow.emissiveIntensity = evening ? 1.5 : 0.15;
    this.materials.onyx.emissiveIntensity = evening ? 1.1 : 0.2;
    this.materials.screenGlow.emissiveIntensity = evening ? 1 : 0.5;
    this.emitState();
  }

  setEvening(enabled: boolean): void {
    this.setTimeOfDay(enabled ? 'evening' : 'day');
  }

  setTime(time: TimeOfDay): void {
    this.setTimeOfDay(time);
  }

  setSeason(
    season: Season,
    options?: { snowing?: boolean; christmas?: boolean; halloween?: boolean },
  ): void {
    this.assertActive();
    this.state.season = season;
    this.seasons.setSeason(season);
    if (season !== 'winter') {
      this.state.snowing = false;
      this.state.xmas = false;
    }
    if (season !== 'fall') this.state.halloween = false;
    if (options) {
      this.state.xmas = Boolean(options.christmas && season === 'winter');
      this.state.halloween = Boolean(options.halloween && season === 'fall');
      this.state.snowing = Boolean((options.snowing || this.state.xmas) && season === 'winter');
      this.seasons.setSnowing(this.state.snowing);
      this.seasons.setXmas(this.state.xmas);
      this.seasons.setHalloween(this.state.halloween);
    }
    this.seasonChanged();
    if (this.state.xmas) {
      this.lobbyAudio.stop();
      void this.holidayAudio.start('xmas');
      this.activeAudioMode = 'xmas';
    } else if (this.state.halloween) {
      this.lobbyAudio.stop();
      void this.holidayAudio.start('halloween');
      this.activeAudioMode = 'halloween';
    } else {
      this.holidayAudio.stop();
      if (this.activeAudioMode === 'xmas' || this.activeAudioMode === 'halloween') {
        this.activeAudioMode = 'off';
      }
    }
    this.emitState();
  }

  setSnowing(enabled: boolean): void {
    if (enabled && this.state.season !== 'winter') this.setSeason('winter');
    this.state.snowing = enabled;
    this.seasons.setSnowing(enabled);
    this.seasonChanged();
    this.emitState();
  }

  setXmas(enabled: boolean): void {
    if (enabled && this.state.season !== 'winter') this.setSeason('winter');
    this.state.xmas = enabled;
    this.state.halloween = false;
    this.seasons.setHalloween(false);
    this.seasons.setXmas(enabled);
    this.seasonChanged();
    if (enabled) {
      this.state.snowing = true;
      this.seasons.setSnowing(true);
      this.seasonChanged();
      this.lobbyAudio.stop();
      void this.holidayAudio.start('xmas');
      this.activeAudioMode = 'xmas';
    } else {
      this.holidayAudio.stop();
      this.activeAudioMode = 'off';
    }
    this.emitState();
  }

  setHalloween(enabled: boolean): void {
    if (enabled && this.state.season !== 'fall') this.setSeason('fall');
    this.state.halloween = enabled;
    this.state.xmas = false;
    this.seasons.setXmas(false);
    this.seasons.setHalloween(enabled);
    this.seasonChanged();
    if (enabled) {
      this.lobbyAudio.stop();
      void this.holidayAudio.start('halloween');
      this.activeAudioMode = 'halloween';
    } else {
      this.holidayAudio.stop();
      this.activeAudioMode = 'off';
    }
    this.emitState();
  }

  setOrbit(enabled = true): void {
    if (!enabled) {
      this.orbit.enabled = false;
      return;
    }
    if (this.state.mode === 'walk') this.walkControls.unlock();
    this.state.mode = 'orbit';
    this.orbit.enabled = true;
    this.applyFloor();
    this.emitState();
  }

  setViewMode(mode: 'orbit' | 'walk'): void {
    if (mode === 'walk') this.setWalk(true);
    else this.setOrbit(true);
  }

  setAutoOrbit(enabled: boolean, speed = 1.8): void {
    this.orbit.autoRotate = enabled;
    this.orbit.autoRotateSpeed = speed;
  }

  setAudio(enabled: boolean): void {
    this.audioEnabled = enabled;
    if (!enabled) {
      this.lobbyAudio.stop();
      this.holidayAudio.stop();
      this.activeAudioMode = 'off';
      return;
    }
    if (this.state.xmas) {
      void this.holidayAudio.start('xmas');
      this.activeAudioMode = 'xmas';
    } else if (this.state.halloween) {
      void this.holidayAudio.start('halloween');
      this.activeAudioMode = 'halloween';
    } else {
      void this.lobbyAudio.start();
      this.activeAudioMode = 'lobby';
    }
  }

  setWalk(enabled = true, requestPointerLock = true): void {
    if (!enabled) {
      this.setOrbit(true);
      return;
    }
    this.setEditMode(false);
    this.state.mode = 'walk';
    this.walkFloor = this.state.floor === 'all' ? 0 : this.state.floor;
    this.state.floor = this.walkFloor as Floor;
    this.camera.position.set(-8, BASE[this.walkFloor]! + 5.4, 17.7);
    this.camera.lookAt(-20, BASE[this.walkFloor]! + 5.4, 17.7);
    this.orbit.enabled = false;
    this.applyFloor();
    if (requestPointerLock) this.walkControls.lock();
    this.emitState();
  }

  setGarageOpen(open: boolean): void {
    this.state.garageOpen = open;
    this.emitState();
  }

  toggleGarage(): void {
    this.setGarageOpen(!this.state.garageOpen);
  }

  setLayer(layer: SceneLayer | 'labels' | 'spiral', visible: boolean): void {
    if (layer === 'labels') {
      this.setLabels(visible);
      return;
    }
    if (layer === 'spiral') layer = 'optional';
    if (layer === 'furniture') {
      for (const furniture of this.house.furn) furniture.visible = visible;
    } else {
      this.layers[layer].visible = visible;
    }
    this.shadowCache.invalidate();
    this.lightBudget.refresh();
    this.emit('ui', { layer, visible });
  }

  setLabels(visible: boolean): void {
    this.labels.userData.enabled = visible;
    this.updateLabels();
  }

  setEditMode(enabled: boolean): void {
    if (!this.editor) return;
    if (enabled && this.state.floor === 'all') this.setFloor(1);
    if (enabled && this.state.mode === 'walk') this.setOrbit(true);
    this.editor.setEnabled(enabled);
    this.state.editing = enabled;
    // The level being edited goes back to its individual, restylable meshes.
    this.syncSnapshots();
    this.shadowCache.invalidate();
    this.emitState();
  }

  beginCatalogPlace(kind: string, label = kind, args: unknown[] = []): void {
    if (!this.editor) throw new Error('Editor support is disabled');
    if (!this.editor.enabled) this.setEditMode(true);
    this.editor.beginPlace(kind, label, args);
  }

  placeItem(kind: string, label = kind, args: unknown[] = []): void {
    this.beginCatalogPlace(kind, label, args);
  }

  setEditorEnabled(enabled: boolean): void {
    this.setEditMode(enabled);
  }

  loadLayout(layout: Record<string, unknown>): void {
    this.editor?.importLayout(layout);
    this.shadowCache.invalidate();
    // A whole layout arrives at once (start-up, import, reset): bake it now
    // rather than draw the originals for the debounce a single edit gets.
    this.snapshots.invalidate();
    this.flushSnapshots();
  }

  getLayout(): Record<string, unknown> | null {
    return this.editor?.getState() ?? null;
  }

  updateSelection(action: string, value?: unknown): void {
    if (!this.editor) return;
    if (action === 'clear') {
      this.editor.clearSelection();
      return;
    }
    if (action === 'resetFloor') {
      this.editor.resetFloor(String(value ?? this.state.floor));
      return;
    }
    if (action === 'primary' || action === 'finish') {
      this.editor.styleSelected('p', typeof value === 'string' ? value : null);
      return;
    }
    if (action === 'accent') {
      this.editor.styleSelected('a', typeof value === 'string' ? value : null);
      return;
    }
    const resizeActions: Record<string, [string, number]> = {
      scaleDown: ['xz', -1],
      scaleUp: ['xz', 1],
      widthDown: ['x', -1],
      widthUp: ['x', 1],
      depthDown: ['z', -1],
      depthUp: ['z', 1],
      heightDown: ['y', -1],
      heightUp: ['y', 1],
      resetScale: ['reset', 0],
    };
    if (resizeActions[action]) {
      this.editor.resizeSelected(...resizeActions[action]);
      return;
    }
    if (action === 'resize' && Array.isArray(value)) {
      this.editor.resizeSelected(String(value[0]), Number(value[1]));
      return;
    }
    if (action === 'sofa') this.editor.modifySofa(String(value));
    else if (action.startsWith('sofa:')) this.editor.modifySofa(action.slice(5));
  }

  setRoomFinish(kind: 'floor' | 'wall', value: string): void {
    if (kind === 'floor') this.editor?.setRoomFloor(value);
    else this.editor?.beginPaint(value);
  }

  exitRoom(): void {
    this.editor?.exitRoom();
  }

  getCatalog(): typeof CATALOG {
    return CATALOG;
  }

  setQuality(quality: QualityPreset): void {
    if (quality === this.state.quality) return;
    this.state.quality = quality;
    this.productionPipeline?.setQuality(quality);
    // Restarts adaptive resolution at full scale with a fresh warm-up.
    this.adaptiveQuality.setPreset(quality);
    this.applyQuality();
    this.resize();
    this.shadowCache.invalidate();
    // Smooth draws to the canvas, the other presets to a target: another shader variant.
    this.drawsToScreen = false;
    this.drawsOffscreen = false;
    this.schedulePrewarm();
    this.emitState();
  }

  registerPbrHook(hook: PbrHook): () => void {
    const cleanup = hook({
      scene: this.scene,
      world: this.world,
      materials: this.materials,
      renderer: this.renderer,
    });
    if (!cleanup) return () => undefined;
    this.hookCleanups.push(cleanup);
    return () => {
      const index = this.hookCleanups.indexOf(cleanup);
      if (index >= 0) this.hookCleanups.splice(index, 1);
      cleanup();
    };
  }

  getDebugApi(): SceneDebugApi {
    return {
      scene: this.scene,
      world: this.world,
      camera: this.camera,
      renderer: this.renderer,
      orbit: this.orbit,
      house: this.house,
      materials: this.materials,
      furniture: this.furniture,
      editor: this.editor,
      getState: () => this.getState(),
      getMergeReport: () => ({ ...this.mergeReport }),
      getAudioMode: () => this.activeAudioMode,
      start: () => this.start(),
      stop: () => this.stop(),
      renderOnce: () => {
        // Scripted frames carry no time, so the rebuild debounce would never
        // run out: bring the snapshots to their steady state first.
        this.flushSnapshots();
        this.tick(0);
      },
      setFloor: (floor) => this.setFloor(floor),
      setTimeOfDay: (time) => this.setTimeOfDay(time),
      setQuality: (preset) => this.setQuality(preset),
      setWalk: (enabled) => this.setWalk(enabled, false),
      invalidateShadows: () => this.invalidateShadows(),
      getRenderStats: () => this.getRenderStats(),
      snapshots: {
        stats: () => this.snapshots.stats(),
        setForcedOff: (off) => {
          this.snapshots.setForcedOff(off);
          this.shadowCache.invalidate();
        },
        flush: () => this.flushSnapshots(),
        invalidate: (level) => this.snapshots.invalidate(level),
      },
      view: (position, target) => {
        // Scripted views must be exact: flush the orbit momentum left over
        // from damping or auto-orbit, then place the camera with a zero step.
        this.orbit.enableDamping = false;
        this.orbit.update(0);
        this.camera.position.fromArray(position);
        this.orbit.target.fromArray(target);
        this.orbit.update(0);
        this.orbit.enableDamping = true;
        this.lightBudget.refresh();
      },
    };
  }

  validateIds(): ReturnType<typeof validateFurnitureIds> {
    return validateFurnitureIds(this.house);
  }

  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.cancelPrewarm();
    this.scene.onBeforeRender = () => undefined;
    this.resizeObserver?.disconnect();
    this.editor?.setEnabled(false);
    this.walkControls.unlock();
    this.walkControls.removeEventListener('unlock', this.onWalkUnlock);
    this.win.removeEventListener('keydown', this.onKeyDown);
    this.win.removeEventListener('keyup', this.onKeyUp);
    this.win.removeEventListener('pointerdown', this.onAudioUnlock);
    this.win.removeEventListener('blur', this.onBlur);
    this.win.document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.orbit.dispose();
    this.walkControls.dispose();
    this.lobbyAudio.stop();
    this.holidayAudio.stop();
    for (const cleanup of this.hookCleanups.splice(0)) cleanup();
    this.productionPipeline?.dispose();
    this.lightBudget.dispose();
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    // Puts every original back and frees the baked buffers before the world goes.
    this.snapshots.dispose();
    disposeObjectTree(this.world);
    disposeObjectTree(this.landscape.sky);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.renderer.dispose();
    this.renderer.domElement.remove();
    if (this.debugInstalled) delete (this.win as unknown as Record<string, unknown>).CH;
    this.emit('dispose', undefined);
    this.listeners.clear();
  }

  private configureLights(): void {
    this.sun.position.set(52, 78, -46);
    this.sun.target.position.copy(planToWorld({ x: W / 2, y: 8, z: D / 2 }));
    this.sun.castShadow = true;
    this.sun.shadow.camera.left = -62;
    this.sun.shadow.camera.right = 62;
    this.sun.shadow.camera.top = 62;
    this.sun.shadow.camera.bottom = -62;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 260;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 2;
    this.scene.add(this.hemisphere, this.ambient, this.sun, this.sun.target);
  }

  private constructWorld(): void {
    for (let index = 0; index < 4; index++) {
      this.house.levels[index]!.add(this.house.furn[index]!);
      for (const label of this.house.labels[index] ?? []) this.labels.add(label);
    }
    this.world.name = 'city-home-world';
    this.world.userData.coordinateSystem = 'mirrored-plan';
    this.world.scale.x = -1;
    this.world.add(
      this.house.site,
      this.house.roof,
      this.house.optional,
      ...this.house.levels,
      this.landscape.ground,
      this.labels,
    );
    this.scene.add(this.world, this.landscape.sky);
  }

  private applyFloor(): void {
    const enclosed = this.state.floor === 'all' || this.state.mode === 'walk';
    const top = enclosed ? 3 : this.state.floor as number;
    this.seasons.setFloor(enclosed ? 'all' : this.state.floor);
    for (const flight of this.house.optional.children) flight.visible = Number(flight.userData.startLevel ?? 1) <= top;
    for (let index = 0; index < 4; index++) this.house.levels[index]!.visible = index <= top;
    this.house.roof.visible = enclosed;
    if (this.house.tray) this.house.tray.visible = this.state.mode === 'walk' || this.state.floor === 'all';
    this.house.ceilings.forEach((group) => {
      group.visible = this.state.mode === 'walk' || this.state.floor === 'all';
    });
    this.updateLabels();
    // Whole storeys of casters and fixtures just appeared or disappeared.
    this.shadowCache.invalidate();
    this.lightBudget.refresh();
    this.syncSnapshots();
  }

  /** Bakes or swaps whatever is pending right now instead of over the next frames. */
  private flushSnapshots(): void {
    if (this.snapshots.flush()) this.shadowCache.invalidate();
  }

  /** Tells the snapshots which levels are on screen and which one is being edited. */
  private syncSnapshots(): void {
    this.snapshots.setActive({
      floor: this.state.floor,
      mode: this.state.mode,
      editing: this.state.editing || this.editor?.enabled === true,
      focusedLevel: this.editor?.focusedRoom?.level ?? null,
    });
  }

  private updateLabels(): void {
    const enabled = this.labels.userData.enabled === true;
    this.house.labels.forEach((labels, index) => {
      const visible = enabled && this.state.mode !== 'walk' && this.state.floor !== 'all' && this.state.floor === index;
      for (const label of labels) label.visible = visible;
    });
  }

  private stepWalk(deltaSeconds: number): void {
    const speed = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 22 : 11;
    const forwardAmount = Number(this.keys.has('KeyW')) - Number(this.keys.has('KeyS'));
    const rightAmount = Number(this.keys.has('KeyD')) - Number(this.keys.has('KeyA'));
    const position = this.camera.position;
    if (forwardAmount !== 0 || rightAmount !== 0) {
      const forward = this.walkForward;
      this.camera.getWorldDirection(forward);
      forward.y = 0;
      forward.normalize();
      const right = this.walkRight.crossVectors(forward, UP);
      const move = this.walkMove.set(0, 0, 0)
        .addScaledVector(forward, forwardAmount)
        .addScaledVector(right, rightAmount);
      if (move.lengthSq() > 0) position.addScaledVector(move.normalize(), speed * deltaSeconds);
    }
    position.y = BASE[this.walkFloor]! + 5.4;
    position.x = Math.max(-(W + 14), Math.min(14, position.x));
    position.z = Math.max(-14, Math.min(D + 16, position.z));
  }

  private stepGarage(deltaSeconds: number): void {
    const target = this.state.garageOpen ? GARAGE_OPEN_ANGLE : 0;
    if (this.garageAngle === target) return;
    let angle = this.garageAngle + (target - this.garageAngle) * Math.min(1, deltaSeconds * 2.5);
    // The ease never arrives on its own; settle so the doors (and their shadow) can rest.
    if (Math.abs(target - angle) < 0.002) angle = target;
    this.garageAngle = angle;
    for (const door of this.house.garageDoors) door.rotation.x = angle;
    this.shadowCache.invalidate();
  }

  private stepSmoke(deltaSeconds: number): void {
    if (!this.house.smoke || !this.house.roof.visible) return;
    for (const puff of this.house.smoke.children) {
      let age = Number(puff.userData.age ?? 0) + deltaSeconds * 0.2;
      if (age > 1) age -= 1;
      puff.userData.age = age;
      const drift = Number(puff.userData.drift ?? 0);
      puff.position.set(
        Math.sin(age * 6 + drift) * (0.25 + age * 1.4) + age * 2.4,
        age * 8,
        Math.cos(age * 5 + drift) * (0.25 + age * 1.1),
      );
      const scale = 0.9 + age * 3.6;
      puff.scale.set(scale, scale, 1);
      const sprite = puff as Object3D & { material?: Material & { opacity?: number } };
      if (sprite.material && 'opacity' in sprite.material) {
        sprite.material.opacity = age < 0.12
          ? (age / 0.12) * 0.5
          : 0.5 * (1 - (age - 0.12) / 0.88);
      }
    }
  }

  private onKeyDown(event: KeyboardEvent): void {
    this.keys.add(event.code);
    if (this.state.mode !== 'walk' || (event.code !== 'KeyQ' && event.code !== 'KeyE')) return;
    this.walkFloor = Math.max(0, Math.min(3, this.walkFloor + (event.code === 'KeyE' ? 1 : -1)));
    this.state.floor = this.walkFloor as Floor;
    this.camera.position.y = BASE[this.walkFloor]! + 5.4;
    this.applyFloor();
    this.emitState();
  }

  private onKeyUp(event: KeyboardEvent): void {
    this.keys.delete(event.code);
  }

  private onWalkUnlock(): void {
    if (this.disposed || this.state.mode !== 'walk') return;
    this.state.mode = 'orbit';
    this.orbit.enabled = true;
    this.applyFloor();
    this.emitState();
  }

  private applyQuality(): void {
    const limits = this.constrained ? CONSTRAINED_LIMITS : undefined;
    const devicePixelRatio = this.win.devicePixelRatio || 1;
    this.lastDevicePixelRatio = devicePixelRatio;
    // Steps below this would only hit the preset's minimum ratio and change nothing.
    this.adaptiveQuality.setMinScale(resolveMinAdaptiveScale(this.state.quality, devicePixelRatio, limits));
    applyQuality(this.renderer, this.sun, this.state.quality, this.adaptiveScale, devicePixelRatio, limits);
  }

  private setFixtureIntensity(light: Object3D, evening: boolean): void {
    if ('intensity' in light) {
      (light as Object3D & { intensity: number }).intensity = evening ? Number(light.userData.evening ?? 0) : 0;
    }
  }

  private seasonChanged(): void {
    // Tree crowns, snow cover and holiday sets cast shadows and carry lights.
    this.shadowCache.invalidate();
    this.lightBudget.refresh();
  }

  /**
   * Every point and spot light under the world becomes a source for the
   * light budget: the house and landscape fixtures, and the holiday lights
   * the seasons module builds for itself.
   */
  private registerLightSources(): void {
    this.world.updateMatrixWorld(true);
    const position = new Vector3();
    const target = new Vector3();
    this.world.traverse((object) => {
      const flags = object as Object3D & { isPointLight?: boolean; isSpotLight?: boolean };
      if (!flags.isPointLight && !flags.isSpotLight) return;
      const light = object as PointLight | SpotLight;
      light.getWorldPosition(position);
      // The entry recess and the terraces are inside the outline yet open to the outside.
      const placement = classifyFixture({
        planX: -position.x,
        planZ: position.z,
        width: W,
        depth: D,
        outdoors: light.userData.outdoors === true,
      });
      const exterior = placement.exterior;
      let level = -1;
      for (let parent = light.parent; parent; parent = parent.parent) {
        const index = (this.house.levels as Object3D[]).indexOf(parent);
        if (index >= 0) level = index;
      }
      if (level < 0 && !exterior) level = levelAt(position.y);
      // Plan x runs the other way from world x under the mirrored root.
      let outward = placement.outward ? { x: -placement.outward.x, z: placement.outward.z } : null;
      if ((light as SpotLight).isSpotLight) {
        // A wall washer sits just outside the face it lights.
        (light as SpotLight).target.getWorldPosition(target);
        outward = horizontalDirection(position.x - target.x, position.z - target.z);
      }
      this.lightBudget.addSource(light, { level, exterior, outward });
    });
  }

  private updateLightBudget(deltaSeconds: number): void {
    const focus = this.lightFocus;
    const walking = this.state.mode === 'walk';
    const position = this.camera.position;
    focus.target = walking ? null : this.orbit.target;
    focus.peelLevel = !walking && this.state.floor !== 'all' ? this.state.floor : null;
    if (walking) {
      focus.insideLevel = this.walkFloor;
    } else {
      const inside = -position.x > 0 && -position.x < W && position.z > 0 && position.z < D
        && position.y > -1.5 && position.y < 44;
      const level = inside ? levelAt(position.y) : null;
      focus.insideLevel = level !== null && focus.peelLevel !== null && level > focus.peelLevel ? null : level;
    }
    this.lightBudget.update(deltaSeconds, focus);
    const rendered = this.lightBudget.rendered;
    const variant = `${rendered.point}:${rendered.spot}`;
    if (variant !== this.lightPoolVariant) {
      // A different number of lights is a different shader variant, also for
      // the shadow depth pass (see ShadowCache.invalidate).
      this.lightPoolVariant = variant;
      this.shadowCache.invalidate(2);
      // The compile that follows is a hitch, not load.
      this.adaptiveQuality.pause();
      // Whatever is still uncompiled for the other variants can now be warmed.
      if (this.framesRendered > 0) this.schedulePrewarm();
    }
  }

  private updateShadowCache(): void {
    const enabled = this.sun.castShadow && this.renderer.shadowMap.enabled;
    if (enabled) {
      // Furniture is moved by the editor's own pointer and key handlers, so
      // changes are detected here rather than reported.
      this.shadowCache.track(transformSignature(this.shadowRoots));
      // Inflatables sway and the giant skeleton turns its head for as long as
      // a holiday set is up; those are the only casters animated every frame.
      if ((this.state.xmas || this.state.halloween) && this.world.visible) this.shadowCache.invalidate();
    }
    this.shadowCache.beforeRender(enabled);
  }

  /**
   * Compiles the lighting shader variants that are not on screen (the whole
   * light pool by day, no pool by evening) in idle slices shortly after load,
   * so the first switch does not stall while every lit material is recompiled.
   * Materials on screen go first: they are the ones a switch needs at once.
   */
  private schedulePrewarm(delayMs = 800): void {
    this.cancelPrewarm();
    if (!this.prewarmShaders || this.disposed) return;
    this.prewarmPending = true;
    const generation = this.prewarmGeneration;
    this.prewarmTimer = this.win.setTimeout(() => {
      this.prewarmTimer = null;
      if (generation === this.prewarmGeneration) this.runPrewarm(generation, 0);
    }, delayMs);
  }

  private cancelPrewarm(): void {
    this.prewarmGeneration++;
    this.prewarmPending = false;
    if (this.prewarmTimer !== null) this.win.clearTimeout(this.prewarmTimer);
    this.prewarmTimer = null;
    this.prewarmTarget?.dispose();
    this.prewarmTarget = null;
  }

  /** Runs `callback` with a time budget in milliseconds at the next quiet moment. */
  private whenIdle(generation: number, callback: (budgetMs: number) => void, fallbackMs = 30): void {
    const run = (deadline?: IdleDeadline): void => {
      if (this.disposed || generation !== this.prewarmGeneration) return;
      const budget = !deadline
        ? PREWARM_SLICE_MS
        : deadline.didTimeout
          ? PREWARM_BUSY_SLICE_MS
          : Math.max(PREWARM_SLICE_MS, Math.min(deadline.timeRemaining(), PREWARM_BUSY_SLICE_MS));
      callback(budget);
    };
    // The timeout keeps the work moving on a machine too busy to ever be idle.
    const idle = (this.win as IdleWindow).requestIdleCallback;
    if (idle) idle.call(this.win, run, { timeout: 150 });
    else this.win.setTimeout(() => run(), fallbackMs);
  }

  private runPrewarm(generation: number, attempt: number): void {
    if (this.disposed || this.renderer.getContext().isContextLost()) {
      this.prewarmPending = false;
      return;
    }
    if (this.framesRendered < 2 || (!this.drawsToScreen && !this.drawsOffscreen)) {
      // Nothing has been drawn yet, so the live variant is not known.
      if (attempt < 40) {
        this.prewarmTimer = this.win.setTimeout(() => {
          this.prewarmTimer = null;
          if (generation === this.prewarmGeneration) this.runPrewarm(generation, attempt + 1);
        }, 250);
      } else {
        this.prewarmPending = false;
      }
      return;
    }
    // What is on screen is compiled already. A daytime holiday set renders a
    // few pool lights, which is neither of the two variants warmed here.
    const pools: Array<'full' | 'none'> = [];
    if (!this.lightBudget.full) pools.push('full');
    if (this.lightBudget.enabled) pools.push('none');
    const jobs: Array<{ key: string; offscreen: boolean; pool: 'full' | 'none' }> = [];
    for (const pool of pools) {
      for (const offscreen of [true, false]) {
        if (!(offscreen ? this.drawsOffscreen : this.drawsToScreen)) continue;
        const key = `${offscreen ? 'target' : 'canvas'}:${pool}`;
        if (!this.warmed.has(key)) jobs.push({ key, offscreen, pool });
      }
    }
    if (jobs.length === 0) {
      this.prewarmPending = false;
      return;
    }

    // One representative per (material, shader-relevant object traits),
    // whatever is being drawn right now ahead of what is hidden.
    const seen = new Set<string>();
    const objects: Object3D[] = [];
    const collect = (object: Object3D): void => {
      const renderable = object as Object3D & {
        material?: Material | Material[];
        geometry?: { attributes: Record<string, unknown>; morphAttributes?: Record<string, unknown> };
        isInstancedMesh?: boolean;
        isSkinnedMesh?: boolean;
        isBatchedMesh?: boolean;
        instanceColor?: unknown;
      };
      if (!renderable.material || !renderable.geometry) return;
      const materials = Array.isArray(renderable.material) ? renderable.material : [renderable.material];
      const kind = renderable.isInstancedMesh ? 'instanced' : renderable.isBatchedMesh ? 'batched'
        : renderable.isSkinnedMesh ? 'skinned' : object.type;
      const traits = `${kind}|${object.receiveShadow ? 1 : 0}|${renderable.instanceColor ? 1 : 0}|`
        + `${Object.keys(renderable.geometry.attributes).join(',')}|`
        + `${Object.keys(renderable.geometry.morphAttributes ?? {}).join(',')}`;
      let fresh = false;
      for (const material of materials) {
        const key = `${material.uuid}|${traits}`;
        if (!seen.has(key)) {
          seen.add(key);
          fresh = true;
        }
      }
      if (fresh) objects.push(object);
    };
    this.scene.traverseVisible(collect);
    this.scene.traverse(collect);

    // Lit-scene programs differ between the canvas and any render target.
    const offscreenTarget = new WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.prewarmTarget = offscreenTarget;
    let job = 0;
    let index = 0;
    const slice = (budgetMs: number): void => {
      const renderer = this.renderer;
      if (renderer.getContext().isContextLost()) {
        this.cancelPrewarm();
        return;
      }
      const started = this.win.performance.now();
      const current = jobs[job]!;
      const previousTarget = renderer.getRenderTarget();
      this.lightBudget.forceVisible(current.pool);
      renderer.setRenderTarget(current.offscreen ? offscreenTarget : null);
      try {
        while (index < objects.length && this.win.performance.now() - started < budgetMs) {
          renderer.compile(objects[index++]!, this.camera, this.scene);
        }
      } finally {
        renderer.setRenderTarget(previousTarget);
        this.lightBudget.restoreVisible();
      }
      if (index >= objects.length) {
        this.warmed.add(current.key);
        index = 0;
        job++;
      }
      if (job < jobs.length) {
        this.whenIdle(generation, slice);
      } else {
        offscreenTarget.dispose();
        this.prewarmTarget = null;
        this.finalizePrograms(generation, 0);
      }
    };
    this.whenIdle(generation, slice);
  }

  /**
   * Three defers each program's link check and uniform lookup to its first
   * draw. Doing that here, once the driver reports the program ready, leaves
   * nothing for the frame that first uses it.
   */
  private finalizePrograms(generation: number, attempt: number): void {
    const programs = (this.renderer.info.programs ?? []) as unknown as WarmableProgram[];
    const parallel = this.renderer.extensions.has('KHR_parallel_shader_compile');
    const started = this.win.performance.now();
    let pending = 0;
    for (const program of programs) {
      if (this.finalizedPrograms.has(program)) continue;
      if (typeof program.getUniforms !== 'function' || typeof program.isReady !== 'function') continue;
      // With the parallel-compile extension only finished programs are
      // touched. Without it readiness cannot be polled and the lookup blocks
      // until the driver is done, so the time budget spaces those out.
      if (this.win.performance.now() - started >= PREWARM_SLICE_MS || !program.isReady()) {
        pending++;
        continue;
      }
      try {
        program.getUniforms();
        program.getAttributes?.();
      } catch {
        // A program that fails here fails the same way, and is reported, on first use.
      }
      this.finalizedPrograms.add(program);
    }
    if (pending > 0 && attempt < 400) {
      this.prewarmTimer = this.win.setTimeout(() => {
        this.prewarmTimer = null;
        if (generation === this.prewarmGeneration && !this.disposed) this.finalizePrograms(generation, attempt + 1);
      }, parallel ? 100 : 60);
    } else {
      this.prewarmPending = false;
    }
  }

  private runPbrHooks(hooks: PbrHook[]): void {
    for (const hook of hooks) this.registerPbrHook(hook);
  }

  private installDebugApi(): void {
    (this.win as unknown as Record<string, unknown>).CH = this.getDebugApi();
    this.debugInstalled = true;
  }

  private emit<K extends keyof SceneEventMap>(type: K, event: SceneEventMap[K]): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  private emitState(): void {
    this.emit('state', this.getState());
  }

  private assertActive(): void {
    if (this.disposed) throw new Error('SceneController has been disposed');
  }
}

/** Storey whose floor is at or below the given height. */
function levelAt(y: number): number {
  let level = 0;
  for (let index = 1; index < BASE.length; index++) if (y >= BASE[index]!) level = index;
  return level;
}

function horizontalDirection(x: number, z: number): { x: number; z: number } | null {
  const length = Math.hypot(x, z);
  return length > 1e-6 ? { x: x / length, z: z / length } : null;
}

function parseFloor(value: string): Floor {
  if (value === 'all') return 'all';
  const floor = Number(value);
  if (floor === 0 || floor === 1 || floor === 2 || floor === 3) return floor;
  throw new RangeError(`Invalid floor: ${value}`);
}

export function createSceneController(options: SceneControllerOptions): SceneController {
  return new SceneController(options);
}

export { AERIAL_POSITION, AERIAL_TARGET };
