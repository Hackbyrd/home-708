/**
 * GLSL ES 3.00 sources for the post chain. Every pass draws one screen-filling
 * triangle; none of them touches the scene.
 */

export const FULLSCREEN_VERTEX = /* glsl */ `
precision highp float;

in vec3 position;
in vec2 uv;

out vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** Same triangle for three's stock (non-raw) shaders such as FXAA. */
export const FULLSCREEN_VERTEX_LEGACY = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const HEADER = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
`;

// Linear view depth is stored beside the occlusion term as 16 bits across two
// 8-bit channels, so the blur and the upsample never re-read the depth buffer.
const DEPTH_PACKING = /* glsl */ `
vec2 packDepth(float depth01) {
  float scaled = clamp(depth01, 0.0, 1.0) * 65535.0;
  float high = floor(scaled / 256.0);
  return vec2(high, scaled - high * 256.0) / 255.0;
}

float unpackDepth(vec2 packed) {
  return dot(packed, vec2(65280.0, 255.0)) / 65535.0;
}
`;

/**
 * Half-resolution ambient obscurance from the main render's depth buffer
 * (after McGuire's Scalable Ambient Obscurance). Normals are rebuilt from depth
 * using the nearer neighbour on each axis, so silhouettes do not bend them.
 */
export const AO_FRAGMENT = /* glsl */ `
${HEADER}
uniform sampler2D tDepth;
uniform vec2 uNearFar;
// (1 / P[0][0], 1 / P[1][1], P[2][0], P[2][1]) of the camera projection.
uniform vec4 uProjection;
// (world radius, intensity, bias, minimum occlusion)
uniform vec4 uAo;
// (pixels per world unit at depth 1, max radius in pixels, fade start, fade end)
uniform vec4 uScreen;

out vec4 fragColor;
${DEPTH_PACKING}
ivec2 depthSize;

float viewDepth(ivec2 texel) {
  float depth = texelFetch(tDepth, clamp(texel, ivec2(0), depthSize - 1), 0).x;
  return uNearFar.x * uNearFar.y / (uNearFar.y - depth * (uNearFar.y - uNearFar.x));
}

vec3 viewPosition(ivec2 texel, float depth) {
  vec2 ndc = (vec2(texel) + 0.5) / vec2(depthSize) * 2.0 - 1.0;
  return vec3((ndc + uProjection.zw) * uProjection.xy * depth, -depth);
}

void main() {
  depthSize = textureSize(tDepth, 0);
  ivec2 texel = min(ivec2(gl_FragCoord.xy) * 2, depthSize - 1);
  float depth = viewDepth(texel);
  vec2 packed = packDepth(depth / uNearFar.y);

  float radiusPixels = min(uAo.x * uScreen.x / depth, uScreen.y);
  if (depth >= uScreen.w || radiusPixels < 1.5) {
    fragColor = vec4(1.0, packed, 1.0);
    return;
  }
  // The world radius shrinks with the clamped screen radius on close-ups.
  float radius = radiusPixels * depth / uScreen.x;
  float radius2 = radius * radius;

  vec3 origin = viewPosition(texel, depth);
  float left = viewDepth(texel - ivec2(1, 0));
  float right = viewDepth(texel + ivec2(1, 0));
  float below = viewDepth(texel - ivec2(0, 1));
  float above = viewDepth(texel + ivec2(0, 1));
  vec3 dx = abs(right - depth) < abs(depth - left)
    ? viewPosition(texel + ivec2(1, 0), right) - origin
    : origin - viewPosition(texel - ivec2(1, 0), left);
  vec3 dy = abs(above - depth) < abs(depth - below)
    ? viewPosition(texel + ivec2(0, 1), above) - origin
    : origin - viewPosition(texel - ivec2(0, 1), below);
  vec3 normal = normalize(cross(dx, dy));

  // Interleaved gradient noise: fixed to the screen, so nothing crawls.
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  // Depth quantisation grows with distance; so does the bias.
  float bias = uAo.z * (1.0 + depth * 0.05);
  float sum = 0.0;
  for (int i = 0; i < AO_TAPS; i++) {
    float alpha = (float(i) + 0.5) / float(AO_TAPS);
    float angle = (alpha * float(AO_TURNS) + noise) * 6.2831853;
    ivec2 tap = texel + ivec2(vec2(cos(angle), sin(angle)) * (alpha * radiusPixels));
    vec3 v = viewPosition(tap, viewDepth(tap)) - origin;
    float vv = dot(v, v);
    float vn = dot(v, normal);
    float falloff = max(radius2 - vv, 0.0);
    sum += falloff * falloff * falloff * max((vn - bias) / (vv + 0.02 * radius2), 0.0);
  }
  float occlusion = sum * uAo.y * 5.0 / (radius2 * radius2 * radius2 * float(AO_TAPS));
  float ao = max(uAo.w, 1.0 - occlusion);
  ao = mix(ao, 1.0, smoothstep(uScreen.z, uScreen.w, depth));
  fragColor = vec4(ao, packed, 1.0);
}
`;

/** One axis of a depth-aware blur; it never mixes occlusion across a depth step. */
export const AO_BLUR_FRAGMENT = /* glsl */ `
${HEADER}
uniform sampler2D tAo;
uniform ivec2 uDirection;

out vec4 fragColor;
${DEPTH_PACKING}
void main() {
  ivec2 limit = textureSize(tAo, 0) - 1;
  ivec2 texel = ivec2(gl_FragCoord.xy);
  vec4 centre = texelFetch(tAo, texel, 0);
  float depth = unpackDepth(centre.yz);
  float tolerance = 1.0 / (depth * 0.03 + 0.0002);
  float sum = centre.x;
  float weight = 1.0;
  for (int i = 1; i <= AO_BLUR_RADIUS; i++) {
    float falloff = 1.0 - float(i) / float(AO_BLUR_RADIUS + 1);
    for (int side = -1; side <= 1; side += 2) {
      vec4 tap = texelFetch(tAo, clamp(texel + uDirection * (i * side), ivec2(0), limit), 0);
      float w = falloff * max(0.0, 1.0 - abs(unpackDepth(tap.yz) - depth) * tolerance);
      sum += tap.x * w;
      weight += w;
    }
  }
  fragColor = vec4(sum / weight, centre.yz, 1.0);
}
`;

/**
 * Bright pass, as LuminosityHighPassShader: a pixel above the threshold keeps
 * its whole colour. Four taps average the block of the frame one bloom texel
 * covers; with a zero offset they are one bilinear tap, as UnrealBloomPass
 * takes at half size.
 */
export const BLOOM_PREFILTER_FRAGMENT = /* glsl */ `
${HEADER}
uniform sampler2D tColor;
// Source texel size times the tap offset.
uniform vec2 uOffset;
// (threshold, smooth width)
uniform vec2 uCurve;

in vec2 vUv;
out vec4 fragColor;

vec3 bright(vec2 uv) {
  vec3 colour = texture(tColor, uv).rgb;
  float level = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  return colour * smoothstep(uCurve.x, uCurve.x + uCurve.y, level);
}

void main() {
  vec3 sum = bright(vUv + uOffset * vec2(-1.0, -1.0))
    + bright(vUv + uOffset * vec2(1.0, -1.0))
    + bright(vUv + uOffset * vec2(-1.0, 1.0))
    + bright(vUv + uOffset * vec2(1.0, 1.0));
  fragColor = vec4(sum * 0.25, 1.0);
}
`;

/** One axis of the separable Gaussian UnrealBloomPass uses (sigma = radius / 3). */
export const BLOOM_BLUR_FRAGMENT = /* glsl */ `
${HEADER}
uniform sampler2D tColor;
// One texel along the blur axis.
uniform vec2 uStep;
uniform float uWeights[BLOOM_RADIUS];

in vec2 vUv;
out vec4 fragColor;

void main() {
  vec3 sum = texture(tColor, vUv).rgb * uWeights[0];
  for (int i = 1; i < BLOOM_RADIUS; i++) {
    vec2 offset = uStep * float(i);
    sum += (texture(tColor, vUv + offset).rgb + texture(tColor, vUv - offset).rgb) * uWeights[i];
  }
  fragColor = vec4(sum, 1.0);
}
`;

/**
 * Final pass: scene colour times upsampled occlusion, plus the weighted bloom
 * levels, then the renderer's own tone mapping and output transfer (the chunks
 * three's materials use), so the result matches a direct render.
 *
 * The scene target's alpha is an occlusion mask: opaque surfaces and the
 * background leave it at 1 and glass clears it (PostPipeline.setOcclusionMask).
 * Glass writes no depth, so without the mask the occlusion of the room behind
 * a pane would be stamped onto the pane and its reflections.
 */
export const COMPOSITE_FRAGMENT = /* glsl */ `
${HEADER}
uniform sampler2D tColor;
uniform sampler2D tAo;
uniform sampler2D tDepth;
uniform vec2 uNearFar;
#ifdef USE_BLOOM
uniform sampler2D tBloom[BLOOM_LEVELS];
uniform float uBloomWeights[BLOOM_LEVELS];
#endif

in vec2 vUv;
out vec4 fragColor;

#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
${DEPTH_PACKING}
#ifdef USE_AO
// Joint bilateral upsample: each full-resolution pixel takes occlusion only
// from half-resolution neighbours at its own depth, so a thin mullion or
// fence picket neither receives nor leaks the occlusion of what is behind it.
float upsampledAo() {
  ivec2 size = textureSize(tDepth, 0);
  ivec2 texel = min(ivec2(vUv * vec2(size)), size - 1);
  float depth = texelFetch(tDepth, texel, 0).x;
  depth = uNearFar.x / (uNearFar.y - depth * (uNearFar.y - uNearFar.x));
  float tolerance = 1.0 / (depth * 0.03 + 0.0002);
  ivec2 limit = textureSize(tAo, 0) - 1;
  ivec2 base = texel / 2;
  vec2 blend = vec2(texel - base * 2) * 0.5;
  float sum = 0.0;
  float weight = 0.0;
  for (int y = 0; y <= 1; y++) {
    for (int x = 0; x <= 1; x++) {
      float w = (x == 0 ? 1.0 - blend.x : blend.x) * (y == 0 ? 1.0 - blend.y : blend.y);
      if (w <= 0.0) continue;
      vec4 tap = texelFetch(tAo, min(base + ivec2(x, y), limit), 0);
      w *= max(0.0, 1.0 - abs(unpackDepth(tap.yz) - depth) * tolerance);
      sum += tap.x * w;
      weight += w;
    }
  }
  return weight > 1e-3 ? sum / weight : 1.0;
}
#endif

void main() {
  vec4 scene = texture(tColor, vUv);
  fragColor = vec4(scene.rgb, 1.0);

  #ifdef USE_AO
    fragColor.rgb *= mix(1.0, upsampledAo(), clamp(scene.a, 0.0, 1.0));
  #endif

  #ifdef USE_BLOOM
    fragColor.rgb += texture(tBloom[0], vUv).rgb * uBloomWeights[0];
    #if BLOOM_LEVELS > 1
      fragColor.rgb += texture(tBloom[1], vUv).rgb * uBloomWeights[1];
    #endif
    #if BLOOM_LEVELS > 2
      fragColor.rgb += texture(tBloom[2], vUv).rgb * uBloomWeights[2];
    #endif
    #if BLOOM_LEVELS > 3
      fragColor.rgb += texture(tBloom[3], vUv).rgb * uBloomWeights[3];
    #endif
    #if BLOOM_LEVELS > 4
      fragColor.rgb += texture(tBloom[4], vUv).rgb * uBloomWeights[4];
    #endif
  #endif

  #ifdef LINEAR_TONE_MAPPING
    fragColor.rgb = LinearToneMapping(fragColor.rgb);
  #elif defined(REINHARD_TONE_MAPPING)
    fragColor.rgb = ReinhardToneMapping(fragColor.rgb);
  #elif defined(CINEON_TONE_MAPPING)
    fragColor.rgb = CineonToneMapping(fragColor.rgb);
  #elif defined(ACES_FILMIC_TONE_MAPPING)
    fragColor.rgb = ACESFilmicToneMapping(fragColor.rgb);
  #elif defined(AGX_TONE_MAPPING)
    fragColor.rgb = AgXToneMapping(fragColor.rgb);
  #elif defined(NEUTRAL_TONE_MAPPING)
    fragColor.rgb = NeutralToneMapping(fragColor.rgb);
  #elif defined(CUSTOM_TONE_MAPPING)
    fragColor.rgb = CustomToneMapping(fragColor.rgb);
  #endif

  #ifdef SRGB_TRANSFER
    fragColor = sRGBTransferOETF(fragColor);
  #endif
  fragColor.a = 1.0;
}
`;
