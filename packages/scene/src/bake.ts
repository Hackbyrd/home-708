import {
  BufferAttribute,
  BufferGeometry,
  Matrix3,
  type InterleavedBufferAttribute,
  type Matrix4,
} from 'three';

/**
 * Bakes many small geometries, each with its own transform, into one indexed
 * buffer. Shared by the static merge and the per-level snapshots so both write
 * the same vertex layout: float32 position, normal (+ uv), 16-bit indices
 * while they fit and 32-bit beyond.
 */
export interface BakeSource {
  geometry: BufferGeometry;
  /** Transform from the source geometry's frame into the baked mesh's frame. */
  matrix: Matrix4;
}

export interface BakeOptions {
  /**
   * Store normals as normalised 16-bit integers (6 bytes a vertex instead of
   * 12). The rounding is far below what shading can show; used for buffers
   * that duplicate geometry already held elsewhere.
   */
  compactNormals?: boolean;
  /** Set false to leave texture coordinates out (the material samples no texture). */
  uv?: boolean;
}

type Attribute = BufferAttribute | InterleavedBufferAttribute;

const STANDARD_SIZES: Record<string, number> = { position: 3, normal: 3, uv: 2 };

/** True when the geometry carries only position/normal(/uv) and draws all of it. */
export function isBakeable(geometry: BufferGeometry | null | undefined): boolean {
  if (!geometry?.attributes?.position || !geometry.attributes.normal) return false;
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if (STANDARD_SIZES[name] !== attribute.itemSize) return false;
  }
  if (Object.keys(geometry.morphAttributes ?? {}).length > 0) return false;
  const count = geometry.index ? geometry.index.count : geometry.attributes.position.count;
  const range = geometry.drawRange;
  return range.start === 0 && range.count >= count;
}

/** Vertices and indices a bake of this geometry will write. */
export function bakeSize(geometry: BufferGeometry): { vertices: number; indices: number } {
  const vertices = geometry.attributes.position!.count;
  const indices = geometry.index ? geometry.index.count : vertices;
  return { vertices, indices: indices - (indices % 3) };
}

/** Bytes the baked buffers take for the given totals (the same on the CPU and the GPU). */
export function bakedBytes(vertices: number, indices: number, uv: boolean, compactNormals = false): number {
  return vertices * (12 + (compactNormals ? 6 : 12) + (uv ? 8 : 0)) + indices * (vertices > 65535 ? 4 : 2);
}

/** Bytes held by a geometry's attribute and index arrays. */
export function geometryBytes(geometry: BufferGeometry): number {
  let bytes = geometry.index ? geometry.index.array.byteLength : 0;
  const seen = new Set<ArrayBufferLike>();
  for (const attribute of Object.values(geometry.attributes)) {
    const array = (attribute as InterleavedBufferAttribute).isInterleavedBufferAttribute
      ? (attribute as InterleavedBufferAttribute).data.array
      : (attribute as BufferAttribute).array;
    if (seen.has(array.buffer)) continue;
    seen.add(array.buffer);
    bytes += array.byteLength;
  }
  return bytes;
}

/** A plain float array can be read directly; anything else goes through the accessors. */
function floatArray(attribute: Attribute): Float32Array | null {
  const plain = attribute as BufferAttribute;
  if ((attribute as InterleavedBufferAttribute).isInterleavedBufferAttribute) return null;
  return plain.array instanceof Float32Array && !plain.normalized ? plain.array : null;
}

const normalMatrix = new Matrix3();

/**
 * Write every source into one geometry. A mirrored transform (negative
 * determinant) has its triangle winding reversed, so the baked faces keep the
 * facing the renderer would have given the separately-drawn mesh.
 */
export function bakeGeometries(sources: readonly BakeSource[], options: BakeOptions = {}): BufferGeometry {
  let vertices = 0;
  let indices = 0;
  let uv = false;
  for (const { geometry } of sources) {
    const size = bakeSize(geometry);
    vertices += size.vertices;
    indices += size.indices;
    uv ||= Boolean(geometry.attributes.uv);
  }
  if (options.uv === false) uv = false;

  const positions = new Float32Array(vertices * 3);
  const compact = options.compactNormals === true;
  const normals = compact ? new Int16Array(vertices * 3) : new Float32Array(vertices * 3);
  const normalScale = compact ? 32767 : 1;
  const uvs = uv ? new Float32Array(vertices * 2) : null;
  const index = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);

  let vertexBase = 0;
  let indexBase = 0;
  for (const { geometry, matrix } of sources) {
    const position = geometry.attributes.position!;
    const normal = geometry.attributes.normal!;
    const count = position.count;
    const e = matrix.elements;
    const n = normalMatrix.getNormalMatrix(matrix).elements;
    const positionArray = floatArray(position);
    const normalArray = floatArray(normal);

    for (let i = 0; i < count; i++) {
      const x = positionArray ? positionArray[i * 3]! : position.getX(i);
      const y = positionArray ? positionArray[i * 3 + 1]! : position.getY(i);
      const z = positionArray ? positionArray[i * 3 + 2]! : position.getZ(i);
      const o = (vertexBase + i) * 3;
      positions[o] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!;
      positions[o + 1] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
      positions[o + 2] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!;

      const nx = normalArray ? normalArray[i * 3]! : normal.getX(i);
      const ny = normalArray ? normalArray[i * 3 + 1]! : normal.getY(i);
      const nz = normalArray ? normalArray[i * 3 + 2]! : normal.getZ(i);
      const tx = n[0]! * nx + n[3]! * ny + n[6]! * nz;
      const ty = n[1]! * nx + n[4]! * ny + n[7]! * nz;
      const tz = n[2]! * nx + n[5]! * ny + n[8]! * nz;
      const length = (Math.hypot(tx, ty, tz) || 1) / normalScale;
      // Integer arrays truncate, so round explicitly when packing.
      normals[o] = compact ? Math.round(tx / length) : tx / length;
      normals[o + 1] = compact ? Math.round(ty / length) : ty / length;
      normals[o + 2] = compact ? Math.round(tz / length) : tz / length;
    }

    const sourceUv = geometry.attributes.uv;
    if (uvs && sourceUv) {
      const uvArray = floatArray(sourceUv);
      if (uvArray) uvs.set(uvArray.subarray(0, count * 2), vertexBase * 2);
      else {
        for (let i = 0; i < count; i++) {
          uvs[(vertexBase + i) * 2] = sourceUv.getX(i);
          uvs[(vertexBase + i) * 2 + 1] = sourceUv.getY(i);
        }
      }
    }

    const sourceIndex = geometry.index;
    const flip = matrix.determinant() < 0;
    const triangles = bakeSize(geometry).indices / 3;
    for (let t = 0; t < triangles; t++) {
      const a = sourceIndex ? sourceIndex.getX(t * 3) : t * 3;
      const b = sourceIndex ? sourceIndex.getX(t * 3 + 1) : t * 3 + 1;
      const c = sourceIndex ? sourceIndex.getX(t * 3 + 2) : t * 3 + 2;
      index[indexBase] = vertexBase + a;
      index[indexBase + 1] = vertexBase + (flip ? c : b);
      index[indexBase + 2] = vertexBase + (flip ? b : c);
      indexBase += 3;
    }
    vertexBase += count;
  }

  const baked = new BufferGeometry();
  baked.setAttribute('position', new BufferAttribute(positions, 3));
  baked.setAttribute('normal', new BufferAttribute(normals, 3, compact));
  if (uvs) baked.setAttribute('uv', new BufferAttribute(uvs, 2));
  baked.setIndex(new BufferAttribute(index, 1));
  baked.computeBoundingSphere();
  return baked;
}
