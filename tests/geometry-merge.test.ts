import { describe, expect, it } from 'vitest'
import {
  Box3,
  BoxGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  SpotLight,
  Vector3,
} from 'three'
import { bakeGeometries, isBakeable } from '../packages/scene/src/bake'
import { mergeCoplanarPanes, mergeStaticMeshes } from '../packages/scene/src/merge'

function box(material: MeshStandardMaterial, x: number, y: number, z: number, size = 1) {
  const mesh = new Mesh(new BoxGeometry(size, size, size), material)
  mesh.position.set(x, y, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

function countMeshes(root: Group) {
  let count = 0
  root.traverse((object) => { if ((object as Mesh).isMesh) count++ })
  return count
}

describe('static geometry merge', () => {
  it('folds meshes that share a material into one mesh without moving anything', () => {
    const brick = new MeshStandardMaterial({ name: 'brick' })
    const trim = new MeshStandardMaterial({ name: 'trim' })
    const level = new Group()
    const nested = new Group()
    nested.position.set(10, 0, 0)
    nested.rotation.y = Math.PI / 2
    level.add(box(brick, 0, 0, 0), box(brick, 2, 0, 0), box(trim, 0, 3, 0), nested)
    nested.add(box(brick, 1, 0, 0, 2))
    const before = new Box3().setFromObject(level)
    const vertices = 4 * 24

    const report = mergeStaticMeshes(level)

    expect(report).toEqual({ before: 4, after: 2 })
    expect(countMeshes(level)).toBe(2)
    const merged = level.children.find((child) => child.name === 'merged:brick') as Mesh
    expect(merged.geometry.attributes.position!.count).toBe(3 * 24)
    expect(merged.userData.mergedCount).toBe(3)
    expect(merged.castShadow).toBe(true)
    expect(new Box3().setFromObject(level).min.distanceTo(before.min)).toBeLessThan(1e-6)
    expect(new Box3().setFromObject(level).max.distanceTo(before.max)).toBeLessThan(1e-6)
    expect(merged.geometry.attributes.position!.count + 24).toBe(vertices)
  })

  it('leaves preserved subtrees, transparent, mirrored and instanced pieces alone', () => {
    const material = new MeshStandardMaterial()
    const glass = new MeshStandardMaterial({ transparent: true })
    const level = new Group()
    const furniture = new Group()
    furniture.userData.id = 'sofa'
    furniture.add(box(material, 0, 0, 0), box(material, 1, 0, 0))
    const mirrored = box(material, 5, 0, 0)
    mirrored.scale.x = -1
    level.add(furniture, box(glass, 0, 0, 0), box(glass, 1, 0, 0), mirrored, box(material, 7, 0, 0), box(material, 8, 0, 0))

    const report = mergeStaticMeshes(level, { preserve: (object) => Boolean(object.userData.id) })

    expect(report).toEqual({ before: 5, after: 4 })
    expect(furniture.children).toHaveLength(2)
    expect(level.children.filter((child) => (child as Mesh).isMesh && (child as Mesh).material === glass)).toHaveLength(2)
    expect(level.children).toContain(mirrored)
  })

  it('records wall segments in the shared segment frame so paint can find them', () => {
    const wall = new MeshStandardMaterial({ name: 'wall' })
    const group = new Group()
    const rotation = -Math.PI / 2
    const segments = [
      Object.assign(new Mesh(new BoxGeometry(4, 9, 0.4), wall), { castShadow: true }),
      Object.assign(new Mesh(new BoxGeometry(2, 3, 0.4), wall), { castShadow: true }),
    ]
    segments[0]!.position.set(0, 4.5, 0)
    segments[1]!.position.set(0, 7.5, 5)
    for (const segment of segments) { segment.rotation.y = rotation; group.add(segment) }

    mergeStaticMeshes(group, { recordSegments: true })

    const merged = group.children[0] as Mesh
    expect(group.children).toHaveLength(1)
    expect(merged.quaternion.equals(segments[0]!.quaternion)).toBe(true)
    const recorded = merged.userData.segments as Array<{ offset: number[]; quaternion: number[]; parameters: Record<string, number> }>
    expect(recorded.map((segment) => segment.parameters.width)).toEqual([4, 2])
    // The second segment sits 5 units along world z, which is +5 along the rotated segment's local x.
    const local = new Vector3().fromArray(recorded[1]!.offset)
    expect(local.distanceTo(new Vector3(5, 7.5, 0))).toBeLessThan(1e-6)
    expect(recorded[1]!.quaternion[3]).toBeCloseTo(1)
    const coatNormal = new Vector3(0, 0, 1).applyQuaternion(merged.quaternion)
    expect(coatNormal.distanceTo(new Vector3(0, 0, 1).applyQuaternion(segments[1]!.quaternion))).toBeLessThan(1e-6)
  })

  it('merges indexed, non-indexed and untextured parts of one material into one buffer', () => {
    const material = new MeshStandardMaterial({ name: 'walnut' })
    const group = new Group()
    const indexed = box(material, 0, 0, 0)
    const plain = new Mesh(new BoxGeometry(1, 1, 1).toNonIndexed(), material)
    plain.position.set(3, 0, 0)
    const bare = new Mesh(new BoxGeometry(1, 1, 1), material)
    bare.geometry.deleteAttribute('uv')
    bare.position.set(6, 0, 0)
    for (const mesh of [plain, bare]) { mesh.castShadow = true; mesh.receiveShadow = true }
    group.add(indexed, plain, bare)
    const before = new Box3().setFromObject(group)

    expect(mergeStaticMeshes(group)).toEqual({ before: 3, after: 1 })

    const merged = group.children[0] as Mesh
    expect(merged.userData.mergedCount).toBe(3)
    expect(merged.geometry.attributes.position!.count).toBe(24 + 36 + 24)
    expect(merged.geometry.index!.count).toBe(3 * 36)
    // The part without texture coordinates reads (0, 0), exactly what a missing attribute gives the shader.
    const uv = merged.geometry.attributes.uv!
    expect(Array.from(uv.array.slice((24 + 36) * 2))).toEqual(new Array(48).fill(0))
    expect(new Box3().setFromObject(group).equals(before)).toBe(true)
  })

  it('keeps geometry with extra attributes apart from standard geometry', () => {
    const material = new MeshStandardMaterial()
    const group = new Group()
    const coloured = () => {
      const mesh = box(material, 0, 0, 0)
      mesh.geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(24 * 3), 3))
      return mesh
    }
    group.add(box(material, 0, 0, 0), box(material, 2, 0, 0), coloured(), coloured())
    expect(isBakeable(coloured().geometry)).toBe(false)

    expect(mergeStaticMeshes(group)).toEqual({ before: 4, after: 2 })
    expect(group.children.filter((child) => (child as Mesh).geometry.attributes.color)).toHaveLength(1)
  })

  it('bakes a mirrored transform with reversed winding and unit normals', () => {
    const source = new BoxGeometry(2, 1, 1)
    const baked = bakeGeometries([
      { geometry: source, matrix: new Matrix4().makeScale(-1, 1, 1).setPosition(5, 0, 0) },
      { geometry: source, matrix: new Matrix4().makeTranslation(0, 0, 4) },
    ], { compactNormals: true, uv: false })

    expect(baked.attributes.uv).toBeUndefined()
    expect(baked.attributes.normal!.array).toBeInstanceOf(Int16Array)
    expect(baked.attributes.normal!.normalized).toBe(true)
    expect(baked.index!.array).toBeInstanceOf(Uint16Array)
    const position = baked.attributes.position!
    const normal = baked.attributes.normal!
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3()
    for (let i = 0; i < baked.index!.count; i += 3) {
      a.fromBufferAttribute(position, baked.index!.getX(i))
      b.fromBufferAttribute(position, baked.index!.getX(i + 1))
      c.fromBufferAttribute(position, baked.index!.getX(i + 2))
      n.fromBufferAttribute(normal, baked.index!.getX(i))
      expect(n.length()).toBeCloseTo(1, 4)
      expect(b.sub(a).cross(c.sub(a)).normalize().dot(n)).toBeCloseTo(1, 4)
    }
    expect(baked.boundingSphere!.center.distanceTo(new Vector3(2.5, 0, 2))).toBeLessThan(1e-5)
    expect(source.attributes.position!.count).toBe(24)
  })

  it('folds a landscape-style group without touching instances, lights or their targets', () => {
    const steel = new MeshStandardMaterial({ name: 'blackSteel' })
    const bark = new MeshStandardMaterial({ name: 'walnut' })
    const ground = new Group()
    const pickets = new InstancedMesh(new BoxGeometry(0.1, 4, 0.1), steel, 8)
    const tree = new Group()
    const crown = new InstancedMesh(new BoxGeometry(), new MeshStandardMaterial(), 4)
    tree.add(box(bark, 0, 5, 0), box(bark, 1, 8, 0), box(bark, -1, 8, 0), crown)
    const uplight = new SpotLight(0xffffff, 0)
    const bollard = new PointLight(0xffffff, 0)
    ground.add(box(steel, 0, 0, 0), box(steel, 4, 0, 0), pickets, tree, uplight, uplight.target, bollard)

    expect(mergeStaticMeshes(ground)).toEqual({ before: 7, after: 4 })

    expect(pickets.parent).toBe(ground)
    expect(crown.parent).toBe(tree)
    expect(uplight.parent).toBe(ground)
    expect(uplight.target.parent).toBe(ground)
    expect(bollard.parent).toBe(ground)
    expect(countMeshes(ground)).toBe(4)
    expect((ground.children.find((child) => child.name === 'merged:walnut') as Mesh).userData.mergedCount).toBe(3)
  })

  it('joins neighbouring coplanar panes of a wall and records each one for paint', () => {
    const glass = new MeshStandardMaterial({ name: 'glass', transparent: true, opacity: 0.2 })
    const wall = new Group()
    wall.userData.wallId = '1|0,0-0,40'
    const pane = (along: number, lateral = 0, width = 3) => {
      const mesh = new Mesh(new BoxGeometry(width, 5, 0.08), glass)
      mesh.rotation.y = -Math.PI / 2
      mesh.position.set(lateral, 5, along)
      wall.add(mesh)
      return mesh
    }
    // A pair, a distant single on the same plane, and one pane set back from it.
    pane(4); pane(8, 0, 2)
    const far = pane(30)
    const recessed = pane(6, 1)
    const before = new Box3().setFromObject(wall)

    expect(mergeCoplanarPanes(wall)).toEqual({ before: 4, after: 3 })

    expect(wall.children).toContain(far)
    expect(wall.children).toContain(recessed)
    const merged = wall.children.find((child) => child.userData.mergedCount === 2) as Mesh
    expect(merged.material).toBe(glass)
    // Sorted about the middle of the pair, facing the way the panes faced.
    expect(merged.position.distanceTo(new Vector3(0, 5, 6))).toBeLessThan(1e-6)
    expect(merged.quaternion.angleTo(far.quaternion)).toBeLessThan(1e-6)
    const segments = merged.userData.segments as Array<{ offset: number[]; quaternion: number[]; parameters: Record<string, number> }>
    expect(segments.map((segment) => segment.parameters.width)).toEqual([3, 2])
    expect(segments.map((segment) => segment.parameters.depth)).toEqual([0.08, 0.08])
    expect(segments.map((segment) => Math.abs(segment.offset[0]!)).sort()).toEqual([2, 2])
    expect(segments.every((segment) => Math.abs(segment.offset[2]!) < 1e-6 && Math.abs(segment.quaternion[3]! - 1) < 1e-6)).toBe(true)
    const after = new Box3().setFromObject(wall)
    expect(after.min.distanceTo(before.min)).toBeLessThan(1e-6)
    expect(after.max.distanceTo(before.max)).toBeLessThan(1e-6)
  })
})
