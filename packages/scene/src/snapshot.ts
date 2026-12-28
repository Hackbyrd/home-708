import {
  Group,
  Material,
  Matrix4,
  Mesh,
  Vector3,
  type BufferAttribute,
  type BufferGeometry,
  type Color,
  type Object3D,
} from 'three';
import { bakeGeometries, bakeSize, bakedBytes, geometryBytes, isBakeable, type BakeSource } from './bake.js';
import type { Floor, HouseModel } from './types.js';

/**
 * Static per-level snapshots.
 *
 * Even after the construction-time merge a level is still a few hundred
 * meshes: every furniture piece keeps one mesh per material so it can be
 * dragged and restyled, and every wall keeps one mesh per material so paint
 * can find its segments. None of that matters while nobody is editing the
 * level, so each level can instead be drawn as one mesh per material: a
 * "snapshot" baked from the level's current furniture, walls and fittings.
 *
 * How the swap works, and why:
 *
 * - The originals are hidden mesh by mesh (`mesh.visible = false`), never by
 *   hiding a furniture piece, a furniture group or a level. The renderer and
 *   the shadow pass skip an invisible object's whole subtree, so hiding a
 *   group would also switch off the evening lights parented under a level;
 *   hiding leaf meshes cannot. Layers are not used either: `Raycaster` tests
 *   layers but ignores `visible`, so every pick the app makes (room
 *   double-click, wall and furniture picks, clearance rays) still hits the
 *   hidden originals exactly as before, while the snapshot meshes themselves
 *   opt out of raycasting.
 * - Each hidden mesh is tagged `userData.snapshotHidden`. The editor clones
 *   pieces (duplicate, saved copies) and `clone()` carries both `visible` and
 *   `userData`, so a copy of a hidden piece is recognisable and restored.
 * - Floor picks, transparent and instanced meshes, lights, sprites, ceilings,
 *   garage doors and smoke are never touched: they keep drawing as authored.
 *   Neither is a furniture piece that is itself one mesh: a piece's own
 *   `visible` flag is the editor's saved "hidden" state.
 * - Geometry buffers are new arrays; materials are deliberately the same
 *   instances the originals use, so evening glow, seasons and environment
 *   tweaks reach the snapshot without a rebuild.
 *
 * - A bucket with a lot of geometry is split into a few spatial chunks (a
 *   coarse grid over the level), each its own mesh with its own bounding
 *   sphere. Aerial and floor-peel views draw every triangle either way, but a
 *   camera standing in a room would otherwise submit the whole level; with
 *   chunks the renderer culls what is behind and beside it again. Small
 *   buckets stay one mesh: a draw call costs more than their triangles.
 * - Once a snapshot's buffers are on the GPU their CPU copies are released;
 *   nothing reads them again (snapshots never raycast and are rebuilt from the
 *   originals). After a lost WebGL context `rebuild()` bakes them afresh.
 *
 * What the controller has to call, and when:
 *
 *   construct     any time before the first frame (nothing is baked yet); once
 *                 the editor has applied the saved layout, `setActive(...)`
 *                 and `flush()` so the first frame already draws snapshots
 *                 (the originals are then never uploaded)
 *   setActive     whenever floor, orbit/walk mode or edit mode changes: at the
 *                 end of applyFloor() and of setEditMode()
 *   invalidate    from the editor's onChange (every save: move, rotate, flip,
 *                 resize, hide, delete, duplicate, place, finish, wall paint,
 *                 sofa rebuild, undo, import, load, reset). No level needed.
 *   update        once per frame before the shadow map and the scene are
 *                 drawn; when it returns true the drawn meshes changed
 *   rebuild       when the WebGL context was restored (the baked arrays are
 *                 gone with the old context's buffers)
 *   dispose       before the world's own geometry is disposed
 *
 * Nothing else needs reporting: toggling the furniture layer is noticed by
 * `update`, quality presets and time of day do not touch geometry, and an
 * edit nobody reported is caught when the level leaves edit mode and by a
 * once-a-second audit of one level.
 */
export interface SnapshotOptions {
  house: Pick<HouseModel, 'levels' | 'furn' | 'ceilings' | 'garageDoors' | 'tray' | 'smoke'>;
  /**
   * Phones and tablets: a tighter buffer budget, and a level only ever holds
   * its originals or its snapshot on the GPU, never both.
   */
  constrained?: boolean;
  /** Set false to keep every level on its originals (the controller's off switch). */
  enabled?: boolean;
  /** Bake walls and level fittings as well as furniture. Defaults to true. */
  includeShell?: boolean;
  /** Ceiling for all snapshot buffers together, in bytes. */
  budgetBytes?: number;
  /** Quiet time after a detected change before the level is baked again, in seconds. */
  rebuildDelay?: number;
  /**
   * Never keep a level's originals and its snapshot on the GPU together: the
   * snapshot is freed as soon as the level shows its originals, at the cost of
   * a bake when it comes back. Defaults to `constrained`.
   */
  exclusiveBuffers?: boolean;
  /**
   * Drop each snapshot buffer's CPU copy once it has been uploaded. Defaults
   * to true; `rebuild()` must then be called when a lost context is restored.
   */
  releaseArrays?: boolean;
  /**
   * Leaf meshes with a bounding radius of at least this many feet are not
   * baked (see `SNAPSHOT_OCCLUDER_RADIUS`, the default). 0 bakes everything.
   */
  occluderRadius?: number;
}

export interface SnapshotView {
  floor: Floor;
  mode: 'orbit' | 'walk';
  editing: boolean;
  /**
   * Level of the room the editor is focused on. Accepted so the controller can
   * pass its whole view state; room focus alone keeps the snapshot because
   * picking still reaches the hidden originals.
   */
  focusedLevel?: number | null;
}

export type SnapshotLevelState = 'snapshot' | 'originals' | 'pending' | 'over-budget' | 'idle';

export interface SnapshotLevelStats {
  level: number;
  state: SnapshotLevelState;
  /** Original meshes the snapshot stands in for. */
  sourceMeshes: number;
  /** Meshes the snapshot draws instead. */
  snapshotMeshes: number;
  triangles: number;
  vertices: number;
  /** Vertex plus index bytes held by this level's snapshot. */
  bytes: number;
}

export interface SnapshotStats {
  enabled: boolean;
  forcedOff: boolean;
  budgetBytes: number;
  /** Bytes of every snapshot buffer currently allocated. */
  bytes: number;
  /** Mesh draws avoided per pass by the levels currently showing their snapshot. */
  drawMeshesSaved: number;
  triangles: number;
  vertices: number;
  builds: number;
  lastBuildMs: number;
  levels: SnapshotLevelStats[];
}

/** Ceiling for all snapshot buffers together; the default layout bakes to about 17.5 MB. */
export const SNAPSHOT_BUDGET_BYTES = 24 * 1024 * 1024;
/**
 * The same on phones and tablets. There a level only ever holds its originals
 * or its snapshot on the GPU, and the snapshot is the smaller of the two
 * (packed normals, no unused texture coordinates), so every level that bakes
 * lowers GPU memory. A tighter budget only left levels on their originals.
 */
export const SNAPSHOT_BUDGET_BYTES_CONSTRAINED = SNAPSHOT_BUDGET_BYTES;

/** Buckets below this many vertices stay one mesh: too little to be worth a second draw. */
const CHUNK_BUCKET_VERTICES = 6000;
/** A chunk smaller than this is folded into the bucket's level-wide chunk. */
const CHUNK_MIN_VERTICES = 1500;
/** Grid over the level's footprint: columns across the front, rows front to back. */
const CHUNK_COLUMNS = 2;
const CHUNK_ROWS = 3;
/** Cells are never narrower than this (plan units, feet); a small level gets fewer of them. */
const CHUNK_MIN_CELL = 8;
/** A source wider than this share of a cell (a floor, a long wall) belongs to no cell. */
const CHUNK_WIDE_SHARE = 0.75;

const HIDDEN_FLAG = 'snapshotHidden';
const DEFAULT_ON_BEFORE_COMPILE = Material.prototype.onBeforeCompile;
const AUDIT_INTERVAL_SECONDS = 1;

type Target = 'snapshot' | 'originals' | 'idle';

interface ChunkSource extends BakeSource {
  /** Centre and radius of the source in the level's frame. */
  x: number;
  z: number;
  radius: number;
  vertices: number;
  indices: number;
}

interface Bucket {
  material: Material;
  castShadow: boolean;
  receiveShadow: boolean;
  renderOrder: number;
  sources: ChunkSource[];
  vertices: number;
  indices: number;
  uv: boolean;
}

/** One mesh of a snapshot: all of a small bucket, or one spatial part of a large one. */
interface Chunk {
  bucket: Bucket;
  sources: ChunkSource[];
  vertices: number;
  indices: number;
}

/** Plan-space rectangle the chunk grid is laid over. */
interface ChunkGrid {
  minX: number;
  minZ: number;
  columns: number;
  rows: number;
  cellX: number;
  cellZ: number;
}

/** Lay the grid over the span of the source centres. */
function chunkGrid(minX: number, maxX: number, minZ: number, maxZ: number): ChunkGrid {
  const spanX = Math.max(0, maxX - minX);
  const spanZ = Math.max(0, maxZ - minZ);
  const columns = Math.max(1, Math.min(CHUNK_COLUMNS, Math.floor(spanX / CHUNK_MIN_CELL)));
  const rows = Math.max(1, Math.min(CHUNK_ROWS, Math.floor(spanZ / CHUNK_MIN_CELL)));
  return { minX, minZ, columns, rows, cellX: spanX / columns || 1, cellZ: spanZ / rows || 1 };
}

/**
 * Split a bucket into spatial chunks. Sources are assigned by their centre;
 * anything too wide for a cell, and any cell too small to earn a draw call,
 * goes to one level-wide chunk.
 */
function chunksOf(bucket: Bucket, grid: ChunkGrid): Chunk[] {
  const whole: Chunk = { bucket, sources: bucket.sources, vertices: bucket.vertices, indices: bucket.indices };
  if (bucket.vertices < CHUNK_BUCKET_VERTICES || grid.columns * grid.rows === 1) return [whole];
  const wide: Chunk = { bucket, sources: [], vertices: 0, indices: 0 };
  const cells = new Map<number, Chunk>();
  const put = (chunk: Chunk, source: ChunkSource): void => {
    chunk.sources.push(source);
    chunk.vertices += source.vertices;
    chunk.indices += source.indices;
  };
  // Only an axis that is actually divided limits how wide a source may be.
  const wideRadius = CHUNK_WIDE_SHARE * Math.min(
    grid.columns > 1 ? grid.cellX : Infinity,
    grid.rows > 1 ? grid.cellZ : Infinity,
  );
  for (const source of bucket.sources) {
    if (source.radius > wideRadius) {
      put(wide, source);
      continue;
    }
    const column = Math.min(grid.columns - 1, Math.max(0, Math.floor((source.x - grid.minX) / grid.cellX)));
    const row = Math.min(grid.rows - 1, Math.max(0, Math.floor((source.z - grid.minZ) / grid.cellZ)));
    const key = row * grid.columns + column;
    let cell = cells.get(key);
    if (!cell) {
      cell = { bucket, sources: [], vertices: 0, indices: 0 };
      cells.set(key, cell);
    }
    put(cell, source);
  }
  const chunks: Chunk[] = [];
  for (const cell of cells.values()) {
    if (cell.vertices >= CHUNK_MIN_VERTICES) chunks.push(cell);
    else for (const source of cell.sources) put(wide, source);
  }
  if (wide.sources.length > 0) chunks.push(wide);
  return chunks.length > 1 ? chunks : [whole];
}

/** Lets go of an uploaded buffer's CPU copy; the GPU holds the only one from here on. */
function releaseArray(this: BufferAttribute): void {
  (this as unknown as { array: null }).array = null;
}

function releaseAfterUpload(geometry: BufferGeometry): void {
  for (const attribute of Object.values(geometry.attributes)) (attribute as BufferAttribute).onUpload(releaseArray);
  geometry.index?.onUpload(releaseArray);
}

const chunkCentre = new Vector3();

/**
 * A leaf mesh at least this large (bounding radius, feet) keeps drawing as
 * itself. Walls, floors, long trims and rugs cover most of the pixels of a
 * room view, and the renderer draws meshes of one material nearest first, so
 * the near wall rejects the fragments of everything behind it. Folded into a
 * level-wide mesh they are drawn in a fixed order and the hidden ones are
 * shaded before they are covered: measured on the Smooth preset, the kitchen
 * view took 25% longer than with the originals. They are a quarter of the
 * meshes and a small share of the triangles, so leaving them costs about 190
 * draw calls in the aerial view and buys the ordering, and exact culling, back.
 */
export const SNAPSHOT_OCCLUDER_RADIUS = 6;

function isLargeOccluder(mesh: Mesh, limit: number): boolean {
  if (limit <= 0 || mesh.children.length > 0) return false;
  if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
  return mesh.geometry.boundingSphere!.radius * mesh.matrixWorld.getMaxScaleOnAxis() >= limit;
}

interface LevelState {
  group: Group;
  target: Target;
  built: boolean;
  showing: boolean;
  /** A change may have happened; compare signatures on the next update. */
  suspect: boolean;
  dirty: boolean;
  overBudget: boolean;
  cooldown: number;
  signature: string;
  furnitureVisible: boolean;
  hidden: Mesh[];
  sourceMeshes: number;
  triangles: number;
  vertices: number;
  bytes: number;
}

type MeshFlags = Mesh & {
  isInstancedMesh?: boolean | undefined;
  isSkinnedMesh?: boolean | undefined;
  isBatchedMesh?: boolean | undefined;
};

/** Three numbers every material at runtime; the bundled typings leave the field out. */
const materialId = (material: Material): number => (material as Material & { id: number }).id;

function effectivelyVisible(object: Object3D): boolean {
  return object.visible || object.userData[HIDDEN_FLAG] === true;
}

function isPlainContainer(object: Object3D): boolean {
  return object.type === 'Group' || object.type === 'Object3D';
}

/** A mesh the snapshot can reproduce exactly: opaque, single material, ordinary geometry. */
function canBake(mesh: MeshFlags): boolean {
  if (mesh.isInstancedMesh || mesh.isSkinnedMesh || mesh.isBatchedMesh) return false;
  const material = mesh.material;
  if (!material || Array.isArray(material)) return false;
  if (material.transparent || !material.visible || !material.depthTest || !material.depthWrite) return false;
  if (mesh.customDepthMaterial || mesh.customDistanceMaterial) return false;
  if (mesh.layers.mask !== 1) return false;
  return isBakeable(mesh.geometry);
}

/** Hiding a mesh hides everything under it, so everything under it must bake too. */
function subtreeBakes(node: Object3D): boolean {
  for (const child of node.children) {
    if (!effectivelyVisible(child)) continue;
    if ((child as Mesh).isMesh) {
      if (!canBake(child as MeshFlags)) return false;
    } else if (!isPlainContainer(child) || child.renderOrder !== 0) {
      return false;
    }
    if (!subtreeBakes(child)) return false;
  }
  return true;
}

/**
 * Texture coordinates are only worth their 8 bytes a vertex when the material
 * samples a texture through them. The environment map does not, and a
 * material with its own shader code is assumed to. A texture only takes
 * effect once the material is flagged for recompilation, which bumps its
 * version, so the answer is remembered per material version.
 */
const uvUse = new WeakMap<Material, { version: number; uses: boolean }>();

function usesUv(material: Material): boolean {
  const known = uvUse.get(material);
  if (known && known.version === material.version) return known.uses;
  const flags = material as Material & { isShaderMaterial?: boolean };
  let uses = Boolean(flags.isShaderMaterial) || material.onBeforeCompile !== DEFAULT_ON_BEFORE_COMPILE;
  if (!uses) {
    const slots = material as unknown as Record<string, { isTexture?: boolean } | null | undefined>;
    for (const key in slots) {
      if (key !== 'envMap' && slots[key]?.isTexture === true) {
        uses = true;
        break;
      }
    }
  }
  uvUse.set(material, { version: material.version, uses });
  return uses;
}

/**
 * Wall-paint coats each carry their own material instance with identical
 * settings per colour; group them by what they look like, not by instance.
 */
function materialKey(mesh: Mesh): string {
  const material = mesh.material as Material & {
    color?: Color;
    roughness?: number;
    metalness?: number;
    envMapIntensity?: number;
    map?: { id: number } | null;
  };
  if (mesh.userData.paint && material.color) {
    return [
      'paint',
      material.type,
      material.color.getHex(),
      material.roughness,
      material.metalness,
      material.envMapIntensity,
      material.side,
      material.map?.id ?? 0,
    ].join(':');
  }
  return String(materialId(material));
}

const hashFloat = new Float32Array(1);
const hashBits = new Uint32Array(hashFloat.buffer);

/** Two independent 32-bit running hashes; a collision would need both to agree. */
class Signature {
  private a = 0x811c9dc5;
  private b = 0x9e3779b9;

  int(value: number): void {
    this.a = Math.imul(this.a ^ value, 16777619) >>> 0;
    this.b = (Math.imul(this.b, 31) + value + (this.b >>> 27)) >>> 0;
  }

  float(value: number): void {
    hashFloat[0] = value;
    this.int(hashBits[0]!);
  }

  transform(object: Object3D): void {
    const { position, quaternion, scale } = object;
    this.float(position.x); this.float(position.y); this.float(position.z);
    this.float(quaternion.x); this.float(quaternion.y); this.float(quaternion.z); this.float(quaternion.w);
    this.float(scale.x); this.float(scale.y); this.float(scale.z);
  }

  toString(): string {
    return `${this.a.toString(16)}:${this.b.toString(16)}`;
  }
}

const now = (): number => globalThis.performance?.now() ?? Date.now();

export class StaticSnapshots {
  private readonly house: SnapshotOptions['house'];
  private readonly includeShell: boolean;
  private readonly rebuildDelay: number;
  private readonly exclusive: boolean;
  private readonly releaseArrays: boolean;
  private readonly occluderRadius: number;
  private readonly levels: LevelState[];
  /** Subtrees the controller shows, hides or animates on its own. */
  private readonly fixed: Set<Object3D>;
  private enabled: boolean;
  private forcedOff = false;
  private flushing = false;
  private disposed = false;
  private budget: number;
  private view: SnapshotView = { floor: 'all', mode: 'orbit', editing: false };
  private auditClock = 0;
  private auditCursor = 0;
  private builds = 0;
  private lastBuildMs = 0;

  constructor(options: SnapshotOptions) {
    this.house = options.house;
    this.enabled = options.enabled !== false;
    this.includeShell = options.includeShell !== false;
    this.rebuildDelay = options.rebuildDelay ?? 0.25;
    this.exclusive = options.exclusiveBuffers ?? options.constrained === true;
    this.releaseArrays = options.releaseArrays !== false;
    this.occluderRadius = options.occluderRadius ?? SNAPSHOT_OCCLUDER_RADIUS;
    this.budget = options.budgetBytes
      ?? (options.constrained ? SNAPSHOT_BUDGET_BYTES_CONSTRAINED : SNAPSHOT_BUDGET_BYTES);
    this.fixed = new Set<Object3D>([
      ...this.house.ceilings,
      ...this.house.garageDoors,
      ...(this.house.tray ? [this.house.tray] : []),
      ...(this.house.smoke ? [this.house.smoke] : []),
    ]);
    this.levels = this.house.levels.map((level, index) => {
      const group = new Group();
      group.name = `static-snapshot:${index}`;
      group.userData.staticSnapshot = true;
      group.visible = false;
      group.matrixAutoUpdate = false;
      level.add(group);
      return {
        group,
        target: 'idle' as Target,
        built: false,
        showing: false,
        suspect: false,
        dirty: false,
        overBudget: false,
        cooldown: 0,
        signature: '',
        furnitureVisible: this.house.furn[index]!.visible,
        hidden: [],
        sourceMeshes: 0,
        triangles: 0,
        vertices: 0,
        bytes: 0,
      };
    });
    this.applyView();
  }

  /**
   * Tell the snapshots what the user is looking at. A level that should show
   * its originals (the one being edited, or everything when snapshots are
   * off) switches back immediately; a level that may show its snapshot does so
   * on the next `update`.
   */
  setActive(view: SnapshotView): void {
    this.view = { ...view };
    this.applyView();
  }

  /**
   * Something about the layout or finishes may have changed on `level` (every
   * level when omitted). Cheap and safe to call often and before the change is
   * applied: the next `update` compares each level against what was baked and
   * only a level that really differs goes back to its originals and is baked
   * again after a quiet moment.
   */
  invalidate(level?: number): void {
    for (const [index, state] of this.levels.entries()) {
      if (level !== undefined && level !== index) continue;
      state.suspect = true;
      state.overBudget = false;
    }
  }

  /**
   * Call once per frame before rendering. Resolves pending invalidations,
   * swaps levels in and out, and bakes at most one level per call so a floor
   * change never stalls on four bakes at once. Returns true when what is drawn
   * changed.
   */
  update(deltaSeconds = 0): boolean {
    if (this.disposed) return false;
    let changed = false;
    let baked = false;

    this.auditClock += deltaSeconds;
    if (this.auditClock >= AUDIT_INTERVAL_SECONDS) {
      // Safety net for a change nobody reported: re-check one level a second.
      this.auditClock = 0;
      this.auditCursor = (this.auditCursor + 1) % this.levels.length;
      const audited = this.levels[this.auditCursor]!;
      if (audited.showing) audited.suspect = true;
    }

    for (const [index, state] of this.levels.entries()) {
      const furnitureVisible = this.house.furn[index]!.visible;
      if (furnitureVisible !== state.furnitureVisible) {
        state.furnitureVisible = furnitureVisible;
        state.suspect = true;
      }

      if (state.suspect) {
        state.suspect = false;
        if (!state.showing) this.restoreOriginals(index);
        if (state.built && this.signatureOf(index) !== state.signature) {
          state.dirty = true;
          state.cooldown = this.rebuildDelay;
          if (state.showing) {
            this.showOriginals(index);
            changed = true;
          }
          // The originals are about to be drawn (and uploaded) again; a level
          // must not hold them and a stale snapshot on the GPU at once.
          if (this.exclusive) this.discard(state);
        }
      }

      if (state.target !== 'snapshot' || state.showing || state.overBudget) continue;
      if (state.built && !state.dirty) {
        this.showSnapshot(index);
        changed = true;
        continue;
      }
      state.cooldown -= deltaSeconds;
      if (!this.flushing && (state.cooldown > 0 || baked)) continue;
      if (this.build(index)) {
        // A level with nothing to bake costs nothing, so it does not use up the frame's bake.
        baked = state.sourceMeshes > 0;
        this.showSnapshot(index);
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Bring every level to its target state now (first frame, a whole layout
   * arriving at once, scripted frames). Returns true when what is drawn changed.
   */
  flush(): boolean {
    this.flushing = true;
    const changed = this.update(0);
    this.flushing = false;
    return changed;
  }

  /** Test hook: draw the originals everywhere, or go back to normal operation. */
  setForcedOff(off: boolean): void {
    this.forcedOff = off;
    this.applyView();
  }

  /** Runtime off switch. Unlike the test hook, switching off also frees the snapshot buffers. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.applyView();
    if (!enabled) for (const state of this.levels) this.discard(state);
  }

  setBudget(bytes: number): void {
    this.budget = bytes;
    for (const state of this.levels) state.overBudget = false;
  }

  stats(): SnapshotStats {
    const levels = this.levels.map((state, level): SnapshotLevelStats => ({
      level,
      state: state.showing
        ? 'snapshot'
        : state.overBudget
          ? 'over-budget'
          : state.target === 'snapshot'
            ? 'pending'
            : state.target,
      sourceMeshes: state.built ? state.sourceMeshes : 0,
      snapshotMeshes: state.built ? state.group.children.length : 0,
      triangles: state.built ? state.triangles : 0,
      vertices: state.built ? state.vertices : 0,
      bytes: state.bytes,
    }));
    const showing = levels.filter((level) => level.state === 'snapshot');
    return {
      enabled: this.enabled,
      forcedOff: this.forcedOff,
      budgetBytes: this.budget,
      bytes: levels.reduce((sum, level) => sum + level.bytes, 0),
      drawMeshesSaved: showing.reduce((sum, level) => sum + level.sourceMeshes - level.snapshotMeshes, 0),
      triangles: showing.reduce((sum, level) => sum + level.triangles, 0),
      vertices: showing.reduce((sum, level) => sum + level.vertices, 0),
      builds: this.builds,
      lastBuildMs: this.lastBuildMs,
      levels,
    };
  }

  /**
   * Throw every snapshot away and bake again on the next `update` or `flush`.
   * Needed after a restored WebGL context: the buffers went with the old
   * context and their CPU copies were released after the upload.
   */
  rebuild(): void {
    if (this.disposed) return;
    for (const [index, state] of this.levels.entries()) {
      this.showOriginals(index);
      this.restoreOriginals(index);
      this.discard(state);
      state.suspect = true;
      state.overBudget = false;
      state.cooldown = 0;
    }
  }

  /** Put every original back, free the snapshot buffers and detach from the house. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const [index, state] of this.levels.entries()) {
      this.showOriginals(index);
      this.restoreOriginals(index);
      this.discard(state);
      state.group.removeFromParent();
    }
  }

  private applyView(): void {
    const { floor, mode, editing } = this.view;
    const enclosed = floor === 'all' || mode === 'walk';
    const top = enclosed ? this.levels.length - 1 : (floor as number);
    for (const [index, state] of this.levels.entries()) {
      let target: Target;
      if (!this.enabled || this.forcedOff || this.disposed) target = 'originals';
      else if (editing && mode !== 'walk' && (floor === 'all' || floor === index)) target = 'originals';
      // A level peeled away is not drawn at all: leave it as it is, bake nothing.
      else if (index > top) target = 'idle';
      else target = 'snapshot';

      if (target === 'snapshot' && state.target !== 'snapshot') {
        // Edits made while the originals were showing may not have been reported.
        state.suspect = true;
      }
      state.target = target;
      if (target === 'originals' && state.showing) this.showOriginals(index);
      if (target === 'originals' && this.exclusive) this.discard(state);
    }
  }

  private showSnapshot(index: number): void {
    const state = this.levels[index]!;
    for (const mesh of state.hidden) {
      mesh.visible = false;
      mesh.userData[HIDDEN_FLAG] = true;
      // The originals are out of the picture; give their GPU buffers back
      // (three re-uploads them when the mesh is drawn again). On a first bake
      // they were never uploaded and this does nothing.
      mesh.traverse((node) => (node as Mesh).geometry?.dispose());
    }
    state.group.visible = true;
    state.showing = true;
  }

  private showOriginals(index: number): void {
    const state = this.levels[index]!;
    if (!state.showing) return;
    state.group.visible = false;
    state.showing = false;
    this.restoreOriginals(index);
  }

  /** Un-hide everything this class hid under a level, including clones of hidden pieces. */
  private restoreOriginals(index: number): void {
    this.house.levels[index]!.traverse((node) => {
      if (node.userData[HIDDEN_FLAG] !== true) return;
      node.visible = true;
      delete node.userData[HIDDEN_FLAG];
    });
  }

  private discard(state: LevelState): void {
    for (const child of [...state.group.children]) {
      (child as Mesh).geometry.dispose();
      state.group.remove(child);
    }
    state.built = false;
    state.dirty = false;
    state.hidden = [];
    state.signature = '';
    state.sourceMeshes = 0;
    state.triangles = 0;
    state.vertices = 0;
    state.bytes = 0;
  }

  /**
   * Walk what a level's snapshot is made from: visible furniture pieces and,
   * when the shell is included, walls and fittings. `visit` returns false to
   * skip a subtree.
   */
  private walk(index: number, visit: (object: Object3D) => boolean): void {
    const level = this.house.levels[index]!;
    const furniture = this.house.furn[index]!;
    const state = this.levels[index]!;
    const recurse = (node: Object3D): void => {
      for (const child of node.children) {
        if (child === state.group || this.fixed.has(child) || child.userData.room) continue;
        if (child === furniture) {
          if (furniture.visible) recurse(furniture);
          continue;
        }
        if (visit(child)) recurse(child);
      }
    };
    if (this.includeShell) recurse(level);
    else if (furniture.visible) recurse(furniture);
  }

  private signatureOf(index: number): string {
    const signature = new Signature();
    signature.int(Number(this.house.furn[index]!.visible));
    this.walk(index, (object) => {
      if (!effectivelyVisible(object)) {
        signature.int(0);
        return false;
      }
      signature.int(object.id);
      signature.transform(object);
      const mesh = object as Mesh;
      if (mesh.isMesh && mesh.material && !Array.isArray(mesh.material)) {
        signature.int(materialId(mesh.material));
        signature.int(Number(usesUv(mesh.material)));
        signature.int(mesh.geometry?.id ?? 0);
        signature.int((mesh.castShadow ? 1 : 0) | (mesh.receiveShadow ? 2 : 0));
        if (mesh.userData.paint) signature.int((mesh.material as Material & { color?: Color }).color?.getHex() ?? 0);
      }
      return true;
    });
    return signature.toString();
  }

  /** Bake a level. Returns false, leaving the originals in place, when it would not fit the budget. */
  private build(index: number): boolean {
    const started = now();
    const state = this.levels[index]!;
    const level = this.house.levels[index]!;
    if (state.showing) this.showOriginals(index);
    this.restoreOriginals(index);
    this.discard(state);

    level.updateWorldMatrix(true, true);
    const levelInverse = new Matrix4().copy(level.matrixWorld).invert();
    const buckets = new Map<string, Bucket>();
    const hidden: Mesh[] = [];
    let sourceMeshes = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    const add = (mesh: Mesh): void => {
      const key = `${materialKey(mesh)}|${Number(mesh.castShadow)}|${Number(mesh.receiveShadow)}|${mesh.renderOrder}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          material: mesh.material as Material,
          castShadow: mesh.castShadow,
          receiveShadow: mesh.receiveShadow,
          renderOrder: mesh.renderOrder,
          sources: [],
          vertices: 0,
          indices: 0,
          uv: false,
        };
        buckets.set(key, bucket);
      }
      const size = bakeSize(mesh.geometry);
      const matrix = new Matrix4().multiplyMatrices(levelInverse, mesh.matrixWorld);
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      const sphere = mesh.geometry.boundingSphere!;
      chunkCentre.copy(sphere.center).applyMatrix4(matrix);
      const radius = sphere.radius * matrix.getMaxScaleOnAxis();
      bucket.sources.push({
        geometry: mesh.geometry,
        matrix,
        x: chunkCentre.x,
        z: chunkCentre.z,
        radius,
        vertices: size.vertices,
        indices: size.indices,
      });
      minX = Math.min(minX, chunkCentre.x);
      maxX = Math.max(maxX, chunkCentre.x);
      minZ = Math.min(minZ, chunkCentre.z);
      maxZ = Math.max(maxZ, chunkCentre.z);
      bucket.vertices += size.vertices;
      bucket.indices += size.indices;
      bucket.uv ||= Boolean(mesh.geometry.attributes.uv) && usesUv(bucket.material);
      sourceMeshes += 1;
    };
    const addSubtree = (node: Object3D): void => {
      for (const child of node.children) {
        if (!child.visible) continue;
        if ((child as Mesh).isMesh) add(child as Mesh);
        addSubtree(child);
      }
    };

    const furniture = this.house.furn[index]!;
    this.walk(index, (object) => {
      if (!object.visible) return false;
      const mesh = object as Mesh;
      if (!mesh.isMesh) return isPlainContainer(object) && object.renderOrder === 0;
      // A furniture piece that is a single mesh (a rug, a mat) stays as it is:
      // the editor owns the `visible` flag of a piece, it is the saved "hidden" state.
      if (object.parent === furniture) return true;
      // A mesh that cannot be baked stays; its children are judged on their own.
      if (!canBake(mesh as MeshFlags) || !subtreeBakes(mesh)) return true;
      // Large occluders keep their own draw call, depth order and culling.
      if (isLargeOccluder(mesh, this.occluderRadius)) return true;
      add(mesh);
      addSubtree(mesh);
      hidden.push(mesh);
      return false;
    });

    const grid = chunkGrid(minX, maxX, minZ, maxZ);
    const chunks: Chunk[] = [];
    let bytes = 0;
    let vertices = 0;
    let triangles = 0;
    for (const bucket of buckets.values()) {
      for (const chunk of chunksOf(bucket, grid)) {
        chunks.push(chunk);
        bytes += bakedBytes(chunk.vertices, chunk.indices, bucket.uv, true);
      }
      vertices += bucket.vertices;
      triangles += bucket.indices / 3;
    }
    state.signature = this.signatureOf(index);
    const held = (): number => this.levels.reduce((sum, other) => sum + (other === state ? 0 : other.bytes), 0);
    if (held() + bytes > this.budget) {
      // A level that is peeled away draws nothing; its snapshot gives way to
      // one that is on screen and is baked again when its level comes back.
      for (const [otherIndex, other] of this.levels.entries()) {
        if (other === state || other.target !== 'idle' || !other.built) continue;
        this.showOriginals(otherIndex);
        this.discard(other);
        other.suspect = true;
        if (held() + bytes <= this.budget) break;
      }
    }
    if (held() + bytes > this.budget) {
      state.overBudget = true;
      return false;
    }

    for (const { bucket, sources } of chunks) {
      const geometry = bakeGeometries(sources, { compactNormals: true, uv: bucket.uv });
      // Bounds are needed after the arrays are gone (culling, Box3.setFromObject).
      geometry.computeBoundingBox();
      if (this.releaseArrays) releaseAfterUpload(geometry);
      const mesh = new Mesh(geometry, bucket.material);
      mesh.name = `snapshot:${bucket.material.name || bucket.material.type}`;
      mesh.castShadow = bucket.castShadow;
      mesh.receiveShadow = bucket.receiveShadow;
      mesh.renderOrder = bucket.renderOrder;
      mesh.matrixAutoUpdate = false;
      mesh.userData.staticSnapshot = true;
      // Picks must keep landing on the originals (ids, wall segments, rooms).
      mesh.raycast = () => undefined;
      state.group.add(mesh);
    }
    state.group.updateMatrixWorld(true);
    state.built = true;
    state.dirty = false;
    state.hidden = hidden;
    state.sourceMeshes = sourceMeshes;
    state.vertices = vertices;
    state.triangles = triangles;
    state.bytes = state.group.children.reduce((sum, child) => sum + geometryBytes((child as Mesh).geometry), 0);
    this.builds += 1;
    this.lastBuildMs = now() - started;
    return true;
  }
}
