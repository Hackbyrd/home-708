import { describe, expect, it } from 'vitest'
import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  CustomBlending,
  MeshPhysicalMaterial,
  NormalBlending,
  OrthographicCamera,
  PerspectiveCamera,
  SRGBColorSpace,
  Scene,
  SrcAlphaFactor,
  ZeroFactor,
  type Object3D,
  type WebGLRenderTarget,
  type WebGLRenderer,
} from 'three'
import { createProductionPipeline } from '../packages/scene/src/pbr'
import { PostPipeline } from '../packages/scene/src/post/pipeline'
import {
  BLOOM_SETTINGS,
  MSAA_FULL_SAMPLE_PIXELS,
  bloomLevelWeight,
  bloomSizes,
  estimateLegacyPostMemory,
  estimatePostMemory,
  halfSize,
  pixelSize,
  resolvePostTier,
  resolveSampleCount,
} from '../packages/scene/src/post/tiers'

/** Records what a frame asks of the renderer; no GPU involved. */
function fakeRenderer(antialias = true) {
  const draws: Array<{ object: Object3D; target: WebGLRenderTarget | null }> = []
  const targets = new Set<WebGLRenderTarget>()
  const disposed = new Set<WebGLRenderTarget>()
  let current: WebGLRenderTarget | null = null
  const renderer = {
    autoClear: true,
    toneMapping: ACESFilmicToneMapping,
    toneMappingExposure: 0.78,
    outputColorSpace: SRGBColorSpace,
    capabilities: { reversedDepthBuffer: false },
    domElement: { width: 800, height: 600 },
    getContext: () => ({ getContextAttributes: () => ({ antialias }) }),
    getRenderTarget: () => current,
    setRenderTarget(target: WebGLRenderTarget | null) {
      current = target
      if (target && !targets.has(target)) {
        targets.add(target)
        target.addEventListener('dispose', () => disposed.add(target))
      }
    },
    render(object: Object3D) {
      draws.push({ object, target: current })
    },
  }
  return { renderer: renderer as unknown as WebGLRenderer, state: renderer, draws, targets, disposed }
}

const scene = new Scene()
const camera = new PerspectiveCamera(46, 16 / 9, 0.1, 600)

describe('post-processing tiers', () => {
  it('renders Smooth directly and gives the other presets a post chain', () => {
    expect(resolvePostTier('low', false)).toBeNull()
    expect(resolvePostTier('low', true)).toBeNull()
    // Desktops keep the look they had: FXAA and bloom, occlusion on Detailed only.
    for (const preset of ['balanced', 'high'] as const) {
      const desktop = resolvePostTier(preset, false)!
      expect(desktop.samples).toBe(0)
      expect(desktop.fxaa).toBe(true)
      expect(desktop.bloom.radii).toEqual([6, 10, 14, 18, 22])
    }
    expect(resolvePostTier('balanced', false)!.ao).toBeNull()
    expect(resolvePostTier('high', false)!.ao!.taps).toBe(16)
    expect(resolvePostTier('high', false)!.bloom.strength).toBeGreaterThan(resolvePostTier('balanced', false)!.bloom.strength)
  })

  it('weights the bloom levels as UnrealBloomPass does at radius 0.3 and threshold 1.05', () => {
    expect(BLOOM_SETTINGS.threshold).toBe(1.05)
    const weights = [0, 1, 2, 3, 4].map((level) => bloomLevelWeight(level))
    // 3 * mix(factor, 1.2 - factor, 0.3) for factors 1, 0.8, 0.6, 0.4, 0.2.
    const expected = [2.28, 2.04, 1.8, 1.56, 1.32]
    weights.forEach((weight, level) => expect(weight).toBeCloseTo(expected[level]!, 6))
    expect(bloomLevelWeight(5)).toBeCloseTo(3 * 1.2 * 0.3, 6)
  })

  it('never multisamples on constrained devices and falls back to FXAA', () => {
    for (const preset of ['balanced', 'high'] as const) {
      const tier = resolvePostTier(preset, true)!
      expect(tier.samples).toBe(0)
      expect(tier.fxaa).toBe(true)
      expect(resolveSampleCount(tier, 4000, 3000)).toBe(0)
    }
    expect(resolvePostTier('balanced', true)!.ao).toBeNull()
  })

  it('drops a multisampled tier to two samples on very large frames', () => {
    const tier = { ...resolvePostTier('high', false)!, samples: 4, fxaa: false }
    expect(resolveSampleCount(tier, 1600, 900)).toBe(4)
    expect(resolveSampleCount(tier, 2560, 1440)).toBe(4)
    expect(resolveSampleCount(tier, 3840, 2160)).toBe(2)
    expect(3840 * 2160).toBeGreaterThan(MSAA_FULL_SAMPLE_PIXELS)
  })

  it('sizes targets like the drawing buffer and its reductions', () => {
    expect(pixelSize(1600, 900, 1)).toEqual([1600, 900])
    expect(pixelSize(390, 664, 1.5)).toEqual([585, 996])
    expect(pixelSize(1001, 601, 1.25)).toEqual([1251, 751])
    expect(pixelSize(0, 0, 0)).toEqual([1, 1])
    expect(halfSize(1601, 901)).toEqual([801, 451])
    // Rounded as UnrealBloomPass rounds, so the levels land on the same texels.
    expect(bloomSizes({ strength: 0.06, divisor: 2, radii: [3, 5, 7] }, 1600, 900)).toEqual([[800, 450], [400, 225], [200, 113]])
    expect(bloomSizes({ strength: 0.06, divisor: 4, radii: [2, 3, 4] }, 585, 996)).toEqual([[146, 249], [73, 125], [37, 63]])
    // Tiny frames bottom out at one texel instead of producing empty targets.
    expect(bloomSizes({ strength: 0.06, divisor: 4, radii: [2, 3, 4, 5] }, 8, 8)).toEqual([[2, 2], [1, 1], [1, 1], [1, 1]])
  })

  it('uses less render-target memory on constrained devices than the chain it replaced', () => {
    const frames: Array<[number, number]> = [[585, 996], [1179, 664], [1152, 1536], [2048, 1536], [1920, 1080]]
    for (const [width, height] of frames) {
      for (const preset of ['balanced', 'high'] as const) {
        const now = estimatePostMemory(resolvePostTier(preset, true), width, height)
        const before = estimateLegacyPostMemory(preset, width, height)
        expect(now).toBeLessThan(before * 0.75)
      }
    }
    expect(estimatePostMemory(null, 1920, 1080)).toBe(0)
  })
})

describe('post pipeline frame', () => {
  it.each([
    ['balanced', false],
    ['high', false],
    ['balanced', true],
    ['high', true],
  ] as const)('renders the scene exactly once (%s, constrained=%s)', (preset, constrained) => {
    const { renderer, state, draws } = fakeRenderer()
    const post = new PostPipeline(resolvePostTier(preset, constrained)!)
    post.setSize(1600, 900)
    post.render(renderer, scene, camera)
    expect(draws.filter((draw) => draw.object === scene)).toHaveLength(1)
    // The scene goes to an offscreen target; the last pass lands on the canvas.
    expect(draws[0]!.object).toBe(scene)
    expect(draws[0]!.target).not.toBeNull()
    expect(draws[0]!.target!.samples).toBe(0)
    // Scene, occlusion (3 passes, Detailed only), bright pass, two blurs for
    // each of five bloom levels, composite, FXAA.
    expect(draws).toHaveLength(1 + (preset === 'high' ? 3 : 0) + 1 + 10 + 2)
    expect(draws.at(-1)!.target).toBeNull()
    expect(state.autoClear).toBe(true)
    expect(state.getRenderTarget()).toBeNull()
    post.dispose()
  })

  it('reads depth from the scene target instead of rendering normals', () => {
    const { renderer, draws } = fakeRenderer()
    const post = new PostPipeline(resolvePostTier('high', false)!)
    post.setSize(1600, 900)
    post.render(renderer, scene, camera)
    const sceneTarget = draws[0]!.target!
    expect(sceneTarget.depthTexture).not.toBeNull()
    expect([sceneTarget.width, sceneTarget.height]).toEqual([1600, 900])
    // Occlusion targets are half size; the first bloom level is half size on desktops.
    // (The last two draws are the composite and FXAA at full size.)
    const passes = draws.slice(1, -2)
    const sizes = passes.map((draw) => `${draw.target!.width}x${draw.target!.height}`)
    expect(sizes.slice(0, 3)).toEqual(['800x450', '800x450', '800x450'])
    expect(Math.max(...passes.map((draw) => draw.target!.width))).toBe(800)
    post.dispose()
  })

  it('skips ambient occlusion for cameras it cannot reconstruct depth for', () => {
    const { renderer, draws } = fakeRenderer()
    const post = new PostPipeline(resolvePostTier('high', false)!)
    post.setSize(1600, 900)
    post.render(renderer, scene, camera)
    const withAo = draws.length
    draws.length = 0
    post.render(renderer, scene, new OrthographicCamera())
    expect(draws.length).toBe(withAo - 3)
    expect(draws[0]!.target!.depthTexture).toBeNull()
    post.dispose()
  })

  it('has glass clear the occlusion mask while the scene is drawn, and only then', () => {
    const glass = new MeshPhysicalMaterial({ transparent: true, opacity: 0.5 })
    const additive = new MeshPhysicalMaterial({ transparent: true, blending: AdditiveBlending })
    const seen: Array<{ blending: number; alpha: number | null }> = []
    const { renderer, state } = fakeRenderer()
    const render = state.render.bind(state)
    state.render = (object: Object3D) => {
      if (object === scene) seen.push({ blending: glass.blending, alpha: glass.blendDstAlpha })
      render(object)
    }
    const post = new PostPipeline(resolvePostTier('high', false)!)
    post.setOcclusionMask([glass, additive])
    post.setSize(1600, 900)
    post.render(renderer, scene, camera)
    // Colour blends as before; alpha is zeroed where the pane is drawn.
    expect(seen).toEqual([{ blending: CustomBlending, alpha: ZeroFactor }])
    expect(glass.blendSrc).toBe(SrcAlphaFactor)
    expect(glass.blending).toBe(NormalBlending)
    expect(glass.blendDstAlpha).toBeNull()
    // A material with its own blending is left alone.
    expect(additive.blending).toBe(AdditiveBlending)

    // Without ambient occlusion nothing reads the mask, so nothing writes it:
    // Balanced, and Smooth, draw glass exactly as authored.
    seen.length = 0
    post.setTier(resolvePostTier('balanced', false)!)
    post.render(renderer, scene, camera)
    expect(seen).toEqual([{ blending: NormalBlending, alpha: null }])
    post.dispose()
  })

  it('skips the bloom passes when the strength is zero', () => {
    const { renderer, draws } = fakeRenderer()
    const post = new PostPipeline(resolvePostTier('balanced', true)!)
    post.setSize(585, 996)
    post.render(renderer, scene, camera)
    const withBloom = draws.length
    draws.length = 0
    post.setBloomScale(0)
    post.render(renderer, scene, camera)
    // Constrained Balanced without bloom: scene, composite, FXAA.
    expect(draws.length).toBe(3)
    expect(withBloom).toBeGreaterThan(3)
    post.dispose()
  })

  it('keeps its targets across frames and resizes, and frees every one on dispose', () => {
    const { renderer, targets, disposed } = fakeRenderer()
    const post = new PostPipeline(resolvePostTier('high', false)!)
    post.setSize(1600, 900)
    post.render(renderer, scene, camera)
    const allocated = targets.size
    for (let frame = 0; frame < 3; frame++) {
      post.setSize(1600, 900)
      post.render(renderer, scene, camera)
    }
    expect(targets.size).toBe(allocated)
    expect(disposed.size).toBe(0)

    // A real size change re-fits the same target objects rather than leaking new ones.
    post.setSize(1440, 810)
    post.render(renderer, scene, camera)
    expect(targets.size).toBe(allocated)
    for (const target of targets) expect(target.width).toBeLessThanOrEqual(1440)

    // Switching tier back and forth does not accumulate targets either.
    disposed.clear()
    for (let cycle = 0; cycle < 4; cycle++) {
      post.setTier(resolvePostTier('balanced', false)!)
      post.render(renderer, scene, camera)
      post.setTier(resolvePostTier('high', false)!)
      post.render(renderer, scene, camera)
    }
    const live = [...targets].filter((target) => !disposed.has(target))
    expect(live.length).toBe(allocated)

    post.dispose()
    for (const target of targets) expect(disposed.has(target)).toBe(true)
  })
})

describe('production pipeline', () => {
  it('renders Smooth straight to the canvas without allocating anything', () => {
    const { renderer, draws, targets } = fakeRenderer()
    const pipeline = createProductionPipeline('low', { constrained: false })
    pipeline.resize(1600, 900, 1)
    pipeline.render({ renderer, scene, camera, deltaSeconds: 0 })
    expect(draws).toEqual([{ object: scene, target: null }])
    expect(targets.size).toBe(0)
    pipeline.dispose()
  })

  it('follows resize() for its frame size and frees the chain when switching to Smooth', () => {
    const { renderer, draws, targets, disposed } = fakeRenderer()
    const pipeline = createProductionPipeline('balanced', { constrained: false })
    pipeline.resize(1000, 500, 1.5)
    pipeline.render({ renderer, scene, camera, deltaSeconds: 0 })
    expect([draws[0]!.target!.width, draws[0]!.target!.height]).toEqual([1500, 750])
    pipeline.setQuality('high')
    pipeline.render({ renderer, scene, camera, deltaSeconds: 0 })
    pipeline.setQuality('low')
    expect(disposed.size).toBe(targets.size)
    draws.length = 0
    pipeline.render({ renderer, scene, camera, deltaSeconds: 0 })
    expect(draws).toEqual([{ object: scene, target: null }])
    pipeline.dispose()
  })

  it('treats a canvas created without antialiasing as a constrained device', () => {
    const { renderer, draws } = fakeRenderer(false)
    const pipeline = createProductionPipeline('high')
    pipeline.render({ renderer, scene, camera, deltaSeconds: 0 })
    expect(draws[0]!.target!.samples).toBe(0)
    expect([draws[0]!.target!.width, draws[0]!.target!.height]).toEqual([800, 600])
    pipeline.dispose()

    const explicit = fakeRenderer(false)
    const desktop = createProductionPipeline('high', { constrained: false })
    desktop.render({ renderer: explicit.renderer, scene, camera, deltaSeconds: 0 })
    // A desktop gets the full-size bloom chain; a constrained device starts at a quarter.
    expect(explicit.draws[4]!.target!.width).toBe(400)
    expect(draws[4]!.target!.width).toBe(200)
    desktop.dispose()
  })
})
