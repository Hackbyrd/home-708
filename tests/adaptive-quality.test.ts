import { describe, expect, it } from 'vitest'
import { ADAPTIVE_QUALITY_DEFAULTS, AdaptiveQuality } from '../packages/scene/src/quality'

/** Feeds `seconds` of frames at a steady frame rate. */
function run(quality: AdaptiveQuality, fps: number, seconds: number) {
  const frames = Math.round(fps * seconds)
  for (let index = 0; index < frames; index++) quality.sample(1 / fps)
}

function create(preset: 'low' | 'balanced' | 'high' = 'balanced') {
  const changes: number[] = []
  const quality = new AdaptiveQuality((scale) => changes.push(scale), preset)
  return { quality, changes }
}

const { warmupSeconds, windowSeconds, settleSeconds, upgradeAfterSeconds } = ADAPTIVE_QUALITY_DEFAULTS

describe('adaptive resolution', () => {
  it('ignores the warm-up after load however slow the frames are', () => {
    const { quality, changes } = create()
    run(quality, 20, warmupSeconds - 0.2)
    expect(changes).toEqual([])
    expect(quality.getScale()).toBe(1)
  })

  it('holds at 60 fps: a display-capped frame rate is not a reason to change anything', () => {
    const { quality, changes } = create()
    run(quality, 60, 120)
    expect(changes).toEqual([])
  })

  it('does not react to a short dip', () => {
    const { quality, changes } = create()
    run(quality, 60, warmupSeconds + 2)
    run(quality, 30, windowSeconds) // one slow window only
    run(quality, 60, 20)
    expect(changes).toEqual([])
  })

  it('steps down once after sustained slow frames and keeps the step when it helped', () => {
    const { quality, changes } = create()
    run(quality, 60, warmupSeconds + 0.1)
    run(quality, 30, 2 * windowSeconds + 0.1)
    expect(changes).toEqual([0.9])
    // Fewer pixels restored the frame rate: the step is kept and nothing pumps.
    run(quality, 48, settleSeconds + 10)
    expect(changes).toEqual([0.9])
    expect(quality.getScale()).toBe(0.9)
  })

  it('takes a double step when the frame rate is below half the target', () => {
    const { quality, changes } = create()
    run(quality, 60, warmupSeconds + 0.1)
    run(quality, 20, 2 * windowSeconds + 0.2)
    expect(changes).toEqual([0.8])
  })

  it('gives the resolution back when lowering it bought no frame rate', () => {
    const { quality, changes } = create()
    run(quality, 60, warmupSeconds + 0.1)
    // CPU- or vsync-bound at 30 fps: resolution is not the bottleneck.
    run(quality, 30, 2 * windowSeconds + settleSeconds + windowSeconds + 0.3)
    expect(changes).toEqual([0.9, 1])
    // It then leaves the scale alone instead of walking down to the minimum.
    run(quality, 30, 30)
    expect(changes).toEqual([0.9, 1])
  })

  it('stops trying altogether after two step-downs that did not help', () => {
    const { quality, changes } = create()
    run(quality, 60, warmupSeconds + 0.1)
    run(quality, 30, 600)
    expect(changes).toEqual([0.9, 1, 0.9, 1])
    run(quality, 30, 3600)
    expect(changes).toEqual([0.9, 1, 0.9, 1])
  })

  it('steps back up only after a long healthy stretch, and waits twice as long after a failed attempt', () => {
    const { quality, changes } = create()
    run(quality, 60, warmupSeconds + 0.1)
    run(quality, 30, 2 * windowSeconds + 0.1)
    expect(changes).toEqual([0.9])
    run(quality, 60, upgradeAfterSeconds - 2)
    expect(changes).toEqual([0.9])
    run(quality, 60, 6)
    expect(changes).toEqual([0.9, 1])
    // Full resolution is too slow again: back down, and this time for longer.
    run(quality, 30, settleSeconds + 2 * windowSeconds + 0.2)
    expect(changes).toEqual([0.9, 1, 0.9])
    run(quality, 60, upgradeAfterSeconds + 8)
    expect(changes).toEqual([0.9, 1, 0.9])
    run(quality, 60, upgradeAfterSeconds + 8)
    expect(changes).toEqual([0.9, 1, 0.9, 1])
  })

  it('treats a long frame as a hitch or a hidden tab, not as load', () => {
    const { quality, changes } = create()
    run(quality, 60, warmupSeconds + 0.1)
    for (let index = 0; index < 30; index++) {
      quality.sample(4) // tab hidden, shader compile, debugger pause
      run(quality, 60, 1)
    }
    expect(changes).toEqual([])
    // Slow frames inside the grace period after a stall are ignored too.
    quality.sample(1)
    run(quality, 20, ADAPTIVE_QUALITY_DEFAULTS.graceSeconds - 0.2)
    expect(changes).toEqual([])
  })

  it('pause() discards the window in progress', () => {
    const { quality, changes } = create()
    run(quality, 60, warmupSeconds + 0.1)
    run(quality, 30, windowSeconds + 1)
    quality.pause(5)
    run(quality, 30, 5 + windowSeconds + 0.2) // one slow window after the pause: not enough
    expect(changes).toEqual([])
  })

  it('restarts at full resolution with a fresh warm-up on a preset change, reporting only real changes', () => {
    const { quality, changes } = create()
    quality.setPreset('high')
    expect(changes).toEqual([])
    run(quality, 60, warmupSeconds + 0.1)
    run(quality, 30, 2 * windowSeconds + 0.1)
    expect(changes).toEqual([0.9])
    quality.setPreset('balanced')
    expect(changes).toEqual([0.9, 1])
    run(quality, 20, warmupSeconds - 0.2)
    expect(changes).toEqual([0.9, 1])
  })

  it('never steps below the floor the display makes useful', () => {
    const { quality, changes } = create()
    quality.setMinScale(0.85)
    run(quality, 60, warmupSeconds + 0.1)
    run(quality, 30, 2 * windowSeconds + 0.1)
    expect(changes).toEqual([0.9])
    // The step helped (30 -> 36 fps) but it is still slow: one more, clamped to the floor.
    run(quality, 36, settleSeconds + 2 * windowSeconds + 0.2)
    expect(changes).toEqual([0.9, 0.85])
    // Still slow at the floor (39 fps): there is nowhere left to go.
    run(quality, 39, 120)
    expect(changes).toEqual([0.9, 0.85])
    // A floor of 1 means scaling cannot change the picture: never touch it.
    const fixed = create('high')
    fixed.quality.setMinScale(1)
    run(fixed.quality, 20, 120)
    expect(fixed.changes).toEqual([])
  })

  it('measures real time: deltas are not clamped before they are counted', () => {
    const { quality, changes } = create()
    run(quality, 60, warmupSeconds + 0.1)
    // 10 fps frames (0.1 s each) must read as 10 fps, not as the old 0.05 s clamp's 20 fps.
    run(quality, 10, 2 * windowSeconds + 0.2)
    expect(changes).toEqual([0.8])
  })

  it('stops retrying a higher resolution the machine cannot hold, until the load can have changed', () => {
    // A borderline machine: 39 fps at full resolution, 48 fps one step down.
    const changes: number[] = []
    let scale = 1
    const quality = new AdaptiveQuality((next) => { scale = next; changes.push(next) }, 'balanced')
    const simulate = (seconds: number) => {
      for (let time = 0; time < seconds;) {
        const delta = 1 / (scale >= 1 ? 39 : 48)
        quality.sample(delta)
        time += delta
      }
    }
    simulate(30 * 60)
    const { maxFailedUpgrades } = ADAPTIVE_QUALITY_DEFAULTS
    // One step down, then each failed attempt is an up and a down.
    expect(changes).toHaveLength(1 + 2 * maxFailedUpgrades)
    expect(scale).toBe(0.9)
    const settled = changes.length
    simulate(30 * 60)
    expect(changes).toHaveLength(settled)

    // A resize or a returning tab allows another round.
    quality.allowUpgrades()
    simulate(60)
    expect(changes.length).toBeGreaterThan(settled)
  })
})
