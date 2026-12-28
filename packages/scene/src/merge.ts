import {
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeGeometries, isBakeable, type BakeSource } from './bake.js';
import type { HouseModel } from './types.js';

/**
 * The house is authored as thousands of small boxes, cylinders and spheres,
 * each its own mesh and draw call. Desktop GPUs absorb that; phones do not.
 * This pass folds static meshes that share a material into one mesh per
 * container, so the picture is identical but the draw-call count collapses.
 *
 * Anything the app moves, picks or restyles individually is left alone: the
 * caller names those subtrees through `preserve`, transparent pieces keep
 * their own depth sorting, and instanced meshes are already efficient.
 */
export interface MergeOptions {
  /** Return true to keep a child subtree exactly as built. */
  preserve?: (object: Object3D) => boolean;
  /**
   * Keep each source box's offset and dimensions on the merged mesh so wall
   * paint can still place a coat on every original segment.
   */
  recordSegments?: boolean;
}

export interface MergeReport {
  /** Meshes inspected, including ones left as they were. */
  before: number;
  /** Meshes remaining after the pass. */
  after: number;
}

export interface MergedSegment {
  /** Segment centre in the merged mesh's local frame. */
  offset: [number, number, number];
  /** Segment rotation in the merged mesh's local frame. */
  quaternion: [number, number, number, number];
  parameters: Record<string, number>;
}

const UNIT_SCALE = new Vector3(1, 1, 1);

interface Bucket {
  material: Material;
  template: Mesh;
  meshes: Mesh[];
}

function isMergeable(mesh: Mesh): boolean {
  const flags = mesh as Mesh & { isInstancedMesh?: boolean; isSkinnedMesh?: boolean };
  if (flags.isInstancedMesh || flags.isSkinnedMesh) return false;
  if (!mesh.material || Array.isArray(mesh.material) || mesh.material.transparent) return false;
  if (mesh.children.length > 0) return false;
  const geometry = mesh.geometry;
  if (!geometry?.attributes?.position) return false;
  if (Object.keys(geometry.morphAttributes ?? {}).length > 0) return false;
  return true;
}

/**
 * Geometries with the usual position/normal(/uv) attributes share one layout
 * however they were authored (indexed boxes, non-indexed extrusions, parts
 * without texture coordinates), so they can share a bucket. Anything more
 * exotic only merges with geometry of exactly its own shape.
 */
function layoutKey(geometry: BufferGeometry): string {
  if (isBakeable(geometry)) return 'standard';
  const attributes = Object.entries(geometry.attributes)
    .map(([name, attribute]) => `${name}:${attribute.itemSize}`)
    .sort()
    .join(',');
  return `${geometry.index ? 'indexed' : 'plain'}|${attributes}`;
}

function bucketKey(mesh: Mesh): string {
  return [
    (mesh.material as Material).uuid,
    Number(mesh.castShadow),
    Number(mesh.receiveShadow),
    mesh.renderOrder,
    mesh.layers.mask,
    layoutKey(mesh.geometry),
  ].join('|');
}

function collect(node: Object3D, preserve: MergeOptions['preserve'], out: Mesh[], counter: { before: number }): void {
  for (const child of node.children) {
    if (preserve?.(child)) continue;
    if ((child as Mesh).isMesh) {
      counter.before += 1;
      if (isMergeable(child as Mesh)) out.push(child as Mesh);
      continue;
    }
    collect(child, preserve, out, counter);
  }
}

function segmentOf(mesh: Mesh, local: Matrix4): MergedSegment {
  const parameters = (mesh.geometry as BufferGeometry & { parameters?: Record<string, number> }).parameters ?? {};
  const position = new Vector3();
  const quaternion = new Quaternion();
  local.decompose(position, quaternion, new Vector3());
  return {
    offset: [position.x, position.y, position.z],
    quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
    parameters: { ...parameters },
  };
}

function mergeSources(sources: BakeSource[]): BufferGeometry | null {
  if (sources.every((source) => isBakeable(source.geometry))) return bakeGeometries(sources);
  const parts = sources.map(({ geometry, matrix }) => geometry.clone().applyMatrix4(matrix));
  const geometry = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  geometry?.computeBoundingSphere();
  return geometry;
}

/** Fold the mergeable static meshes under `container` into one mesh per material. */
export function mergeStaticMeshes(container: Object3D, options: MergeOptions = {}): MergeReport {
  const counter = { before: 0 };
  const candidates: Mesh[] = [];
  collect(container, options.preserve, candidates, counter);

  container.updateWorldMatrix(true, true);
  const containerInverse = new Matrix4().copy(container.matrixWorld).invert();
  const buckets = new Map<string, Bucket>();
  const relative = new Map<Mesh, Matrix4>();

  for (const mesh of candidates) {
    const matrix = new Matrix4().multiplyMatrices(containerInverse, mesh.matrixWorld);
    // A mirrored piece would flip its winding inside a merged buffer; keep it separate.
    if (matrix.determinant() < 0) continue;
    relative.set(mesh, matrix);
    const key = bucketKey(mesh);
    const bucket = buckets.get(key) ?? { material: mesh.material as Material, template: mesh, meshes: [] };
    bucket.meshes.push(mesh);
    buckets.set(key, bucket);
  }

  let removed = 0;
  for (const bucket of buckets.values()) {
    if (bucket.meshes.length < 2) continue;
    const merged = new Mesh(undefined, bucket.material);
    merged.castShadow = bucket.template.castShadow;
    merged.receiveShadow = bucket.template.receiveShadow;
    merged.renderOrder = bucket.template.renderOrder;
    merged.layers.mask = bucket.template.layers.mask;
    merged.name = `merged:${bucket.material.name || bucket.material.uuid.slice(0, 8)}`;
    if (options.recordSegments) {
      // Segments share one rotation; carry it on the merged mesh so local
      // offsets, normals and paint coats keep the segment frame.
      merged.quaternion.copy(bucket.template.quaternion);
      merged.updateMatrix();
    }
    const mergedInverse = new Matrix4().copy(merged.matrix).invert();

    const sources: BakeSource[] = [];
    const segments: MergedSegment[] = [];
    for (const mesh of bucket.meshes) {
      const local = new Matrix4().multiplyMatrices(mergedInverse, relative.get(mesh)!);
      sources.push({ geometry: mesh.geometry, matrix: local });
      if (options.recordSegments) segments.push(segmentOf(mesh, local));
    }
    const geometry = mergeSources(sources);
    if (!geometry) continue;
    merged.geometry = geometry;
    merged.userData.mergedCount = bucket.meshes.length;
    if (options.recordSegments) merged.userData.segments = segments;
    for (const mesh of bucket.meshes) mesh.removeFromParent();
    removed += bucket.meshes.length - 1;
    container.add(merged);
  }

  return { before: counter.before, after: counter.before - removed };
}

/** Panes further apart than this (feet, centre to centre) keep separate depth sorting. */
const PANE_CLUSTER_SPAN = 9;

/**
 * Fold neighbouring coplanar glass panes of one wall into a single mesh.
 *
 * Transparent meshes are drawn back to front by their origin, so panes are
 * only joined when they share a plane (they can never overlap on screen) and
 * sit close together; the merged mesh's origin is the cluster centre, which
 * keeps its place in the sort order within a few feet of where each pane was.
 * Paired and tripled windows collapse to one draw call; a whole facade does
 * not, because one sort point for a long wall would mis-order glass furniture
 * and rails standing in front of it.
 */
export function mergeCoplanarPanes(container: Object3D, maxSpan = PANE_CLUSTER_SPAN): MergeReport {
  container.updateWorldMatrix(true, true);
  const containerInverse = new Matrix4().copy(container.matrixWorld).invert();
  const planes = new Map<string, Array<{ mesh: Mesh; matrix: Matrix4; position: Vector3; quaternion: Quaternion }>>();
  let before = 0;

  for (const child of container.children) {
    const mesh = child as Mesh & { isInstancedMesh?: boolean };
    if (!mesh.isMesh) continue;
    before += 1;
    const material = mesh.material as Material;
    if (mesh.isInstancedMesh || Array.isArray(material) || !material?.transparent) continue;
    if (mesh.children.length > 0 || !isBakeable(mesh.geometry)) continue;
    const matrix = new Matrix4().multiplyMatrices(containerInverse, mesh.matrixWorld);
    if (matrix.determinant() < 0) continue;
    const position = new Vector3();
    const quaternion = new Quaternion();
    const scale = new Vector3();
    matrix.decompose(position, quaternion, scale);
    if (scale.distanceToSquared(UNIT_SCALE) > 1e-8) continue;
    // Same facing and same distance along it means the same plane.
    const facing = new Vector3(0, 0, 1).applyQuaternion(quaternion);
    const key = [
      material.uuid,
      Number(mesh.castShadow),
      Number(mesh.receiveShadow),
      mesh.renderOrder,
      mesh.layers.mask,
      ...quaternion.toArray().map((value) => value.toFixed(4)),
      facing.dot(position).toFixed(3),
    ].join('|');
    const plane = planes.get(key) ?? [];
    plane.push({ mesh, matrix, position, quaternion });
    planes.set(key, plane);
  }

  let removed = 0;
  for (const plane of planes.values()) {
    // Walk the panes in order along the wall and start a new cluster whenever
    // the next one would stretch the cluster beyond the allowed span.
    const along = new Vector3(1, 0, 0).applyQuaternion(plane[0]!.quaternion);
    plane.sort((a, b) => along.dot(a.position) - along.dot(b.position));
    let cluster: typeof plane = [];
    const flush = (): void => {
      if (cluster.length > 1) {
        const template = cluster[0]!.mesh;
        const merged = new Mesh(undefined, template.material);
        merged.castShadow = template.castShadow;
        merged.receiveShadow = template.receiveShadow;
        merged.renderOrder = template.renderOrder;
        merged.layers.mask = template.layers.mask;
        merged.name = `merged:${(template.material as Material).name || 'panes'}`;
        merged.quaternion.copy(cluster[0]!.quaternion);
        for (const pane of cluster) merged.position.addScaledVector(pane.position, 1 / cluster.length);
        merged.updateMatrix();
        const mergedInverse = new Matrix4().copy(merged.matrix).invert();
        const sources: BakeSource[] = [];
        const segments: MergedSegment[] = [];
        for (const pane of cluster) {
          const local = new Matrix4().multiplyMatrices(mergedInverse, pane.matrix);
          sources.push({ geometry: pane.mesh.geometry, matrix: local });
          segments.push(segmentOf(pane.mesh, local));
        }
        merged.geometry = bakeGeometries(sources);
        merged.userData.mergedCount = cluster.length;
        // Wall paint reads these exactly as it does for merged wall segments.
        merged.userData.segments = segments;
        for (const pane of cluster) pane.mesh.removeFromParent();
        container.add(merged);
        removed += cluster.length - 1;
      }
      cluster = [];
    };
    for (const pane of plane) {
      if (cluster.length > 0 && along.dot(pane.position) - along.dot(cluster[0]!.position) > maxSpan) flush();
      cluster.push(pane);
    }
    flush();
  }
  return { before, after: before - removed };
}

/**
 * Merge the static parts of the built house: level fabric, ceilings, roof,
 * site, the optional stair flights, the tray ceiling and each wall group.
 * Furniture is merged per item as it is created, and the editor's picks,
 * garage doors and chimney smoke are preserved.
 */
export function mergeHouseGeometry(house: HouseModel): MergeReport {
  const totals = { before: 0, after: 0 };
  const add = (report: MergeReport): void => {
    totals.before += report.before;
    totals.after += report.after;
  };
  const fixed = new Set<Object3D>([
    ...house.furn,
    ...house.ceilings,
    ...house.garageDoors,
    ...(house.tray ? [house.tray] : []),
    ...(house.smoke ? [house.smoke] : []),
  ]);
  const wallGroups: Object3D[] = [];
  for (const level of house.levels) {
    level.traverse((object) => { if (object.userData.wallId) wallGroups.push(object); });
  }
  const wallSet = new Set(wallGroups);
  const preserve = (object: Object3D): boolean =>
    fixed.has(object) || wallSet.has(object) || Boolean(object.userData.room) || Boolean(object.userData.id);

  for (const level of house.levels) add(mergeStaticMeshes(level, { preserve }));
  for (const wall of wallGroups) {
    add(mergeStaticMeshes(wall, { recordSegments: true }));
    // The panes were counted by the pass above; only the saving is new.
    const panes = mergeCoplanarPanes(wall);
    totals.after -= panes.before - panes.after;
  }
  for (const ceiling of house.ceilings) add(mergeStaticMeshes(ceiling));
  for (const flight of house.optional.children) add(mergeStaticMeshes(flight));
  if (house.tray) add(mergeStaticMeshes(house.tray));
  add(mergeStaticMeshes(house.roof, { preserve: (object) => fixed.has(object) }));
  add(mergeStaticMeshes(house.site, { preserve: (object) => fixed.has(object) }));
  return totals;
}
