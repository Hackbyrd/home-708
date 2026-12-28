import { describe, expect, it } from 'vitest'
import { Group, PerspectiveCamera, PointLight, SpotLight, Vector3 } from 'three'
import { LightBudget, classifyFixture, type LightFocus } from '../packages/scene/src/light-budget'

function scene(pointCount: number, spotCount = 0) {
  const world = new Group()
  world.scale.x = -1 // the house is built mirrored
  const points: PointLight[] = []
  for (let index = 0; index < pointCount; index++) {
    const light = new PointLight(0xffc98a, 0, 24, 1.8)
    light.position.set(index * 10, 8, 0)
    light.userData.evening = 10
    world.add(light)
    points.push(light)
  }
  const spots: SpotLight[] = []
  for (let index = 0; index < spotCount; index++) {
    const light = new SpotLight(0xffd9a8, 0, 55, 0.5, 0.65, 1.4)
    light.position.set(index * 8, -1, -2)
    light.target.position.set(index * 8, 17, 0.5)
    world.add(light, light.target)
    spots.push(light)
  }
  world.updateMatrixWorld(true)
  return { world, points, spots }
}

function focusAt(x: number, z = 0): LightFocus {
  const camera = new PerspectiveCamera(46, 16 / 9, 0.1, 600)
  camera.position.set(x, 9, z + 30)
  camera.lookAt(x, 8, z)
  camera.updateMatrixWorld(true)
  return { camera, target: new Vector3(x, 8, z), peelLevel: null, insideLevel: null }
}

const poolOf = (budget: LightBudget) => budget.group.children.filter((child) => (child as PointLight).isLight) as PointLight[]
const lit = (budget: LightBudget) => poolOf(budget).filter((light) => light.intensity > 0)

describe('light budget', () => {
  it('keeps a constant number of rendered lights whatever the scene asks for', () => {
    const { points, spots } = scene(20, 5)
    const budget = new LightBudget({ point: 4, spot: 2 })
    for (const light of [...points, ...spots]) budget.addSource(light, { exterior: true })
    expect(poolOf(budget)).toHaveLength(6)
    for (const light of [...points, ...spots]) expect(light.visible).toBe(false)

    // Day: nothing wants light, so the pool is not rendered at all.
    budget.update(0, focusAt(0))
    expect(budget.enabled).toBe(false)
    expect(budget.group.visible).toBe(false)
    expect(budget.activeLights).toBe(0)

    // Evening: the same six lights, now lit.
    for (const light of points) light.intensity = 10
    for (const light of spots) light.intensity = 60
    budget.refresh()
    budget.update(0, focusAt(0))
    expect(budget.enabled).toBe(true)
    expect(poolOf(budget)).toHaveLength(6)
    expect(budget.activeLights).toBe(6)
  })

  it('gives the slots to the fixtures nearest to what is being looked at, in world space', () => {
    const { points } = scene(12)
    const budget = new LightBudget({ point: 3, spot: 0 })
    for (const light of points) {
      light.intensity = 10
      budget.addSource(light, { exterior: true })
    }
    // Plan x = 50 is world x = -50 under the mirrored root.
    budget.refresh()
    budget.update(0, focusAt(-50))
    const xs = lit(budget).map((light) => Math.round(light.position.x)).sort((a, b) => a - b)
    expect(xs).toEqual([-60, -50, -40])
    const pool = lit(budget)[0]!
    expect(pool.distance).toBe(24)
    expect(pool.decay).toBe(1.8)
    expect(pool.color.getHex()).toBe(0xffc98a)
    expect(pool.intensity).toBe(10)
  })

  it('does not swap for a marginally better fixture, and fades when it does swap', () => {
    const { points } = scene(12)
    const budget = new LightBudget({ point: 1, spot: 0 })
    for (const light of points) {
      light.intensity = 10
      budget.addSource(light, { exterior: true })
    }
    budget.refresh()
    budget.update(0, focusAt(-50))
    const pool = poolOf(budget)[0]!
    expect(pool.position.x).toBeCloseTo(-50)

    // Drifting just past the midpoint to the next fixture is not enough.
    for (let time = 0; time < 2; time += 0.05) budget.update(0.05, focusAt(-56))
    expect(pool.position.x).toBeCloseTo(-50)
    expect(pool.intensity).toBe(10)

    // A clear move hands the slot over: the old source fades out, the new one fades in.
    const trace: number[] = []
    for (let time = 0; time < 3; time += 0.05) {
      budget.update(0.05, focusAt(-90))
      trace.push(pool.intensity)
    }
    expect(pool.position.x).toBeCloseTo(-90)
    expect(pool.intensity).toBe(10)
    expect(Math.min(...trace)).toBe(0)
    const biggestJump = Math.max(...trace.slice(1).map((value, index) => Math.abs(value - trace[index]!)))
    expect(biggestJump).toBeLessThan(10 * 0.2)
  })

  it('refresh() jumps straight to the result for hard cuts', () => {
    const { points } = scene(12)
    const budget = new LightBudget({ point: 1, spot: 0 })
    for (const light of points) {
      light.intensity = 10
      budget.addSource(light, { exterior: true })
    }
    budget.refresh()
    budget.update(0, focusAt(-10))
    budget.refresh()
    budget.update(0, focusAt(-90))
    const pool = poolOf(budget)[0]!
    expect(pool.position.x).toBeCloseTo(-90)
    expect(pool.intensity).toBe(10)
  })

  it('drops sources whose floor, layer or holiday set is hidden, without changing the pool', () => {
    const { world, points } = scene(4)
    const hidden = new Group()
    world.add(hidden)
    const tucked = new PointLight(0xff0000, 50, 30, 1.6)
    hidden.add(tucked)
    world.updateMatrixWorld(true)
    const budget = new LightBudget({ point: 2, spot: 0 })
    for (const light of points) {
      light.intensity = 10
      budget.addSource(light, { exterior: true })
    }
    budget.addSource(tucked, { exterior: true })

    budget.refresh()
    budget.update(0, focusAt(0))
    expect(lit(budget).some((light) => light.color.getHex() === 0xff0000)).toBe(true)

    hidden.visible = false
    budget.refresh()
    budget.update(0, focusAt(0))
    expect(poolOf(budget)).toHaveLength(2)
    expect(lit(budget)).toHaveLength(2)
    expect(lit(budget).some((light) => light.color.getHex() === 0xff0000)).toBe(false)
  })

  it('follows a flashing source every frame', () => {
    const { points } = scene(1)
    const budget = new LightBudget({ point: 1, spot: 0 })
    points[0]!.intensity = 9
    budget.addSource(points[0]!, { exterior: true })
    budget.refresh()
    budget.update(0, focusAt(0))
    const pool = poolOf(budget)[0]!
    expect(pool.intensity).toBe(9)
    points[0]!.intensity = 0.4
    budget.update(0.016, focusAt(0))
    expect(pool.intensity).toBeCloseTo(0.4)
    points[0]!.intensity = 9
    budget.update(0.016, focusAt(0))
    expect(pool.intensity).toBe(9)
  })

  it('prefers facade uplights on the side of the house the camera can see', () => {
    const { spots } = scene(0, 2)
    const budget = new LightBudget({ point: 0, spot: 1 })
    const [front, back] = spots as [SpotLight, SpotLight]
    back.position.set(0, -1, 40)
    back.target.position.set(0, 17, 37.5)
    back.parent!.updateMatrixWorld(true)
    front.intensity = back.intensity = 60
    budget.addSource(front, { exterior: true, outward: { x: 0, z: -1 } })
    budget.addSource(back, { exterior: true, outward: { x: 0, z: 1 } })

    const from = (z: number): LightFocus => {
      const camera = new PerspectiveCamera(46, 16 / 9, 0.1, 600)
      camera.position.set(0, 30, z)
      camera.lookAt(0, 10, 19)
      camera.updateMatrixWorld(true)
      return { camera, target: new Vector3(0, 10, 19), peelLevel: null, insideLevel: null }
    }
    budget.refresh()
    budget.update(0, from(-60))
    const pool = poolOf(budget)[0] as unknown as SpotLight
    expect(pool.position.z).toBeCloseTo(-2)
    expect(pool.target.position.y).toBeCloseTo(17)
    expect(pool.angle).toBeCloseTo(0.5)
    budget.refresh()
    budget.update(0, from(100))
    expect(pool.position.z).toBeCloseTo(40)
  })

  it('favours the open storey in a peeled view and the storey being walked', () => {
    const { world } = scene(0)
    const budget = new LightBudget({ point: 1, spot: 0 })
    const lights = [0, 1, 2].map((level) => {
      const light = new PointLight(0xffffff, 10, 24, 1.8)
      light.position.set(0, level * 11 + 8, 0)
      light.userData.level = level
      world.add(light)
      return light
    })
    world.updateMatrixWorld(true)
    lights.forEach((light, level) => budget.addSource(light, { level }))
    const pool = poolOf(budget)[0]!
    for (const level of [0, 1, 2]) {
      const focus = { ...focusAt(0), peelLevel: level }
      budget.refresh()
      budget.update(0, focus)
      expect(pool.position.y).toBeCloseTo(level * 11 + 8)
    }
    for (const level of [2, 0]) {
      const focus = { ...focusAt(0), target: null, insideLevel: level }
      budget.refresh()
      budget.update(0, focus)
      expect(pool.position.y).toBeCloseTo(level * 11 + 8)
    }
  })
})

describe('light budget pool size', () => {
  const rendered = (budget: LightBudget) => poolOf(budget).filter((light) => light.visible)

  it('renders only as many pool lights as a daytime holiday set needs', () => {
    const { points, spots } = scene(12, 3)
    const budget = new LightBudget({ point: 10, spot: 6 })
    for (const light of [...points, ...spots]) budget.addSource(light, { exterior: true })

    // Halloween by day: four point lights and nothing else.
    for (const light of points.slice(0, 4)) light.intensity = 2
    budget.refresh()
    budget.update(0, focusAt(0))
    expect(budget.enabled).toBe(true)
    expect(budget.rendered).toEqual({ point: 4, spot: 0 })
    expect(rendered(budget)).toHaveLength(4)
    expect(budget.activeLights).toBe(4)

    // Christmas by day: eight.
    for (const light of points.slice(0, 8)) light.intensity = 2.5
    budget.refresh()
    budget.update(0, focusAt(0))
    expect(budget.rendered).toEqual({ point: 8, spot: 0 })
    expect(rendered(budget)).toHaveLength(8)

    // Evening: the whole pool.
    for (const light of points) light.intensity = 10
    for (const light of spots) light.intensity = 60
    budget.refresh()
    budget.update(0, focusAt(0))
    expect(budget.full).toBe(true)
    expect(rendered(budget)).toHaveLength(16)

    // Day again: nothing is rendered.
    for (const light of [...points, ...spots]) light.intensity = 0
    budget.refresh()
    budget.update(0, focusAt(0))
    expect(budget.enabled).toBe(false)
    expect(budget.group.visible).toBe(false)
    expect(rendered(budget)).toHaveLength(0)
  })

  it('never shrinks between hard cuts, so flashing lights cannot flip shader variants', () => {
    const { points } = scene(8)
    const budget = new LightBudget({ point: 10, spot: 6 })
    for (const light of points) {
      light.intensity = 2.5
      budget.addSource(light, { exterior: true })
    }
    budget.refresh()
    budget.update(0, focusAt(0))
    expect(budget.rendered.point).toBe(8)
    // Half the set goes dark for a long time without anyone calling refresh().
    for (const light of points.slice(0, 5)) light.intensity = 0
    for (let time = 0; time < 60; time += 0.25) budget.update(0.25, focusAt(0))
    expect(budget.rendered.point).toBe(8)
    budget.refresh()
    budget.update(0, focusAt(0))
    expect(budget.rendered.point).toBe(4)
  })

  it('shows the whole pool or none of it for shader pre-warming and then restores', () => {
    const { points } = scene(4)
    const budget = new LightBudget({ point: 10, spot: 6 })
    for (const light of points) {
      light.intensity = 2
      budget.addSource(light, { exterior: true })
    }
    budget.refresh()
    budget.update(0, focusAt(0))
    budget.forceVisible('full')
    expect(rendered(budget)).toHaveLength(16)
    budget.forceVisible('none')
    expect(budget.group.visible).toBe(false)
    budget.restoreVisible()
    expect(rendered(budget)).toHaveLength(4)
    expect(budget.group.visible).toBe(true)
  })
})

describe('fixture placement', () => {
  const house = { width: 31.6, depth: 57.7 }

  it('treats the recessed entry light as a facade fixture seen from the street', () => {
    // data/house.js: the ceiling light in the entry recess, 2.4 ft inside the front outline.
    const placed = classifyFixture({ planX: 2.4, planZ: 17.6, ...house, outdoors: true })
    expect(placed.exterior).toBe(true)
    expect(placed.outward).toEqual({ x: -1, z: 0 })
  })

  it('treats a terrace light as outdoors and visible from every side', () => {
    const placed = classifyFixture({ planX: 22.5, planZ: 45, ...house, outdoors: true })
    expect(placed).toEqual({ exterior: true, outward: null })
  })

  it('keeps unmarked fixtures inside the outline as interior and those beyond it as exterior', () => {
    expect(classifyFixture({ planX: 8.3, planZ: 7, ...house }).exterior).toBe(false)
    const sconce = classifyFixture({ planX: -0.7, planZ: 17.6, ...house })
    expect(sconce.exterior).toBe(true)
    expect(sconce.outward!.x).toBeLessThan(-0.7)
  })

  it('keeps the entry light in the pool against brighter rooms behind the wall', () => {
    const world = new Group()
    world.scale.x = -1
    const add = (x: number, y: number, z: number, intensity: number, distance: number) => {
      const light = new PointLight(0xffc98a, intensity, distance, 1.8)
      light.position.set(x, y, z)
      world.add(light)
      return light
    }
    const porch = add(2.4, 8.7, 17.6, 7, 9)
    // Ground-floor rooms (data/house.js), each brighter and longer-reaching than the porch.
    const rooms = [add(9, 8.6, 17.7, 16, 24), add(8.3, 8.5, 7, 10, 24), add(24, 8.5, 7, 10, 24), add(6.5, 8.5, 28.5, 8, 24)]
    world.updateMatrixWorld(true)
    const budget = new LightBudget({ point: 2, spot: 0 })
    const register = (light: PointLight, outdoors: boolean) => {
      const placed = classifyFixture({ planX: light.position.x, planZ: light.position.z, ...house, outdoors })
      budget.addSource(light, {
        level: 0,
        exterior: placed.exterior,
        outward: placed.outward ? { x: -placed.outward.x, z: placed.outward.z } : null,
      })
    }
    register(porch, true)
    for (const light of rooms) register(light, false)

    // The evening entry view of the review: at eye level on the front walk.
    const camera = new PerspectiveCamera(46, 16 / 9, 0.1, 600)
    camera.position.set(26, 4.5, 17.5)
    camera.lookAt(0, 6, 17.5)
    camera.updateMatrixWorld(true)
    budget.refresh()
    budget.update(0, { camera, target: new Vector3(0, 6, 17.5), peelLevel: null, insideLevel: null })
    const positions = lit(budget).map((light) => light.position.toArray().map((value) => Math.round(value * 10) / 10))
    expect(positions).toContainEqual([-2.4, 8.7, 17.6])
  })
})
