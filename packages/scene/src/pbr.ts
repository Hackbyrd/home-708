import {
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NormalBlending,
  PMREMGenerator,
  type Material,
  type Object3D,
  type WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PostPipeline } from './post/pipeline.js';
import { pixelSize, resolvePostTier } from './post/tiers.js';
import type { PbrHook, QualityPreset, RenderPipeline } from './types.js';

/**
 * A local PMREM environment gives the procedural materials stable image-based
 * lighting without adding a large network HDR asset to the initial download.
 */
export const createPbrEnvironmentHook = (intensity = 1): PbrHook => {
  return ({ scene, world, renderer }) => {
    const generator = new PMREMGenerator(renderer);
    generator.compileEquirectangularShader();
    const room = new RoomEnvironment();
    const target = generator.fromScene(room, 0.04);
    scene.environment = target.texture;

    world.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) tuneMaterial(material, intensity);
    });

    return () => {
      if (scene.environment === target.texture) scene.environment = null;
      room.dispose();
      target.dispose();
      generator.dispose();
    };
  };
};

function tuneMaterial(material: Material, intensity: number): void {
  if (material instanceof MeshStandardMaterial || material instanceof MeshPhysicalMaterial) {
    material.envMapIntensity = intensity;
    material.roughness = Math.max(0.08, Math.min(1, material.roughness));
    material.metalness = Math.max(0, Math.min(1, material.metalness));
    if (material instanceof MeshPhysicalMaterial && material.transparent) {
      material.depthWrite = false;
      material.ior = Math.max(1, material.ior);
    }
    material.needsUpdate = true;
  }
}

/**
 * The glass under `root`: transparent physical materials with ordinary
 * blending. Glass writes no depth, so screen-space ambient occlusion sees the
 * room behind a pane; the post pipeline has these clear the scene target's
 * alpha while it draws and skips occlusion there (`post/pipeline.ts`).
 */
export function collectGlassMaterials(root: Object3D): Material[] {
  const glass = new Set<Material>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (
        material instanceof MeshPhysicalMaterial
        && material.transparent
        && material.blending === NormalBlending
        && !material.premultipliedAlpha
      ) glass.add(material);
    }
  });
  return [...glass];
}

export interface ProductionPipeline {
  render: RenderPipeline;
  setQuality(preset: QualityPreset): void;
  resize(width: number, height: number, pixelRatio: number): void;
  /**
   * Scales the preset's bloom strength (default 1). Pass 0 when nothing in
   * view glows, e.g. by day, and the bloom passes are skipped altogether.
   */
  setBloomScale(scale: number): void;
  /**
   * Materials ambient occlusion must not darken (see `collectGlassMaterials`).
   * Their blending is switched only for the duration of the scene render.
   */
  setOcclusionMask(materials: readonly Material[]): void;
  dispose(): void;
}

export interface ProductionPipelineOptions {
  /**
   * Phones, tablets and low-memory machines: no multisampled HDR target, FXAA
   * instead, and the smallest bloom chain. When omitted it is inferred from
   * the canvas, which the controller creates without antialiasing on exactly
   * those devices.
   */
  constrained?: boolean;
}

/**
 * Smooth renders straight to the canvas. Balanced and Detailed render the
 * scene once into an HDR target (multisampled where the device can afford it)
 * and add depth-buffer ambient occlusion and a thresholded bloom in a few
 * screen-space passes; see `post/pipeline.ts`.
 */
export function createProductionPipeline(
  initial: QualityPreset = 'balanced',
  options: ProductionPipelineOptions = {},
): ProductionPipeline {
  let quality = initial;
  let post: PostPipeline | null = null;
  let rendererRef: WebGLRenderer | null = null;
  let constrained = options.constrained;
  let bloomScale = 1;
  let occlusionMask: readonly Material[] = [];
  // Device pixels asked for through resize(); the drawing buffer until then.
  let requested: [number, number] | null = null;

  const disposePost = (): void => {
    post?.dispose();
    post = null;
  };

  return {
    render({ renderer, scene, camera }) {
      if (renderer !== rendererRef) {
        // Render targets belong to the renderer that allocated them.
        disposePost();
        rendererRef = renderer;
        constrained = options.constrained
          ?? renderer.getContext().getContextAttributes()?.antialias === false;
      }
      const tier = resolvePostTier(quality, constrained ?? false);
      if (!tier) {
        renderer.render(scene, camera);
        return;
      }
      if (!post) {
        post = new PostPipeline(tier);
        post.setBloomScale(bloomScale);
        post.setOcclusionMask(occlusionMask);
      }
      if (requested) {
        post.setSize(requested[0], requested[1]);
      } else {
        post.setSize(renderer.domElement.width, renderer.domElement.height);
      }
      post.render(renderer, scene, camera);
    },
    setQuality(preset) {
      if (preset === quality) return;
      quality = preset;
      const tier = resolvePostTier(quality, constrained ?? false);
      // Smooth frees every target; the other presets re-fit in place on the next frame.
      if (tier) post?.setTier(tier);
      else disposePost();
    },
    resize(width, height, ratio) {
      // Only records the size: targets are re-fitted lazily on the next frame,
      // and only when the pixel dimensions really changed.
      requested = pixelSize(width, height, ratio);
    },
    setBloomScale(scale) {
      bloomScale = scale;
      post?.setBloomScale(scale);
    },
    setOcclusionMask(materials) {
      occlusionMask = materials;
      post?.setOcclusionMask(materials);
    },
    dispose() {
      disposePost();
      rendererRef = null;
    },
  };
}
