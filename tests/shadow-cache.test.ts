import { describe, expect, it } from 'vitest'
import { DirectionalLight, Group, Object3D } from 'three'
import { ShadowCache, transformSignature } from '../packages/scene/src/shadow-cache'

function create() {
  const light = new DirectionalLight()
  const cache = new ShadowCache(light)
  // Stand-in for the render target three allocates on the first shadow pass.
  const draw = (enabled = true) => {
    const redrawn = cache.beforeRender(enabled)
    if (redrawn) {
      light.shadow.map = light.shadow.map ?? ({} as never)
      light.shadow.needsUpdate = false // three clears the flag after drawing
    }
    return redrawn
  }
  return { light, cache, draw }
}

describe('cached sun shadow', () => {
  it('switches the light to on-demand updates', () => {
    const { light } = create()
    expect(light.shadow.autoUpdate).toBe(false)
  })

  it('draws the first two frames, then only after an invalidation', () => {
    const { cache, draw } = create()
    expect([draw(), draw(), draw(), draw()]).toEqual([true, true, false, false])
    expect(cache.updates).toBe(2)
    cache.invalidate()
    cache.invalidate()
    expect([draw(), draw()]).toEqual([true, false])
    expect(cache.updates).toBe(3)
  })

  it('can ask for two consecutive redraws after a lighting change', () => {
    const { cache, draw } = create()
    draw(); draw()
    cache.invalidate(2)
    cache.invalidate()
    expect([draw(), draw(), draw()]).toEqual([true, true, false])
  })

  it('redraws whenever the map is missing, e.g. after a size change or a restored context', () => {
    const { light, draw } = create()
    draw(); draw()
    expect(draw()).toBe(false)
    light.shadow.map = null
    expect(draw()).toBe(true)
    expect(draw()).toBe(false)
  })

  it('does no work while shadows are off and redraws when they return', () => {
    const { light, cache, draw } = create()
    draw(); draw()
    const before = cache.updates
    expect([draw(false), draw(false)]).toEqual([false, false])
    expect(light.shadow.needsUpdate).toBe(false)
    expect(cache.updates).toBe(before)
    expect(draw(true)).toBe(true)
  })

  it('invalidates when the tracked fingerprint changes, and only then', () => {
    const { cache, draw } = create()
    cache.track(1)
    draw(); draw()
    cache.track(1)
    expect(draw()).toBe(false)
    cache.track(2)
    expect(draw()).toBe(true)
  })
})

describe('transform fingerprint', () => {
  function room() {
    const group = new Group()
    for (let index = 0; index < 5; index++) {
      const piece = new Group()
      piece.position.set(index * 3, 0, index)
      piece.add(new Object3D())
      group.add(piece)
    }
    return group
  }

  it('is stable while nothing changes', () => {
    const group = room()
    expect(transformSignature([group])).toBe(transformSignature([group]))
  })

  it('changes when a piece is moved, rotated, resized, mirrored, hidden, added, removed or rebuilt', () => {
    const group = room()
    const piece = group.children[2]!
    const edits: Array<() => void> = [
      () => { piece.position.x += 0.5 },                 // drag on the 6" grid
      () => { piece.position.y += 0.01 },                // raise
      () => { piece.rotation.y += Math.PI / 12 },        // rotate 15 degrees
      () => { piece.scale.z *= 1.1 },                    // resize
      () => { piece.scale.x *= -1 },                     // mirror flip
      () => { piece.visible = false },                   // delete a blueprint piece
      () => { group.add(new Group()) },                  // place from the catalog
      () => { group.remove(group.children[0]!) },        // remove a placed piece
      () => { piece.add(new Object3D()) },               // modular sofa gains a module
      () => {                                            // rebuilt in place with the same transform
        const twin = new Group()
        twin.position.copy(group.children[1]!.position)
        twin.add(new Object3D())
        group.children[1]!.removeFromParent()
        group.add(twin)
      },
      () => { group.visible = false },                   // layer toggle
    ]
    let previous = transformSignature([group])
    for (const edit of edits) {
      edit()
      const next = transformSignature([group])
      expect(next).not.toBe(previous)
      previous = next
    }
  })

  it('tells apart two pieces swapping places', () => {
    const group = room()
    const before = transformSignature([group])
    const [a, b] = [group.children[0]!, group.children[1]!]
    const hold = a.position.clone()
    a.position.copy(b.position)
    b.position.copy(hold)
    expect(transformSignature([group])).not.toBe(before)
  })
})
