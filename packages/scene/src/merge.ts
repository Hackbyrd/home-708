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

function bucketKey(mesh: Mesh): string {
  const geometry = mesh.geometry;
  const attributes = Object.entries(geometry.attributes)
    .map(([name, attribute]) => `${name}:${attribute.itemSize}`)
    .sort()
    .join(',');
  return [
    (mesh.material as Material).uuid,
    Number(mesh.castShadow),
    Number(mesh.receiveShadow),
    mesh.renderOrder,
    mesh.layers.mask,
    geometry.index ? 'indexed' : 'plain',
    attributes,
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

    const parts: BufferGeometry[] = [];
    const segments: MergedSegment[] = [];
    for (const mesh of bucket.meshes) {
      const local = new Matrix4().multiplyMatrices(mergedInverse, relative.get(mesh)!);
      const geometry = mesh.geometry.clone();
      geometry.applyMatrix4(local);
      parts.push(geometry);
      if (options.recordSegments) {
        const parameters = (mesh.geometry as BufferGeometry & { parameters?: Record<string, number> }).parameters ?? {};
        const position = new Vector3();
        const quaternion = new Quaternion();
        local.decompose(position, quaternion, new Vector3());
        segments.push({
          offset: [position.x, position.y, position.z],
          quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
          parameters: { ...parameters },
        });
      }
    }
    const geometry = mergeGeometries(parts, false);
    for (const part of parts) part.dispose();
    if (!geometry) continue;
    geometry.computeBoundingSphere();
    merged.geometry = geometry;
    merged.userData.mergedCount = bucket.meshes.length;
    if (options.recordSegments) merged.userData.segments = segments;
    for (const mesh of bucket.meshes) mesh.removeFromParent();
    removed += bucket.meshes.length - 1;
    container.add(merged);
  }

  return { before: counter.before, after: counter.before - removed };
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
  for (const wall of wallGroups) add(mergeStaticMeshes(wall, { recordSegments: true }));
  for (const ceiling of house.ceilings) add(mergeStaticMeshes(ceiling));
  for (const flight of house.optional.children) add(mergeStaticMeshes(flight));
  if (house.tray) add(mergeStaticMeshes(house.tray));
  add(mergeStaticMeshes(house.roof, { preserve: (object) => fixed.has(object) }));
  add(mergeStaticMeshes(house.site, { preserve: (object) => fixed.has(object) }));
  return totals;
}
