import {
  ACESFilmicToneMapping,
  AddEquation,
  AgXToneMapping,
  BufferGeometry,
  CineonToneMapping,
  ColorManagement,
  CustomBlending,
  CustomToneMapping,
  DepthTexture,
  Float32BufferAttribute,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  LinearToneMapping,
  Mesh,
  NearestFilter,
  NeutralToneMapping,
  NoBlending,
  NormalBlending,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  RawShaderMaterial,
  ReinhardToneMapping,
  SRGBTransfer,
  ShaderMaterial,
  SrcAlphaFactor,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  Vector4,
  WebGLRenderTarget,
  ZeroFactor,
  type Camera,
  type Material,
  type PerspectiveCamera,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import {
  AO_BLUR_FRAGMENT,
  AO_FRAGMENT,
  BLOOM_BLUR_FRAGMENT,
  BLOOM_PREFILTER_FRAGMENT,
  COMPOSITE_FRAGMENT,
  FULLSCREEN_VERTEX,
  FULLSCREEN_VERTEX_LEGACY,
} from './shaders.js';
import {
  AO_SETTINGS,
  BLOOM_SETTINGS,
  bloomLevelWeight,
  bloomSizes,
  halfSize,
  resolveSampleCount,
  type AoTier,
  type PostTier,
} from './tiers.js';

const TONE_MAPPING_DEFINES: Record<number, string> = {
  [LinearToneMapping]: 'LINEAR_TONE_MAPPING',
  [ReinhardToneMapping]: 'REINHARD_TONE_MAPPING',
  [CineonToneMapping]: 'CINEON_TONE_MAPPING',
  [ACESFilmicToneMapping]: 'ACES_FILMIC_TONE_MAPPING',
  [AgXToneMapping]: 'AGX_TONE_MAPPING',
  [NeutralToneMapping]: 'NEUTRAL_TONE_MAPPING',
  [CustomToneMapping]: 'CUSTOM_TONE_MAPPING',
};

/** Bloom below this strength is invisible after tone mapping; its passes are skipped. */
const BLOOM_EPSILON = 1e-3;

type Uniforms = Record<string, { value: unknown }>;

function passMaterial(name: string, fragmentShader: string, uniforms: Uniforms): RawShaderMaterial {
  return new RawShaderMaterial({
    name,
    glslVersion: GLSL3,
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader,
    uniforms,
    blending: NoBlending,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
}

function colourTarget(type: typeof HalfFloatType | typeof UnsignedByteType, filter: typeof LinearFilter | typeof NearestFilter): WebGLRenderTarget {
  const target = new WebGLRenderTarget(1, 1, {
    type,
    minFilter: filter,
    magFilter: filter,
    depthBuffer: false,
    generateMipmaps: false,
  });
  target.texture.name = 'post';
  return target;
}

/** Keeps a target at the requested size; three re-allocates only on a real change. */
function fit(target: WebGLRenderTarget, width: number, height: number): void {
  if (target.width !== width || target.height !== height) target.setSize(width, height);
}

/**
 * Post-processing for the composer presets: the scene is rendered once into a
 * (multisampled) HDR target and everything else is a handful of screen-space
 * passes over that image and its depth buffer.
 *
 *   scene -> [ambient occlusion, half size] -> bloom (bright pass and five
 *            blurred levels from half or quarter size down)
 *         -> composite + tone mapping -> [FXAA when not multisampled] -> canvas
 */
export class PostPipeline {
  private tier: PostTier;
  private bloomScale = 1;
  private occlusionMask: readonly Material[] = [];
  private readonly size = new Vector2(1, 1);

  private sceneTarget: WebGLRenderTarget | null = null;
  private sceneSamples = -1;
  private sceneDepth = false;
  private aoTargets: [WebGLRenderTarget, WebGLRenderTarget] | null = null;
  /** Bright pass, then a horizontal and a vertical blur target per level. */
  private bloomBright: WebGLRenderTarget | null = null;
  private bloomLevels: Array<[WebGLRenderTarget, WebGLRenderTarget]> = [];
  private readonly bloomTextures: Texture[] = [];
  private readonly bloomWeights: number[] = [];
  private outputTarget: WebGLRenderTarget | null = null;

  private readonly triangle = new BufferGeometry();
  private readonly quad: Mesh;
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  private readonly aoMaterial: RawShaderMaterial;
  private readonly aoBlurMaterial: RawShaderMaterial;
  private readonly prefilterMaterial: RawShaderMaterial;
  /** One blur material per kernel radius in use. */
  private readonly blurMaterials = new Map<number, RawShaderMaterial>();
  private readonly compositeMaterial: RawShaderMaterial;
  private readonly fxaaMaterial: ShaderMaterial;
  private compositeToneMapping = -1;
  private compositeColorSpace = '';
  private compositeAo = false;
  private compositeBloom = 0;

  constructor(tier: PostTier) {
    this.tier = tier;
    this.triangle.setAttribute('position', new Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
    this.triangle.setAttribute('uv', new Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));

    this.aoMaterial = passMaterial('PostAmbientOcclusion', AO_FRAGMENT, {
      tDepth: { value: null },
      uNearFar: { value: new Vector2(0.1, 600) },
      uProjection: { value: new Vector4(1, 1, 0, 0) },
      uAo: { value: new Vector4(AO_SETTINGS.radius, AO_SETTINGS.intensity, AO_SETTINGS.bias, AO_SETTINGS.minimum) },
      uScreen: { value: new Vector4(1, 1, AO_SETTINGS.fadeStart, AO_SETTINGS.fadeEnd) },
    });
    this.aoBlurMaterial = passMaterial('PostAmbientOcclusionBlur', AO_BLUR_FRAGMENT, {
      tAo: { value: null },
      uDirection: { value: new Vector2(1, 0) },
    });
    this.prefilterMaterial = passMaterial('PostBloomPrefilter', BLOOM_PREFILTER_FRAGMENT, {
      tColor: { value: null },
      uOffset: { value: new Vector2() },
      uCurve: { value: new Vector2(BLOOM_SETTINGS.threshold, BLOOM_SETTINGS.smoothWidth) },
    });
    this.compositeMaterial = passMaterial('PostComposite', COMPOSITE_FRAGMENT, {
      tColor: { value: null },
      tBloom: { value: this.bloomTextures },
      tAo: { value: null },
      tDepth: { value: null },
      uNearFar: { value: new Vector2(0.1, 600) },
      uBloomWeights: { value: this.bloomWeights },
      toneMappingExposure: { value: 1 },
    });
    this.fxaaMaterial = new ShaderMaterial({
      name: 'PostFXAA',
      vertexShader: FULLSCREEN_VERTEX_LEGACY,
      fragmentShader: FXAAShader.fragmentShader,
      uniforms: {
        tDiffuse: { value: null },
        resolution: { value: new Vector2(1, 1) },
      },
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this.quad = new Mesh(this.triangle, this.compositeMaterial);
    this.quad.frustumCulled = false;
  }

  setTier(tier: PostTier): void {
    this.tier = tier;
  }

  /** Scales the tier's bloom strength; 0 skips the bloom passes altogether. */
  setBloomScale(scale: number): void {
    this.bloomScale = Math.max(0, scale);
  }

  /**
   * Glass and other see-through materials that write no depth. While the
   * scene is drawn for ambient occlusion they blend their colour as usual but
   * clear the target's alpha, which the composite reads as "no occlusion
   * here": otherwise the occlusion of the room behind a pane is stamped onto
   * the pane. Only materials with ordinary blending are accepted.
   */
  setOcclusionMask(materials: readonly Material[]): void {
    this.occlusionMask = materials.filter((material) => material.blending === NormalBlending && !material.premultipliedAlpha);
  }

  /** Frame size in device pixels. Targets are re-fitted on the next render. */
  setSize(width: number, height: number): void {
    this.size.set(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)));
  }

  render(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    const { tier } = this;
    const width = this.size.x;
    const height = this.size.y;
    // Occlusion needs a standard perspective depth buffer to rebuild positions.
    const ao = (camera as PerspectiveCamera).isPerspectiveCamera === true
      && renderer.capabilities.reversedDepthBuffer !== true ? tier.ao : null;
    const bloomStrength = tier.bloom.strength * this.bloomScale;
    const bloom = bloomStrength > BLOOM_EPSILON;
    const samples = resolveSampleCount(tier, width, height);
    const fxaa = tier.fxaa && samples === 0;

    const sceneTarget = this.fitSceneTarget(width, height, samples, ao !== null);
    const outputBuffer = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;

    // The one and only scene render of the frame.
    renderer.setRenderTarget(sceneTarget);
    const masked = ao ? this.occlusionMask : [];
    // Blending is render state, not part of a shader: switching it costs nothing.
    for (const material of masked) {
      material.blending = CustomBlending;
      material.blendEquation = AddEquation;
      material.blendSrc = SrcAlphaFactor;
      material.blendDst = OneMinusSrcAlphaFactor;
      material.blendEquationAlpha = AddEquation;
      material.blendSrcAlpha = ZeroFactor;
      material.blendDstAlpha = ZeroFactor;
    }
    try {
      renderer.render(scene, camera);
    } finally {
      for (const material of masked) {
        material.blending = NormalBlending;
        material.blendSrcAlpha = null;
        material.blendDstAlpha = null;
        material.blendEquationAlpha = null;
      }
    }

    // Every pass below covers its whole target, so nothing needs clearing.
    renderer.autoClear = false;
    try {
      let aoTexture: Texture | null = null;
      if (ao) {
        aoTexture = this.renderAo(renderer, camera as PerspectiveCamera, sceneTarget, ao);
      } else if (this.aoTargets) {
        for (const target of this.aoTargets) target.dispose();
        this.aoTargets = null;
      }

      let bloomLevels = 0;
      if (bloom) {
        bloomLevels = this.renderBloom(renderer, sceneTarget, bloomStrength);
      } else {
        this.disposeBloom();
      }

      const composite = this.compositeMaterial;
      const uniforms = composite.uniforms;
      uniforms.tColor!.value = sceneTarget.texture;
      uniforms.tAo!.value = aoTexture;
      uniforms.tDepth!.value = aoTexture ? sceneTarget.depthTexture : null;
      (uniforms.uNearFar!.value as Vector2).copy(this.aoMaterial.uniforms.uNearFar!.value as Vector2);
      uniforms.toneMappingExposure!.value = renderer.toneMappingExposure;
      this.updateCompositeDefines(renderer, aoTexture !== null, bloomLevels);

      if (fxaa) {
        // Tone-mapped colour goes through one 8-bit target so FXAA sees display values.
        const output = this.outputTarget ??= colourTarget(UnsignedByteType, LinearFilter);
        fit(output, width, height);
        this.draw(renderer, composite, output);
        this.fxaaMaterial.uniforms.tDiffuse!.value = output.texture;
        (this.fxaaMaterial.uniforms.resolution!.value as Vector2).set(1 / width, 1 / height);
        this.draw(renderer, this.fxaaMaterial, outputBuffer);
      } else {
        this.outputTarget?.dispose();
        this.outputTarget = null;
        this.draw(renderer, composite, outputBuffer);
      }
    } finally {
      renderer.setRenderTarget(outputBuffer);
      renderer.autoClear = autoClear;
    }
  }

  dispose(): void {
    this.sceneTarget?.dispose();
    this.sceneTarget = null;
    for (const target of this.aoTargets ?? []) target.dispose();
    this.aoTargets = null;
    this.disposeBloom();
    this.outputTarget?.dispose();
    this.outputTarget = null;
    for (const material of [
      this.aoMaterial,
      this.aoBlurMaterial,
      this.prefilterMaterial,
      ...this.blurMaterials.values(),
      this.compositeMaterial,
      this.fxaaMaterial,
    ]) material.dispose();
    this.blurMaterials.clear();
    this.triangle.dispose();
  }

  private disposeBloom(): void {
    this.bloomBright?.dispose();
    this.bloomBright = null;
    for (const pair of this.bloomLevels.splice(0)) for (const target of pair) target.dispose();
    this.bloomTextures.length = 0;
    this.bloomWeights.length = 0;
  }

  private draw(renderer: WebGLRenderer, material: RawShaderMaterial | ShaderMaterial, target: WebGLRenderTarget | null): void {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.quad, this.quadCamera);
  }

  private fitSceneTarget(width: number, height: number, samples: number, depth: boolean): WebGLRenderTarget {
    if (this.sceneTarget && (this.sceneSamples !== samples || this.sceneDepth !== depth)) {
      this.sceneTarget.dispose();
      this.sceneTarget = null;
    }
    if (!this.sceneTarget) {
      const target = new WebGLRenderTarget(width, height, {
        type: HalfFloatType,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        generateMipmaps: false,
        depthBuffer: true,
        samples,
        // Depth is only resolved out of the multisampled buffer when a pass reads it.
        resolveDepthBuffer: depth,
      });
      target.texture.name = 'post.scene';
      if (depth) {
        const depthTexture = new DepthTexture(width, height, UnsignedIntType);
        depthTexture.minFilter = NearestFilter;
        depthTexture.magFilter = NearestFilter;
        depthTexture.name = 'post.depth';
        target.depthTexture = depthTexture;
      }
      this.sceneTarget = target;
      this.sceneSamples = samples;
      this.sceneDepth = depth;
    }
    fit(this.sceneTarget, width, height);
    return this.sceneTarget;
  }

  private renderAo(
    renderer: WebGLRenderer,
    camera: PerspectiveCamera,
    sceneTarget: WebGLRenderTarget,
    { taps, turns, blurRadius }: AoTier,
  ): Texture {
    const targets = this.aoTargets ??= [
      colourTarget(UnsignedByteType, NearestFilter),
      colourTarget(UnsignedByteType, NearestFilter),
    ];
    const [width, height] = halfSize(sceneTarget.width, sceneTarget.height);
    for (const target of targets) fit(target, width, height);

    const material = this.aoMaterial;
    if (material.defines?.AO_TAPS !== taps || material.defines?.AO_TURNS !== turns) {
      material.defines = { AO_TAPS: taps, AO_TURNS: turns };
      material.needsUpdate = true;
    }
    const projection = camera.projectionMatrix.elements;
    const uniforms = material.uniforms;
    uniforms.tDepth!.value = sceneTarget.depthTexture;
    (uniforms.uNearFar!.value as Vector2).set(camera.near, camera.far);
    (uniforms.uProjection!.value as Vector4).set(1 / projection[0]!, 1 / projection[5]!, projection[8]!, projection[9]!);
    const screen = uniforms.uScreen!.value as Vector4;
    screen.x = sceneTarget.height * 0.5 * projection[5]!;
    screen.y = sceneTarget.height * AO_SETTINGS.maxScreenRadius;
    this.draw(renderer, material, targets[0]);

    const blur = this.aoBlurMaterial;
    if (blur.defines?.AO_BLUR_RADIUS !== blurRadius) {
      blur.defines = { AO_BLUR_RADIUS: blurRadius };
      blur.needsUpdate = true;
    }
    const direction = blur.uniforms.uDirection!.value as Vector2;
    blur.uniforms.tAo!.value = targets[0].texture;
    direction.set(1, 0);
    this.draw(renderer, blur, targets[1]);
    blur.uniforms.tAo!.value = targets[1].texture;
    direction.set(0, 1);
    this.draw(renderer, blur, targets[0]);
    return targets[0].texture;
  }

  /**
   * Bright pass and one separable blur per level, each level reading the one
   * before it. Fills the composite's texture and weight lists and returns the
   * number of levels.
   */
  private renderBloom(renderer: WebGLRenderer, sceneTarget: WebGLRenderTarget, strength: number): number {
    const { bloom } = this.tier;
    const sizes = bloomSizes(bloom, sceneTarget.width, sceneTarget.height);
    const levels = this.bloomLevels;
    while (levels.length > sizes.length) for (const target of levels.pop()!) target.dispose();
    while (levels.length < sizes.length) {
      levels.push([colourTarget(HalfFloatType, LinearFilter), colourTarget(HalfFloatType, LinearFilter)]);
    }
    const bright = this.bloomBright ??= colourTarget(HalfFloatType, LinearFilter);
    fit(bright, sizes[0]![0], sizes[0]![1]);

    // At half size one bilinear tap averages the 2x2 block; at quarter size
    // four of them cover the 4x4 block.
    const prefilter = this.prefilterMaterial.uniforms;
    const offset = bloom.divisor === 2 ? 0 : bloom.divisor / 4;
    prefilter.tColor!.value = sceneTarget.texture;
    (prefilter.uOffset!.value as Vector2).set(offset / sceneTarget.width, offset / sceneTarget.height);
    this.draw(renderer, this.prefilterMaterial, bright);

    let source = bright;
    this.bloomTextures.length = 0;
    this.bloomWeights.length = 0;
    sizes.forEach(([width, height], level) => {
      const [horizontal, vertical] = levels[level]!;
      fit(horizontal, width, height);
      fit(vertical, width, height);
      const material = this.blurMaterial(bloom.radii[level]!);
      const step = material.uniforms.uStep!.value as Vector2;
      material.uniforms.tColor!.value = source.texture;
      step.set(1 / width, 0);
      this.draw(renderer, material, horizontal);
      material.uniforms.tColor!.value = horizontal.texture;
      step.set(0, 1 / height);
      this.draw(renderer, material, vertical);
      source = vertical;
      this.bloomTextures.push(vertical.texture);
      this.bloomWeights.push(strength * bloomLevelWeight(level));
    });
    return sizes.length;
  }

  private blurMaterial(radius: number): RawShaderMaterial {
    let material = this.blurMaterials.get(radius);
    if (!material) {
      const sigma = radius / 3;
      const weights: number[] = [];
      for (let i = 0; i < radius; i++) weights.push(0.39894 * Math.exp(-0.5 * i * i / (sigma * sigma)) / sigma);
      material = passMaterial('PostBloomBlur', BLOOM_BLUR_FRAGMENT, {
        tColor: { value: null },
        uStep: { value: new Vector2() },
        uWeights: { value: weights },
      });
      material.defines = { BLOOM_RADIUS: radius };
      this.blurMaterials.set(radius, material);
    }
    return material;
  }

  /** Mirrors OutputPass: follow the renderer's tone mapping and output transfer. */
  private updateCompositeDefines(renderer: WebGLRenderer, ao: boolean, bloom: number): void {
    if (
      this.compositeToneMapping === renderer.toneMapping
      && this.compositeColorSpace === renderer.outputColorSpace
      && this.compositeAo === ao
      && this.compositeBloom === bloom
    ) return;
    this.compositeToneMapping = renderer.toneMapping;
    this.compositeColorSpace = renderer.outputColorSpace;
    this.compositeAo = ao;
    this.compositeBloom = bloom;
    const defines: Record<string, string> = {};
    if (ColorManagement.getTransfer(renderer.outputColorSpace) === SRGBTransfer) defines.SRGB_TRANSFER = '';
    const toneMapping = TONE_MAPPING_DEFINES[renderer.toneMapping];
    if (toneMapping) defines[toneMapping] = '';
    if (ao) defines.USE_AO = '';
    if (bloom > 0) {
      defines.USE_BLOOM = '';
      defines.BLOOM_LEVELS = String(bloom);
    }
    this.compositeMaterial.defines = defines;
    this.compositeMaterial.needsUpdate = true;
  }
}
