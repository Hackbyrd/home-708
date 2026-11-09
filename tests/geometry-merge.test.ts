import { describe, expect, it } from 'vitest'
import { Box3, BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { mergeStaticMeshes } from '../packages/scene/src/merge'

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
})
