import * as THREE from 'three';

/**
 * Beveled classic Guitar Hero / Clone Hero gem note geometry using LatheGeometry.
 * Multi-step chamfered ring & faceted-smooth dome catch directional highlights cleanly.
 */
export function createGemBaseGeometry(): THREE.LatheGeometry {
  const pts = [
    new THREE.Vector2(0.0, -0.09),
    new THREE.Vector2(0.51, -0.09),
    new THREE.Vector2(0.55, -0.02),
    new THREE.Vector2(0.49, 0.08),
    new THREE.Vector2(0.41, 0.105),
    new THREE.Vector2(0.0, 0.105),
  ];
  const geo = new THREE.LatheGeometry(pts, 28);
  geo.computeVertexNormals();
  return geo;
}

export function createGemDomeGeometry(): THREE.LatheGeometry {
  const pts = [
    new THREE.Vector2(0.0, 0.045),
    new THREE.Vector2(0.405, 0.045),
    new THREE.Vector2(0.385, 0.145),
    new THREE.Vector2(0.30, 0.215),
    new THREE.Vector2(0.15, 0.238),
    new THREE.Vector2(0.0, 0.248),
  ];
  const geo = new THREE.LatheGeometry(pts, 24);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a physical PBR gem material enhanced with lightweight Subsurface Scattering (SSS)
 * wrap-diffuse & backlit translucent edge scatter, while keeping emissive restrained so notes
 * remain ultra-readable under Clone Hero framing without blowing out bloom.
 */
export function createSssGemMaterial(
  colorHex: number,
  isStarPower = false,
): THREE.MeshPhysicalMaterial {
  const baseColor = new THREE.Color(colorHex);
  const sssColor = baseColor.clone().lerp(new THREE.Color(0xfff4d6), 0.35);

  const mat = new THREE.MeshPhysicalMaterial({
    color: baseColor,
    emissive: baseColor,
    emissiveIntensity: isStarPower ? 0.32 : 0.16,
    roughness: isStarPower ? 0.1 : 0.14,
    metalness: isStarPower ? 0.28 : 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    ior: 1.52,
    reflectivity: 0.9,
    sheen: 0.45,
    sheenRoughness: 0.35,
    sheenColor: sssColor,
    envMapIntensity: 1.35,
  });

  // Lightweight view-dependent SSS + wrap rim-scatter injection (zero extra FBO cost)
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSssColor = { value: sssColor };
    shader.uniforms.uSssStrength = { value: isStarPower ? 0.48 : 0.36 };
    shader.fragmentShader =
      `uniform vec3 uSssColor;\nuniform float uSssStrength;\n` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
        vec3 sssViewDir = normalize(vViewPosition);
        vec3 sssNormal = normalize(normal);
        float sssFresnel = pow(1.0 - max(dot(sssNormal, sssViewDir), 0.0), 2.35);
        float sssCore = smoothstep(0.0, 0.72, max(dot(sssNormal, vec3(0.0, 0.9, 0.35)), 0.0));
        gl_FragColor.rgb += uSssColor * (sssFresnel * 0.42 + sssCore * 0.14) * uSssStrength;
        #include <dithering_fragment>
      `,
    );
  };
  mat.customProgramCacheKey = () => `sss-gem-${isStarPower ? 'sp' : 'std'}-${colorHex.toString(16)}`;
  return mat;
}

/**
 * Injects a smooth world-space Z transparency gradient into any standard, physical,
 * or basic Three.js material (instanced or non-instanced) so the far horizon of the
 * highway dissolves seamlessly over the live stage pass behind it.
 */
export function applyHorizonFadeToMaterial<T extends THREE.Material>(
  mat: T,
  fadeStartZ: number,
  fadeEndZ: number,
  cacheKeySuffix = '',
): T {
  mat.transparent = true;
  mat.depthWrite = false;

  const prevCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uHfStartZ = { value: fadeStartZ };
    shader.uniforms.uHfEndZ = { value: fadeEndZ };

    shader.vertexShader = `varying float vHfWorldZ;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `
        #include <project_vertex>
        vec4 hfWp = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          hfWp = instanceMatrix * hfWp;
        #endif
        hfWp = modelMatrix * hfWp;
        vHfWorldZ = hfWp.z;
      `,
    );

    shader.fragmentShader =
      `uniform float uHfStartZ;\nuniform float uHfEndZ;\nvarying float vHfWorldZ;\n` +
      shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
        float hfAlpha = smoothstep(uHfEndZ, uHfStartZ, vHfWorldZ);
        if (hfAlpha <= 0.004) discard;
        gl_FragColor.a *= hfAlpha;
        #include <dithering_fragment>
      `,
    );
  };

  const prevKey = mat.customProgramCacheKey?.bind(mat);
  const suffix = `hf-${fadeStartZ.toFixed(2)}-${fadeEndZ.toFixed(2)}${cacheKeySuffix ? '-' + cacheKeySuffix : ''}`;
  mat.customProgramCacheKey = () => (prevKey ? `${prevKey()}|${suffix}` : suffix);
  mat.needsUpdate = true;
  return mat;
}

/**
 * Custom GLSL highway shader combining high-res ebony fretboard textures,
 * subtle baked ambient occlusion, specular stage-light reflection sweeps,
 * Star Power chrome transformation, and smooth horizon alpha transparency fade.
 */
export function createHighwayShaderMaterial(
  baseTexture: THREE.Texture,
  aoTexture: THREE.Texture,
  roughTexture: THREE.Texture,
  fadeStartZ = -23.0,
  fadeEndZ = -36.8,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uMap: { value: baseTexture },
      uAoMap: { value: aoTexture },
      uRoughMap: { value: roughTexture },
      uTime: { value: 0 },
      uScroll: { value: 0 },
      uStarPower: { value: 0 },
      uBeatPulse: { value: 0 },
      uFadeStartZ: { value: fadeStartZ },
      uFadeEndZ: { value: fadeEndZ },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform sampler2D uAoMap;
      uniform sampler2D uRoughMap;
      uniform float uTime;
      uniform float uScroll;
      uniform float uStarPower;
      uniform float uBeatPulse;
      uniform float uFadeStartZ;
      uniform float uFadeEndZ;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        float horizonAlpha = smoothstep(uFadeEndZ, uFadeStartZ, vWorldPos.z);
        if (horizonAlpha <= 0.004) discard;

        vec2 scrollUv = vec2(vUv.x, vUv.y * 3.6 + uScroll);
        vec3 baseCol = texture2D(uMap, scrollUv).rgb;
        float aoVal = texture2D(uAoMap, scrollUv).r;
        float roughVal = texture2D(uRoughMap, scrollUv).r;

        // Apply ambient occlusion crevice darkening
        vec3 col = baseCol * mix(0.45, 1.0, aoVal);

        // Specular reflection sheen of overhead warm amber & cool blue trusses
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 norm = vec3(0.0, 1.0, 0.0);
        vec3 keyDir = normalize(vec3(0.18, 0.65, -0.74));
        vec3 halfKey = normalize(keyDir + viewDir);
        float gloss = pow(max(1.0 - roughVal, 0.08), 1.6);
        float specKey = pow(max(dot(norm, halfKey), 0.0), mix(14.0, 72.0, gloss)) * gloss;
        vec3 reflTint = mix(vec3(0.95, 0.68, 0.34), vec3(0.42, 0.80, 1.0), uStarPower);
        col += reflTint * specKey * 0.28;

        // Subtle warm beat shimmer along fret lane dividers
        float laneEdge = abs(fract(vUv.x * 5.0) - 0.5);
        float railLine = smoothstep(0.476, 0.496, laneEdge);
        vec3 amberGlow = vec3(0.92, 0.58, 0.12) * railLine * (0.18 + uBeatPulse * 0.24);
        col += amberGlow;

        // Star Power chrome transformation (kept controlled so notes stay crisp)
        float chromeBand = sin(vUv.y * 16.0 + uScroll * 9.0) * 0.5 + 0.5;
        vec3 chromeCol = mix(vec3(0.11, 0.18, 0.28), vec3(0.46, 0.72, 0.92), chromeBand * 0.45 + railLine * 0.5);
        float arcNoise = noise(vec2(vUv.x * 13.0 + uTime * 2.2, vUv.y * 20.0 + uTime * 5.5));
        float arcWave = abs(sin((vUv.x * 5.0 + arcNoise * 2.1) * 3.14159));
        float bolt = pow(1.0 - smoothstep(0.0, 0.12, arcWave), 2.8);
        vec3 electricCol = mix(vec3(0.18, 0.72, 1.0), vec3(0.95, 0.94, 0.8), bolt) * bolt * 0.58;
        col = mix(col, chromeCol * aoVal + electricCol, uStarPower * 0.65);

        // Edge rail rim sheen
        float outerEdge = smoothstep(0.44, 0.5, abs(vUv.x - 0.5));
        vec3 rimGlow = mix(vec3(0.92, 0.6, 0.1), vec3(0.32, 0.84, 1.0), uStarPower) * outerEdge * (0.2 + uBeatPulse * 0.18 + uStarPower * 0.35);
        col += rimGlow;

        gl_FragColor = vec4(col, horizonAlpha);
      }
    `,
  });
}

/**
 * Custom GLSL volumetric spotlight beam shader:
 * smooth Fresnel edge falloff, axial attenuation from source lamp, and animated dust haze.
 */
export function createVolumetricBeamMaterial(colorHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uTime: { value: 0 },
      uIntensity: { value: 0.22 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        // Soft edges using Fresnel facing ratio (no hard cone silhouette!)
        float facing = abs(dot(normalize(vNormalView), normalize(vViewPos)));
        float edgeFade = pow(facing, 2.2);

        // Brighter near truss lamp (vUv.y == 1.0), fades smoothly toward stage floor
        float axialFade = smoothstep(0.0, 0.72, vUv.y) * smoothstep(1.0, 0.88, vUv.y);

        // Swirling stage dust haze inside beam
        float dust = noise(vec2(vUv.x * 6.0 + uTime * 0.14, vUv.y * 5.0 - uTime * 0.22));
        float dust2 = noise(vec2(vUv.x * 12.0 - uTime * 0.09, vUv.y * 9.0 - uTime * 0.15));
        float haze = 0.65 + (dust * 0.65 + dust2 * 0.35) * 0.55;

        float alpha = edgeFade * axialFade * haze * uIntensity;
        gl_FragColor = vec4(uColor * (0.9 + axialFade * 0.6), clamp(alpha, 0.0, 0.45));
      }
    `,
  });
}

/**
 * Custom GLSL flame shader for fret hit bursts & continuous sustains.
 */
export function createFretFlameMaterial(colorHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uTint: { value: new THREE.Color(colorHex) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uTint;
      varying vec2 vUv;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 3; i++) {
          v += a * noise(p);
          p *= 2.08;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        if (uIntensity <= 0.01) discard;
        vec2 uv = vUv;
        float cx = (uv.x - 0.5) * 2.0;
        float n = fbm(vec2(uv.x * 4.5, uv.y * 3.8 - uTime * 9.5));
        float shape = (1.0 - abs(cx) * (1.0 + uv.y * 1.15)) * (1.0 - uv.y * 0.92);
        float flame = smoothstep(0.14, 0.72, shape + n * 0.52);

        vec3 core = vec3(1.0, 0.97, 0.85);
        vec3 mid = mix(vec3(1.0, 0.62, 0.1), uTint, 0.48);
        vec3 outer = mix(vec3(0.9, 0.18, 0.04), uTint, 0.52);
        vec3 col = mix(outer, mid, smoothstep(0.2, 0.6, flame));
        col = mix(col, core, smoothstep(0.68, 0.95, flame));

        float alpha = flame * uIntensity * smoothstep(0.0, 0.12, uv.y) * smoothstep(1.0, 0.65, uv.y);
        gl_FragColor = vec4(col * (1.15 + uIntensity * 0.45), clamp(alpha, 0.0, 1.0));
      }
    `,
  });
}

/**
 * Rising atmospheric stage haze shader placed behind the highway.
 */
export function createStageHazeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uStarPower: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uStarPower;
      varying vec2 vUv;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        float n = noise(vec2(vUv.x * 4.0 + uTime * 0.14, vUv.y * 2.5 - uTime * 0.11));
        float n2 = noise(vec2(vUv.x * 8.0 - uTime * 0.1, vUv.y * 4.0 - uTime * 0.16));
        float fog = (n * 0.65 + n2 * 0.35);
        float mask = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.2, vUv.y) * smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x);
        vec3 amberFog = vec3(0.55, 0.32, 0.09);
        vec3 starFog = vec3(0.16, 0.48, 0.74);
        vec3 col = mix(amberFog, starFog, uStarPower);
        gl_FragColor = vec4(col, fog * mask * (0.2 + uStarPower * 0.12));
      }
    `,
  });
}

/**
 * Cinematic rock-concert color grading pass (linear HDR space before OutputPass):
 * S-curve contrast, subtle warm amber highlight / cool slate shadow split toning,
 * controlled vibrance, and subtle lens vignette.
 */
export function createColorGradingShader() {
  return {
    uniforms: {
      tDiffuse: { value: null },
      uStarPower: { value: 0 },
      uVignette: { value: 0.34 },
      uContrast: { value: 1.06 },
      uSaturation: { value: 1.08 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float uStarPower;
      uniform float uVignette;
      uniform float uContrast;
      uniform float uSaturation;
      varying vec2 vUv;

      void main() {
        vec4 texel = texture2D(tDiffuse, vUv);
        vec3 col = max(texel.rgb, vec3(0.0));

        // Gentle filmic S-curve contrast
        col = pow(col, vec3(1.0 / max(uContrast, 0.5)));
        col = col * (col * 0.08 + 0.94);

        // Luminance for split-toning
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        vec3 shadowTint = mix(vec3(0.92, 0.96, 1.06), vec3(0.86, 0.96, 1.12), uStarPower);
        vec3 highlightTint = mix(vec3(1.05, 0.99, 0.90), vec3(0.92, 1.02, 1.1), uStarPower);
        col *= mix(shadowTint, highlightTint, smoothstep(0.08, 0.85, luma));

        // Vibrance / saturation balance
        col = mix(vec3(luma), col, uSaturation);

        // Subtle arena lens vignette keeping center highway razor clear
        vec2 centered = (vUv - 0.5) * vec2(1.0, 0.92);
        float dist = length(centered);
        float vig = 1.0 - smoothstep(0.45, 0.96, dist) * uVignette;
        col *= vig;

        gl_FragColor = vec4(col, texel.a);
      }
    `,
  };
}

/**
 * Updates a jagged lightning arc BufferGeometry between two endpoints.
 */
export function updateLightningLine(
  line: THREE.Line,
  start: THREE.Vector3,
  end: THREE.Vector3,
  jitter = 0.42,
) {
  const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
  const count = posAttr.count;
  for (let i = 0; i < count; i += 1) {
    const t = i / (count - 1);
    const x = THREE.MathUtils.lerp(start.x, end.x, t);
    const y = THREE.MathUtils.lerp(start.y, end.y, t);
    const z = THREE.MathUtils.lerp(start.z, end.z, t);
    const edgeFade = Math.sin(t * Math.PI);
    posAttr.setXYZ(
      i,
      x + (Math.random() - 0.5) * jitter * edgeFade,
      y + (Math.random() - 0.5) * jitter * 0.72 * edgeFade,
      z + (Math.random() - 0.5) * jitter * 0.48 * edgeFade,
    );
  }
  posAttr.needsUpdate = true;
}
