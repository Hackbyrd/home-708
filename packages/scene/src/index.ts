export {
  AERIAL_POSITION,
  AERIAL_TARGET,
  SceneController,
  createSceneController,
} from './controller.js';
export {
  BASE,
  CATALOG,
  CEIL,
  D,
  FLOOR_SWATCHES,
  PAINTS,
  SWATCHES,
  W,
  buildHouse,
  createHolidayAudio,
  createLobbyAudio,
  makeEditor,
  makeFurnitureKit,
  makeLandscape,
  makeMaterials,
  makeSeasons,
} from './legacy.js';
export {
  planToWorld,
  validateFurnitureIds,
  worldToPlan,
  type IdValidation,
  type PlanPoint,
  type WorldPoint,
} from './invariants.js';
export {
  ADAPTIVE_QUALITY_DEFAULTS,
  AdaptiveQuality,
  CONSTRAINED_LIMITS,
  QUALITY_PROFILES,
  applyQuality,
  detectConstrainedDevice,
  resolveMinAdaptiveScale,
  resolvePixelRatio,
  resolveShadowMapSize,
  type AdaptiveQualityOptions,
  type QualityLimits,
  type QualityProfile,
} from './quality.js';
export {
  CONSTRAINED_LIGHT_BUDGET,
  DEFAULT_LIGHT_BUDGET,
  LightBudget,
  type LightBudgetSize,
  type LightFocus,
  type LightSourceOptions,
} from './light-budget.js';
export { ShadowCache, transformSignature } from './shadow-cache.js';
export {
  SNAPSHOT_BUDGET_BYTES,
  SNAPSHOT_BUDGET_BYTES_CONSTRAINED,
  StaticSnapshots,
  type SnapshotLevelState,
  type SnapshotLevelStats,
  type SnapshotOptions,
  type SnapshotStats,
  type SnapshotView,
} from './snapshot.js';
export {
  createPbrEnvironmentHook,
  createProductionPipeline,
  type ProductionPipeline,
  type ProductionPipelineOptions,
} from './pbr.js';
export { ObjectPool, createInstances, disposeObjectTree } from './resources.js';
export type * from './types.js';
export { mergeCoplanarPanes, mergeHouseGeometry, mergeStaticMeshes } from './merge.js';
export type { MergeOptions, MergeReport, MergedSegment } from './merge.js';
