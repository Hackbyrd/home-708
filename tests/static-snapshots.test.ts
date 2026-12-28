import { describe, expect, it } from 'vitest'
import {
  Box3,
  BoxGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  Raycaster,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type Object3D,
} from 'three'
import { StaticSnapshots, type SnapshotOptions } from '../packages/scene/src/snapshot'

const BROWSE = { floor: 'all', mode: 'orbit', editing: false } as const

function part(material: MeshStandardMaterial, x = 0, y = 0.5, z = 0, size: [number, number, number] = [1, 1, 1]) {
  const mesh = new Mesh(new BoxGeometry(...size), material)
  mesh.position.set(x, y, z)
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

function piece(id: string, level: number, ...parts: Object3D[]) {
  const item = new Group()
  item.userData.id = id
  item.userData.level = level
  item.add(...parts)
  return item
}

/** A four-level stand-in for the built house, with the furniture groups parented as the controller does. */
function makeHouse() {
  const levels = [new Group(), new Group(), new Group(), new Group()] as [Group, Group, Group, Group]
  const furn = [new Group(), new Group(), new Group(), new Group()] as [Group, Group, Group, Group]
  const ceilings = [new Group(), new Group(), new Group(), new Group()] as [Group, Group, Group, Group]
  const world = new Group()
  world.userData.plan = true
  world.scale.x = -1
  levels.forEach((level, index) => {
    level.add(ceilings[index]!, furn[index]!)
    world.add(level)
  })
  const house: SnapshotOptions['house'] = { levels, furn, ceilings, garageDoors: [], tray: null, smoke: null }
  return { house, levels, furn, ceilings, world }
}

function snapshotMeshes(level: Group): Mesh[] {
  const group = level.children.find((child) => child.userData.staticSnapshot) as Group
  return group.visible ? (group.children as Mesh[]) : []
}

function drawn(root: Object3D): Mesh[] {
  const out: Mesh[] = []
  const visit = (node: Object3D): void => {
    if (!node.visible) return
    if ((node as Mesh).isMesh) out.push(node as Mesh)
    node.children.forEach(visit)
  }
  visit(root)
  return out
}

/** Bounds in plan space (the level's own frame), so the mirrored world root does not flip the numbers. */
function boundsOf(meshes: Mesh[]): Box3 {
  const box = new Box3()
  for (const mesh of meshes) {
    const matrix = new Matrix4()
    for (let node: Object3D | null = mesh; node && node.userData.plan !== true; node = node.parent) {
      node.updateMatrix()
      matrix.premultiply(node.matrix)
    }
    box.union(new Box3().setFromBufferAttribute(mesh.geometry.attributes.position as never).applyMatrix4(matrix))
  }
  return box
}

function expectSameBox(actual: Box3, expected: Box3) {
  expect(actual.min.distanceTo(expected.min)).toBeLessThan(1e-4)
  expect(actual.max.distanceTo(expected.max)).toBeLessThan(1e-4)
}

/** Every baked triangle must wind the way its vertex normals point, mirrored source or not. */
function expectOutwardWinding(geometry: BufferGeometry) {
  const position = geometry.attributes.position!
  const normal = geometry.attributes.normal!
  const index = geometry.index!
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3()
  for (let i = 0; i < index.count; i += 3) {
    a.fromBufferAttribute(position, index.getX(i))
    b.fromBufferAttribute(position, index.getX(i + 1))
    c.fromBufferAttribute(position, index.getX(i + 2))
    n.fromBufferAttribute(normal, index.getX(i))
    expect(b.sub(a).cross(c.sub(a)).dot(n)).toBeGreaterThan(0)
    expect(n.length()).toBeCloseTo(1, 3)
  }
}

describe('static level snapshots', () => {
  it('draws a level as one mesh per material with every transform baked in', () => {
    const { house, levels, furn } = makeHouse()
    const oak = new MeshStandardMaterial({ name: 'oak' })
    const linen = new MeshStandardMaterial({ name: 'linen' })
    const sofa = piece('1|sofa|4.0,6.0', 1, part(linen, 0, 0.5, 0, [6, 1, 3]), part(oak, -2.5, 0.1, 0), part(oak, 2.5, 0.1, 0))
    sofa.position.set(4, 11, 6)
    sofa.rotation.y = Math.PI / 3
    sofa.scale.set(1.2, 1, 0.8)
    const table = piece('1|table|9.0,2.0', 1, part(oak, 0, 1.2, 0, [4, 0.2, 2]))
    table.position.set(9, 11, 2)
    furn[1].add(sofa, table)
    const originals = drawn(levels[1])
    const before = boundsOf(originals)

    const snapshots = new StaticSnapshots({ house })
    snapshots.setActive(BROWSE)
    expect(snapshots.update(0)).toBe(true)

    const baked = snapshotMeshes(levels[1])
    expect(baked.map((mesh) => mesh.material).sort()).toEqual([linen, oak].sort())
    expect(drawn(levels[1])).toEqual(baked)
    expectSameBox(boundsOf(baked), before)
    const oakMesh = baked.find((mesh) => mesh.material === oak)!
    expect(oakMesh.geometry.attributes.position!.count).toBe(3 * 24)
    expect(oakMesh.geometry.index!.count).toBe(3 * 36)
    expect(oakMesh.castShadow && oakMesh.receiveShadow).toBe(true)
    for (const mesh of baked) expectOutwardWinding(mesh.geometry)

    const stats = snapshots.stats()
    expect(stats.levels[1]).toMatchObject({ state: 'snapshot', sourceMeshes: 4, snapshotMeshes: 2, triangles: 48 })
    expect(stats.drawMeshesSaved).toBe(2)
    expect(stats.bytes).toBe(baked.reduce((sum, mesh) =>
      sum + mesh.geometry.index!.array.byteLength
      + Object.values(mesh.geometry.attributes).reduce((bytes, attribute) => bytes + attribute.array.byteLength, 0), 0))
  })

  it('leaves the originals untouched and shares no buffers with them', () => {
    const { house, levels, furn } = makeHouse()
    const oak = new MeshStandardMaterial()
    const leg = part(oak)
    const top = part(oak, 0, 2)
    const item = piece('0|table|1.0,1.0', 0, leg, top)
    item.position.set(3, 0, 4)
    furn[0].add(item)
    const geometry = leg.geometry
    const positions = geometry.attributes.position!.array.slice()
    item.updateMatrix()
    const matrix = item.matrix.clone()

    const snapshots = new StaticSnapshots({ house })
    snapshots.setActive(BROWSE)
    snapshots.flush()

    expect(item.visible).toBe(true)
    expect(leg.visible).toBe(false)
    expect(leg.parent).toBe(item)
    expect(leg.geometry).toBe(geometry)
    expect(leg.material).toBe(oak)
    expect(Array.from(geometry.attributes.position!.array)).toEqual(Array.from(positions))
    expect(item.position.toArray()).toEqual([3, 0, 4])
    expect(furn[0].children).toEqual([item])
    const baked = snapshotMeshes(levels[0])[0]!
    expect(baked.geometry).not.toBe(geometry)
    expect(baked.geometry.attributes.position!.array.buffer).not.toBe(geometry.attributes.position!.array.buffer)

    snapshots.setForcedOff(true)
    expect(leg.visible && top.visible).toBe(true)
    expect(leg.userData).toEqual({})
    expect(item.matrix.equals(matrix)).toBe(true)
    expect(drawn(levels[0])).toEqual([leg, top])
  })

  it('excludes hidden pieces and follows per-piece material overrides', () => {
    const { house, levels, furn } = makeHouse()
    const oak = new MeshStandardMaterial({ name: 'oak' })
    const walnut = new MeshStandardMaterial({ name: 'walnut' })
    const shown = piece('0|chair|1.0,1.0', 0, part(oak))
    const hidden = piece('0|chair|5.0,1.0', 0, part(oak, 5))
    hidden.visible = false
    const restyled = piece('0|chair|9.0,1.0', 0, part(oak, 9))
    ;(restyled.children[0] as Mesh).material = walnut
    furn[0].add(shown, hidden, restyled)

    const snapshots = new StaticSnapshots({ house })
    snapshots.setActive(BROWSE)
    snapshots.flush()

    const baked = snapshotMeshes(levels[0])
    expect(baked).toHaveLength(2)
    expect(baked.find((mesh) => mesh.material === oak)!.geometry.attributes.position!.count).toBe(24)
    expect(baked.find((mesh) => mesh.material === walnut)!.geometry.attributes.position!.count).toBe(24)
    // The hidden piece keeps its own state: nothing of it is drawn, flagged or baked.
    expect(hidden.visible).toBe(false)
    expect((hidden.children[0] as Mesh).visible).toBe(true)
    expect(boundsOf(baked).max.x).toBeCloseTo(9.5)
    expect(boundsOf(baked.filter((mesh) => mesh.material === oak)).max.x).toBeCloseTo(0.5)
  })

  it('goes back to the originals on a real change and rebakes after the quiet period', () => {
    const { house, levels, furn } = makeHouse()
    const oak = new MeshStandardMaterial()
    const walnut = new MeshStandardMaterial()
    const leg = part(oak)
    const item = piece('0|stool|1.0,1.0', 0, leg)
    furn[0].add(item)
    const snapshots = new StaticSnapshots({ house, rebuildDelay: 0.25 })
    snapshots.setActive(BROWSE)
    snapshots.flush()
    const first = snapshotMeshes(levels[0])[0]!
    const builds = snapshots.stats().builds
    const freed: string[] = []
    first.geometry.addEventListener('dispose', () => freed.push('first'))

    // Reported, but nothing actually changed: the snapshot stays as it is.
    snapshots.invalidate()
    expect(snapshots.update(0.016)).toBe(false)
    expect(snapshotMeshes(levels[0])[0]).toBe(first)
    expect(snapshots.stats().builds).toBe(builds)

    // Reported before the change lands, as the editor's save hook does on undo.
    snapshots.invalidate(0)
    item.position.x = 7
    leg.material = walnut
    expect(snapshots.update(0.016)).toBe(true)
    expect(snapshotMeshes(levels[0])).toHaveLength(0)
    expect(drawn(levels[0])).toEqual([leg])
    expect(snapshots.stats().levels[0]!.state).toBe('pending')

    // Not during the quiet period...
    snapshots.update(0.1)
    expect(drawn(levels[0])).toEqual([leg])
    // ...and a further edit restarts it.
    snapshots.invalidate(0)
    item.position.x = 8
    snapshots.update(0.1)
    snapshots.update(0.1)
    expect(drawn(levels[0])).toEqual([leg])
    snapshots.update(0.2)

    const rebuilt = snapshotMeshes(levels[0])
    expect(rebuilt).toHaveLength(1)
    expect(rebuilt[0]).not.toBe(first)
    expect(rebuilt[0]!.material).toBe(walnut)
    expect(boundsOf(rebuilt).getCenter(new Vector3()).x).toBeCloseTo(8)
    expect(freed).toEqual(['first'])
    expect(snapshots.stats().builds).toBe(builds + 1)
    expect(leg.visible).toBe(false)
  })

  it('notices unreported changes when a level comes back from editing and through the periodic audit', () => {
    const { house, levels, furn } = makeHouse()
    const oak = new MeshStandardMaterial()
    const item = piece('1|stool|1.0,1.0', 1, part(oak))
    furn[1].add(item)
    const snapshots = new StaticSnapshots({ house, rebuildDelay: 0 })
    snapshots.setActive(BROWSE)
    snapshots.flush()

    snapshots.setActive({ floor: 1, mode: 'orbit', editing: true })
    expect(drawn(levels[1])).toEqual(item.children)
    item.position.z = 12
    snapshots.update(0.016)
    expect(snapshots.stats().levels[1]!.state).toBe('originals')
    snapshots.setActive({ floor: 1, mode: 'orbit', editing: false })
    snapshots.update(0.016)
    expect(boundsOf(snapshotMeshes(levels[1])).getCenter(new Vector3()).z).toBeCloseTo(12)

    item.position.z = 20
    for (let frame = 0; frame < 5 * 60; frame++) snapshots.update(1 / 60)
    expect(boundsOf(snapshotMeshes(levels[1])).getCenter(new Vector3()).z).toBeCloseTo(20)
  })

  it('shows originals only where the user is editing and never bakes a peeled-away level', () => {
    const { house, levels, furn } = makeHouse()
    const oak = new MeshStandardMaterial()
    for (let level = 0; level < 4; level++) furn[level]!.add(piece(`${level}|stool|1.0,1.0`, level, part(oak), part(oak, 2)))
    const snapshots = new StaticSnapshots({ house })
    const states = () => snapshots.stats().levels.map((level) => level.state)

    snapshots.setActive({ floor: 1, mode: 'orbit', editing: false })
    snapshots.flush()
    expect(states()).toEqual(['snapshot', 'snapshot', 'idle', 'idle'])
    expect(snapshots.stats().builds).toBe(2)

    snapshots.setActive({ floor: 1, mode: 'orbit', editing: true })
    snapshots.flush()
    expect(states()).toEqual(['snapshot', 'originals', 'idle', 'idle'])
    expect(drawn(levels[1])).toHaveLength(2)
    expect(drawn(levels[0])).toHaveLength(1)

    snapshots.setActive({ floor: 'all', mode: 'orbit', editing: true })
    snapshots.flush()
    expect(states()).toEqual(['originals', 'originals', 'originals', 'originals'])

    snapshots.setActive({ floor: 2, mode: 'walk', editing: false })
    snapshots.flush()
    expect(states()).toEqual(['snapshot', 'snapshot', 'snapshot', 'snapshot'])

    // One bake per update keeps a floor change from stalling on every level at once.
    const lazy = new StaticSnapshots({ house: makeHouseWithStools(oak).house })
    lazy.setActive(BROWSE)
    lazy.update(0)
    expect(lazy.stats().builds).toBe(1)
    lazy.update(0)
    expect(lazy.stats().builds).toBe(2)
  })

  it('keeps transparent, instanced and animated-container parts, lights and floor picks as authored', () => {
    const { house, levels, furn, ceilings } = makeHouse()
    const oak = new MeshStandardMaterial()
    const glass = new MeshStandardMaterial({ transparent: true, opacity: 0.2 })
    const frame = part(oak)
    const pane = part(glass, 0, 1.5)
    const leaves = new InstancedMesh(new BoxGeometry(), oak, 3)
    const lamp = new PointLight(0xffffff, 1)
    const table = piece('0|glassTable|1.0,1.0', 0, frame, pane, leaves, lamp)
    furn[0].add(table)
    const roomFloor = new Mesh(new PlaneGeometry(10, 10), oak)
    roomFloor.userData.room = 'Kitchen'
    const beam = part(oak, 0, 9)
    ceilings[0].add(beam)
    const levelLight = new PointLight(0xffffff, 1)
    levels[0].add(roomFloor, levelLight)

    const snapshots = new StaticSnapshots({ house })
    snapshots.setActive(BROWSE)
    snapshots.flush()

    expect(frame.visible).toBe(false)
    for (const kept of [pane, leaves, lamp, roomFloor, beam, levelLight, table, furn[0], ceilings[0]]) {
      expect(kept.visible).toBe(true)
      expect(kept.userData.snapshotHidden).toBeUndefined()
    }
    expect(snapshots.stats().levels[0]).toMatchObject({ sourceMeshes: 1, snapshotMeshes: 1 })
  })

  it('bakes walls, fittings and paint coats, and regroups coats of one colour', () => {
    const { house, levels } = makeHouse()
    const plaster = new MeshStandardMaterial({ name: 'wall' })
    const wall = new Group()
    wall.userData.wallId = '0|0,0-10,0'
    const segment = part(plaster, 5, 5, 0, [10, 10, 0.4])
    const coat = (x: number, colour: number) => {
      const mesh = new Mesh(new PlaneGeometry(2, 10), new MeshStandardMaterial({ color: colour, roughness: 0.93 }))
      mesh.position.set(x, 0, 0.22)
      mesh.userData.paint = true
      return mesh
    }
    segment.add(coat(-2, 0x3a4757), coat(2, 0x3a4757), coat(0, 0xb3674c))
    wall.add(segment)
    const stair = part(plaster, 20, 1, 5)
    levels[0].add(wall, stair)

    const snapshots = new StaticSnapshots({ house })
    snapshots.setActive(BROWSE)
    snapshots.flush()
    // Wall and stair share a material; the two navy coats share a look.
    expect(snapshots.stats().levels[0]).toMatchObject({ sourceMeshes: 5, snapshotMeshes: 3 })
    expect(segment.visible).toBe(false)
    expect(segment.children.every((child) => child.visible)).toBe(true)

    // Repainting is a change like any other.
    segment.remove(segment.children[0]!)
    snapshots.invalidate()
    snapshots.flush()
    expect(snapshots.stats().levels[0]).toMatchObject({ sourceMeshes: 4, snapshotMeshes: 3 })

    const furnitureOnly = new StaticSnapshots({ house: makeHouse().house, includeShell: false })
    furnitureOnly.setActive(BROWSE)
    furnitureOnly.flush()
    expect(furnitureOnly.stats().drawMeshesSaved).toBe(0)
  })

  it('bakes mirrored pieces with the winding the renderer would have used', () => {
    const { house, levels, furn } = makeHouse()
    const oak = new MeshStandardMaterial()
    const chaise = piece('0|chaise|3.0,3.0', 0, part(oak, 2, 0.5, 0, [3, 1, 1]), part(oak, 0, 0.5, 2))
    chaise.position.set(3, 0, 3)
    chaise.scale.x = -1
    furn[0].add(chaise)
    const before = boundsOf(drawn(levels[0]))

    const snapshots = new StaticSnapshots({ house })
    snapshots.setActive(BROWSE)
    snapshots.flush()

    const baked = snapshotMeshes(levels[0])
    expect(baked).toHaveLength(1)
    expectSameBox(boundsOf(baked), before)
    expectOutwardWinding(baked[0]!.geometry)
  })

  it('keeps picks on the originals: raycasts hit hidden pieces and never the snapshot', () => {
    const { house, levels, furn, world } = makeHouse()
    const oak = new MeshStandardMaterial()
    const seat = part(oak, 0, 0.5, 0, [2, 1, 2])
    const item = piece('0|ottoman|4.0,4.0', 0, seat)
    item.position.set(4, 0, 4)
    furn[0].add(item)
    const snapshots = new StaticSnapshots({ house })
    snapshots.setActive(BROWSE)
    snapshots.flush()
    world.updateMatrixWorld(true)

    const ray = new Raycaster(new Vector3(-4, 10, 4), new Vector3(0, -1, 0))
    const hits = ray.intersectObjects([levels[0]], true)
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((hit) => hit.object === seat)).toBe(true)
    expect(furn[0].children.filter((child) => child.userData.id && child.visible)).toEqual([item])
  })

  it('restores clones the editor made from a hidden piece', () => {
    const { house, levels, furn } = makeHouse()
    const oak = new MeshStandardMaterial()
    const item = piece('0|stool|1.0,1.0', 0, part(oak))
    furn[0].add(item)
    const snapshots = new StaticSnapshots({ house, rebuildDelay: 0.25 })
    snapshots.setActive(BROWSE)
    snapshots.flush()

    const copy = item.clone(true)
    copy.userData.id = 'a1'
    copy.position.x = 6
    furn[0].add(copy)
    expect((copy.children[0] as Mesh).visible).toBe(false)
    snapshots.invalidate()
    snapshots.update(0)
    expect(drawn(levels[0])).toEqual([item.children[0], copy.children[0]])
    expect(copy.children[0]!.userData.snapshotHidden).toBeUndefined()
    snapshots.update(0.3)
    expect(snapshots.stats().levels[0]).toMatchObject({ state: 'snapshot', sourceMeshes: 2, snapshotMeshes: 1 })
    expect(boundsOf(snapshotMeshes(levels[0])).max.x).toBeCloseTo(6.5)
  })

  it('drops furniture from the picture when the furniture layer is switched off', () => {
    const { house, levels, furn } = makeHouse()
    const oak = new MeshStandardMaterial()
    furn[0].add(piece('0|stool|1.0,1.0', 0, part(oak)))
    levels[0].add(part(oak, 30))
    const snapshots = new StaticSnapshots({ house, rebuildDelay: 0 })
    snapshots.setActive(BROWSE)
    snapshots.flush()
    expect(snapshots.stats().levels[0]!.sourceMeshes).toBe(2)

    furn[0].visible = false
    snapshots.update(0)
    snapshots.update(0)
    expect(snapshots.stats().levels[0]).toMatchObject({ state: 'snapshot', sourceMeshes: 1 })
    expect(boundsOf(snapshotMeshes(levels[0])).min.x).toBeCloseTo(29.5)
  })

  it('stays inside its memory budget and reports what it holds', () => {
    const oak = new MeshStandardMaterial()
    const { house, levels } = makeHouseWithStools(oak)
    // Two boxes: 48 vertices of position + packed normal (uv dropped: no texture) and 72 16-bit indices.
    const perLevel = 48 * (12 + 6) + 72 * 2
    const snapshots = new StaticSnapshots({ house, budgetBytes: perLevel * 2 })
    snapshots.setActive(BROWSE)
    snapshots.flush()

    const stats = snapshots.stats()
    expect(stats.levels.map((level) => level.state)).toEqual(['snapshot', 'snapshot', 'over-budget', 'over-budget'])
    expect(stats.bytes).toBe(perLevel * 2)
    expect(stats.levels[0]!.bytes).toBe(perLevel)
    expect(drawn(levels[3])).toHaveLength(2)
    expect(snapshotMeshes(levels[0])[0]!.geometry.attributes.uv).toBeUndefined()

    snapshots.setBudget(perLevel * 4)
    snapshots.flush()
    expect(snapshots.stats().levels.every((level) => level.state === 'snapshot')).toBe(true)

    // Constrained devices hold a level's originals or its snapshot, never both,
    // so a tighter budget there would only leave levels on the larger originals.
    const constrained = new StaticSnapshots({ house: makeHouseWithStools(oak).house, constrained: true })
    expect(constrained.stats().budgetBytes).toBe(new StaticSnapshots({ house: makeHouse().house }).stats().budgetBytes)
    const off = new StaticSnapshots({ house: makeHouseWithStools(oak).house, enabled: false })
    off.setActive(BROWSE)
    off.flush()
    expect(off.stats().bytes).toBe(0)
    expect(off.stats().levels.every((level) => level.state === 'originals')).toBe(true)
  })

  it('hands the budget of a peeled-away level to the level on screen', () => {
    const oak = new MeshStandardMaterial()
    const { house, levels } = makeHouseWithStools(oak)
    const perLevel = 48 * (12 + 6) + 72 * 2
    // Room for two levels. Browsing the whole house bakes the first two.
    const snapshots = new StaticSnapshots({ house, budgetBytes: perLevel * 2, rebuildDelay: 0 })
    snapshots.setActive(BROWSE)
    snapshots.flush()
    expect(snapshots.stats().levels.map((level) => level.state)).toEqual(['snapshot', 'snapshot', 'over-budget', 'over-budget'])

    // Editing the ground floor peels the rest away; back on floor 3 its
    // snapshot must not be locked out by the idle ones.
    snapshots.setActive({ floor: 0, mode: 'orbit', editing: false })
    snapshots.flush()
    snapshots.invalidate()
    snapshots.setActive({ floor: 2, mode: 'orbit', editing: false })
    snapshots.flush()
    const states = snapshots.stats().levels.map((level) => level.state)
    expect(states.slice(0, 3).filter((state) => state === 'snapshot')).toHaveLength(2)
    expect(snapshots.stats().bytes).toBeLessThanOrEqual(perLevel * 2)

    // With one level on screen its snapshot always fits, whatever was baked before.
    const second = new StaticSnapshots({ house: makeHouseWithStools(oak).house, budgetBytes: perLevel, rebuildDelay: 0 })
    second.setActive({ floor: 0, mode: 'orbit', editing: false })
    second.flush()
    expect(second.stats().levels[0]!.state).toBe('snapshot')
    second.setActive({ floor: 0, mode: 'orbit', editing: true })
    second.setActive({ floor: 'all', mode: 'orbit', editing: false })
    second.flush()
    expect(second.stats().levels.map((level) => level.state)).toEqual(['snapshot', 'over-budget', 'over-budget', 'over-budget'])
    expect(drawn(levels[0])).toHaveLength(1)
  })

  it('splits a heavy bucket into spatial chunks so a room view can cull the rest of the level', () => {
    const { house, levels, furn } = makeHouse()
    const linen = new MeshStandardMaterial({ name: 'linen' })
    const oak = new MeshStandardMaterial({ name: 'oak' })
    const cushion = (x: number, z: number) => {
      const mesh = new Mesh(new SphereGeometry(1, 48, 32), linen)
      mesh.position.set(x, 1, z)
      return mesh
    }
    // Two rooms 40 ft apart, each with enough upholstery to be worth its own draw call.
    furn[1].add(piece('1|sofa|4.0,4.0', 1, cushion(3, 3), cushion(5, 3), cushion(4, 5)))
    furn[1].add(piece('1|sofa|4.0,44.0', 1, cushion(3, 43), cushion(5, 43), cushion(4, 45)))
    furn[1].add(piece('1|table|4.0,24.0', 1, part(oak, 4, 1, 24)))
    // One long, thin part of the same material belongs to no cell.
    levels[1].add(part(linen, 4, 0.1, 24, [1, 0.2, 46]))
    const triangles = drawn(levels[1]).reduce((sum, mesh) => sum + mesh.geometry.index!.count / 3, 0)
    const before = boundsOf(drawn(levels[1]))

    // (By default a part that long is not baked at all; see the next test.)
    const snapshots = new StaticSnapshots({ house, occluderRadius: 0 })
    snapshots.setActive(BROWSE)
    snapshots.flush()
    const baked = snapshotMeshes(levels[1])
    const linenChunks = baked.filter((mesh) => mesh.material === linen)
    expect(linenChunks).toHaveLength(3)
    expect(baked.filter((mesh) => mesh.material === oak)).toHaveLength(1)
    // Each room's chunk is bounded by its room, not by the level.
    const radii = linenChunks.map((mesh) => mesh.geometry.boundingSphere!.radius).sort((a, b) => a - b)
    expect(radii[0]!).toBeLessThan(4)
    expect(radii[1]!).toBeLessThan(4)
    expect(radii[2]!).toBeGreaterThan(20)
    for (const mesh of baked) expect(mesh.geometry.boundingBox).not.toBeNull()
    // Nothing is lost or duplicated by the split.
    expect(baked.reduce((sum, mesh) => sum + mesh.geometry.index!.count / 3, 0)).toBe(triangles)
    expectSameBox(boundsOf(baked), before)
    expect(snapshots.stats().levels[1]).toMatchObject({ snapshotMeshes: 4, triangles })
  })

  it('leaves room-sized meshes on their originals so near walls still hide what is behind them', () => {
    const { house, levels, furn } = makeHouse()
    const paint = new MeshStandardMaterial({ name: 'paint' })
    const oak = new MeshStandardMaterial({ name: 'oak' })
    // Two parallel walls and a floor slab, and furniture between them.
    const near = part(paint, 8, 4.5, 2, [16, 9, 0.5])
    const far = part(paint, 8, 4.5, 14, [16, 9, 0.5])
    const slab = part(oak, 8, -0.1, 8, [16, 0.2, 12])
    const skirting = part(paint, 2, 0.2, 2.4, [3, 0.4, 0.1])
    levels[1].add(near, far, slab, skirting)
    furn[1].add(piece('1|stool|8.0,8.0', 1, part(oak, 8, 0.5, 8), part(oak, 9, 0.5, 8)))

    const snapshots = new StaticSnapshots({ house })
    snapshots.setActive(BROWSE)
    snapshots.flush()
    // The big meshes still draw as themselves: the renderer sorts and culls them one by one.
    for (const mesh of [near, far, slab]) {
      expect(mesh.visible).toBe(true)
      expect(mesh.userData.snapshotHidden).toBeUndefined()
    }
    // Everything small is folded as before, including small parts of a wall's material.
    expect(skirting.visible).toBe(false)
    const baked = snapshotMeshes(levels[1])
    expect(baked.map((mesh) => (mesh.material as MeshStandardMaterial).name).sort()).toEqual(['oak', 'paint'])
    expect(baked.reduce((sum, mesh) => sum + mesh.geometry.index!.count / 3, 0)).toBe(3 * 12)
    expect(snapshots.stats().levels[1]).toMatchObject({ state: 'snapshot', sourceMeshes: 3 })
    for (const mesh of baked) expect(mesh.geometry.boundingSphere!.radius).toBeLessThan(6)

    // With the limit off they are baked like everything else.
    snapshots.dispose()
    const all = new StaticSnapshots({ house, occluderRadius: 0 })
    all.setActive(BROWSE)
    all.flush()
    expect(near.visible).toBe(false)
    expect(all.stats().levels[1]).toMatchObject({ sourceMeshes: 6 })
  })

  it('releases the baked arrays once uploaded and bakes again after a lost context', () => {
    const oak = new MeshStandardMaterial()
    const { house, levels } = makeHouseWithStools(oak)
    const snapshots = new StaticSnapshots({ house })
    snapshots.setActive(BROWSE)
    snapshots.flush()
    const first = snapshotMeshes(levels[0])[0]!.geometry
    const bytes = snapshots.stats().bytes
    expect(first.attributes.position!.array.length).toBe(48 * 3)

    // What the renderer does after creating each GPU buffer.
    for (const attribute of [...Object.values(first.attributes), first.index!]) {
      (attribute as unknown as { onUploadCallback(): void }).onUploadCallback()
    }
    expect(first.attributes.position!.array).toBeNull()
    expect(first.index!.array).toBeNull()
    // Counts, bounds and the reported size do not depend on the arrays.
    expect(first.attributes.position!.count).toBe(48)
    expect(first.boundingSphere).not.toBeNull()
    expect(snapshots.stats().bytes).toBe(bytes)

    // A restored context has none of the old buffers: everything is baked afresh.
    let freed = false
    first.addEventListener('dispose', () => { freed = true })
    snapshots.rebuild()
    expect(freed).toBe(true)
    expect(drawn(levels[0])).toHaveLength(2)
    expect(snapshots.flush()).toBe(true)
    const again = snapshotMeshes(levels[0])[0]!.geometry
    expect(again).not.toBe(first)
    expect(again.attributes.position!.array.length).toBe(48 * 3)
    expect(snapshots.stats().levels.every((level) => level.state === 'snapshot')).toBe(true)

    // The arrays can be kept for a renderer that cannot be told about a restore.
    const kept = new StaticSnapshots({ house: makeHouseWithStools(oak).house, releaseArrays: false })
    kept.setActive(BROWSE)
    kept.flush()
  })

  it('gives the originals\' GPU buffers back whenever a level shows its snapshot', () => {
    const oak = new MeshStandardMaterial()
    const { house, furn } = makeHouseWithStools(oak)
    const original = (furn[0].children[0]!.children[0] as Mesh).geometry
    let released = 0
    original.addEventListener('dispose', () => { released += 1 })
    // A desktop: the snapshot is kept while the level is edited, the originals are not kept after.
    const snapshots = new StaticSnapshots({ house, rebuildDelay: 0 })
    snapshots.setActive(BROWSE)
    snapshots.flush()
    expect(released).toBe(1)
    snapshots.setActive({ floor: 0, mode: 'orbit', editing: true })
    expect(snapshots.stats().levels[0]!.bytes).toBeGreaterThan(0)
    snapshots.setActive(BROWSE)
    snapshots.flush()
    expect(released).toBe(2)
    expect(original.attributes.position!.count).toBe(24)
  })

  it('holds only one representation of a level on constrained devices', () => {
    const oak = new MeshStandardMaterial()
    const { house, levels, furn } = makeHouseWithStools(oak)
    const original = (furn[0].children[0]!.children[0] as Mesh).geometry
    let released = 0
    original.addEventListener('dispose', () => { released += 1 })
    const snapshots = new StaticSnapshots({ house, constrained: true })
    snapshots.setActive(BROWSE)
    snapshots.flush()
    expect(released).toBe(1)
    const baked = snapshotMeshes(levels[0])[0]!.geometry
    let freed = false
    baked.addEventListener('dispose', () => { freed = true })

    snapshots.setActive({ floor: 0, mode: 'orbit', editing: true })
    expect(freed).toBe(true)
    expect(snapshots.stats().levels[0]).toMatchObject({ state: 'originals', bytes: 0 })
    // The original geometry is intact, only its GPU copy was released.
    expect(original.attributes.position!.count).toBe(24)
  })

  it('never keeps a stale snapshot next to the originals on constrained devices', () => {
    const oak = new MeshStandardMaterial()
    const { house, levels, furn } = makeHouseWithStools(oak)
    const snapshots = new StaticSnapshots({ house, constrained: true, rebuildDelay: 0.25 })
    snapshots.setActive(BROWSE)
    snapshots.flush()
    let freed = false
    snapshotMeshes(levels[0])[0]!.geometry.addEventListener('dispose', () => { freed = true })

    // An edit lands on a level that is showing its snapshot (import, reset, undo).
    snapshots.invalidate()
    furn[0].children[0]!.position.x += 3
    expect(snapshots.update(0.016)).toBe(true)
    // The originals are drawn during the quiet period, so the old bake is released at once.
    expect(freed).toBe(true)
    expect(snapshots.stats().levels[0]).toMatchObject({ state: 'pending', bytes: 0 })
    snapshots.update(0.3)
    expect(snapshots.stats().levels[0]!.state).toBe('snapshot')
    expect(snapshotMeshes(levels[0])).toHaveLength(1)
  })

  it('leaves a piece that is a single mesh to the editor, whose visible flag is the saved hidden state', () => {
    const { house, levels, furn } = makeHouse()
    const wool = new MeshStandardMaterial({ name: 'wool' })
    const oak = new MeshStandardMaterial({ name: 'oak' })
    const rug = part(wool, 0, 0.02, 0, [8, 0.04, 5])
    rug.userData.id = '0|rug|3.0,3.0'
    const chair = piece('0|chair|1.0,1.0', 0, part(oak))
    furn[0].add(rug, chair)
    const snapshots = new StaticSnapshots({ house })
    snapshots.setActive(BROWSE)
    snapshots.flush()

    // The rug is still its own, visible, unflagged mesh; only the chair was baked.
    expect(rug.visible).toBe(true)
    expect(rug.userData.snapshotHidden).toBeUndefined()
    expect(snapshotMeshes(levels[0]).map((mesh) => mesh.material)).toEqual([oak])
    expect(drawn(levels[0])).toContain(rug)

    // Hidden and shown again the way the editor's undo / import does it: nothing is drawn twice or left behind.
    rug.visible = false
    snapshots.invalidate()
    snapshots.update(0.016)
    expect(drawn(levels[0]).filter((mesh) => mesh.material === wool)).toHaveLength(0)
    rug.visible = true
    snapshots.invalidate()
    snapshots.update(0.016)
    expect(drawn(levels[0]).filter((mesh) => mesh.material === wool)).toEqual([rug])
  })

  it('frees every snapshot geometry and restores the scene on dispose', () => {
    const oak = new MeshStandardMaterial()
    const { house, levels, furn } = makeHouseWithStools(oak)
    const snapshots = new StaticSnapshots({ house })
    snapshots.setActive(BROWSE)
    snapshots.flush()
    let freed = 0
    for (const level of levels) for (const mesh of snapshotMeshes(level)) mesh.geometry.addEventListener('dispose', () => { freed += 1 })
    let materialFreed = false
    oak.addEventListener('dispose', () => { materialFreed = true })

    snapshots.dispose()

    expect(freed).toBe(4)
    expect(materialFreed).toBe(false)
    for (const [index, level] of levels.entries()) {
      expect(level.children.some((child) => child.userData.staticSnapshot)).toBe(false)
      expect(drawn(level)).toHaveLength(2)
      furn[index]!.traverse((node) => expect(node.userData.snapshotHidden).toBeUndefined())
    }
    expect(snapshots.stats().bytes).toBe(0)
    expect(snapshots.update(1)).toBe(false)
  })
})

function makeHouseWithStools(material: MeshStandardMaterial) {
  const built = makeHouse()
  for (let level = 0; level < 4; level++) {
    built.furn[level]!.add(piece(`${level}|stool|1.0,1.0`, level, part(material), part(material, 2)))
  }
  return built
}
