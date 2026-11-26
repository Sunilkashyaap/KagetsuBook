import * as THREE from 'three';

const PAGE_CURL_GLSL = /* glsl */ `
uniform float uProgress;
uniform float uBend;
uniform float uDirection;
uniform float uLift;
uniform vec2 uFold;
uniform vec2 uCurl;
uniform vec2 uRotation;
varying vec2 vPaperUv;

float subtleWave(vec2 uvCoord) {
  float a = sin(uvCoord.x * 7.0 + uvCoord.y * 2.6 + 0.7) * 0.38;
  float b = sin(uvCoord.x * 3.2 - uvCoord.y * 4.8) * 0.34;
  float c = cos(uvCoord.x * 13.0 + uvCoord.y * 8.0) * 0.12;
  return (a + b + c) * 0.012;
}

vec3 computeCurledVertex(vec2 uvCoord) {
  float px = uvCoord.x;
  float py = (uvCoord.y - 0.5) * 1.377;

  // Project into rotated fold axis
  float alongAxis = px * uFold.x + py * uFold.y;
  float perpAxis = -px * uFold.y + py * uFold.x;

  float arcDist = max(0.0, alongAxis - uCurl.x);
  float theta = (arcDist / max(uCurl.y, 0.001)) * uBend;

  // Numerically stable sinc and versine near zero curvature
  float sincVal = abs(theta) < 0.0001 ? 1.0 : sin(theta) / theta;
  float versineVal = abs(theta) < 0.0001 ? 0.0 : (1.0 - cos(theta)) / theta;

  float bentAlong = alongAxis - arcDist + arcDist * sincVal;
  vec3 localPos = vec3(
    bentAlong * uFold.x - perpAxis * uFold.y,
    bentAlong * uFold.y + perpAxis * uFold.x,
    -uDirection * arcDist * versineVal
  );

  // Rotate around spine at X = 0
  vec3 worldPos = vec3(
    localPos.x * uRotation.x - localPos.z * uRotation.y,
    localPos.y,
    localPos.x * uRotation.y + localPos.z * uRotation.x
  );

  // Spine arch and subtle paper ripple
  float spineArch = 0.039 * sin(min(px / 0.145, 1.0) * 1.5707963);
  spineArch -= 0.006 * smoothstep(0.145, 0.56, px);
  spineArch += 0.006 * smoothstep(0.56, 0.73, px);
  spineArch -= 0.012 * smoothstep(0.73, 1.0, px);

  float rippleFactor = subtleWave(vec2(px, py)) * smoothstep(0.0, 0.35, px) * -cos(uProgress * 3.14159265);
  worldPos.z += (spineArch + rippleFactor) * uLift;

  return worldPos;
}
`;

export function createPaperMaterial(frontTex, backTex) {
  const uniforms = {
    uProgress: { value: 0 },
    uBend: { value: 0 },
    uDirection: { value: 1 },
    uLift: { value: 1 },
    uFold: { value: new THREE.Vector2(1, 0) },
    uCurl: { value: new THREE.Vector2(0, 1) },
    uRotation: { value: new THREE.Vector2(1, 0) },
    uReverse: { value: backTex },
  };

  const material = new THREE.MeshStandardMaterial({
    map: frontTex,
    side: THREE.DoubleSide,
    roughness: 0.62,
    metalness: 0.08,
  });

  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = PAGE_CURL_GLSL + shader.vertexShader;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <beginnormal_vertex>',
        `
        vec3 pCenter = computeCurledVertex(uv);
        vec3 pDx = computeCurledVertex(uv + vec2(0.012, 0.0)) - pCenter;
        vec3 pDy = computeCurledVertex(uv + vec2(0.0, 0.012)) - pCenter;
        vec3 objectNormal = normalize(cross(pDx, pDy));
        `
      )
      .replace(
        '#include <begin_vertex>',
        `
        vec3 transformed = computeCurledVertex(uv);
        vPaperUv = uv;
        `
      );

    shader.fragmentShader = 'uniform sampler2D uReverse;\nvarying vec2 vPaperUv;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      vec4 frontSample = texture2D(map, vMapUv);
      vec4 backSample = texture2D(uReverse, vec2(1.0 - vPaperUv.x, vPaperUv.y));
      vec4 activeSide = gl_FrontFacing ? frontSample : backSample;
      vec3 bleedSide = gl_FrontFacing ? backSample.rgb : frontSample.rgb;
      diffuseColor *= activeSide;
      diffuseColor.rgb *= mix(vec3(1.0), bleedSide, 0.035);
      float grain = fract(sin(dot(vPaperUv * 1500.0, vec2(12.9898, 78.233))) * 43758.5453);
      diffuseColor.rgb *= 0.98 + grain * 0.02;
      `
    );
  };

  const depth = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
  });

  depth.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = PAGE_CURL_GLSL + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      'vec3 transformed = computeCurledVertex(uv);'
    );
  };

  return { material, depth, uniforms };
}
