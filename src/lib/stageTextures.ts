import * as THREE from 'three';

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  aoMap: THREE.CanvasTexture;
}

/**
 * Generates a simple tangent-space normal map from a grayscale height canvas.
 */
function buildNormalFromHeight(
  heightCanvas: HTMLCanvasElement,
  strength = 2.0,
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x: number, y: number): number => {
    const cx = ((x % w) + w) % w;
    const cy = ((y % h) + h) % h;
    return src[(cy * w + cx) * 4] / 255;
  };

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const hL = sample(x - 1, y);
      const hR = sample(x + 1, y);
      const hD = sample(x, y - 1);
      const hU = sample(x, y + 1);

      let nx = (hL - hR) * strength;
      let ny = (hD - hU) * strength;
      const nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      const nzn = nz * invLen;

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nzn * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  const tex = new THREE.CanvasTexture(outCanvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * High-resolution 1024x2048 ebony/slate fretboard PBR texture set
 * with wood grain, beveled fret wires, brushed steel lane dividers,
 * pearloid trapezoid inlays, and baked crevice ambient occlusion.
 */
export function createFretboardPbrTextures(anisotropy: number): PbrTextureSet {
  const W = 1024;
  const H = 2048;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = W;
  albedoCanvas.height = H;
  const ctx = albedoCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = W;
  heightCanvas.height = H;
  const hCtx = heightCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = W;
  roughCanvas.height = H;
  const rCtx = roughCanvas.getContext('2d')!;

  const aoCanvas = document.createElement('canvas');
  aoCanvas.width = W;
  aoCanvas.height = H;
  const aCtx = aoCanvas.getContext('2d')!;

  // Base dark satin ebony
  ctx.fillStyle = '#0e1015';
  ctx.fillRect(0, 0, W, H);
  hCtx.fillStyle = '#606060';
  hCtx.fillRect(0, 0, W, H);
  rCtx.fillStyle = '#929292'; // satin wood ~0.57 roughness
  rCtx.fillRect(0, 0, W, H);
  aCtx.fillStyle = '#f2f2f2';
  aCtx.fillRect(0, 0, W, H);

  // Subtle side-rail ambient occlusion vignette on fretboard edges
  const leftAo = aCtx.createLinearGradient(0, 0, 110, 0);
  leftAo.addColorStop(0, '#444444');
  leftAo.addColorStop(1, 'rgba(242,242,242,0)');
  aCtx.fillStyle = leftAo;
  aCtx.fillRect(0, 0, 110, H);

  const rightAo = aCtx.createLinearGradient(W, 0, W - 110, 0);
  rightAo.addColorStop(0, '#444444');
  rightAo.addColorStop(1, 'rgba(242,242,242,0)');
  aCtx.fillStyle = rightAo;
  aCtx.fillRect(W - 110, 0, 110, H);

  // Fine ebony grain streaks
  for (let i = 0; i < 2400; i += 1) {
    const x = Math.random() * W;
    const w = 1 + Math.random() * 2.5;
    const alpha = Math.random() * 0.055;
    ctx.fillStyle = i % 4 === 0 ? `rgba(186,142,84,${alpha * 0.72})` : `rgba(255,255,255,${alpha})`;
    ctx.fillRect(x, 0, w, H);

    const hVal = 88 + Math.floor(Math.random() * 22);
    hCtx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
    hCtx.fillRect(x, 0, w, H);

    const rVal = 128 + Math.floor(Math.random() * 38);
    rCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
    rCtx.fillRect(x, 0, w, H);
  }

  // Subtle per-lane dark tint separation (Clone Hero clarity)
  const lanePx = W / 5;
  for (let i = 0; i < 5; i += 1) {
    const x = i * lanePx;
    if (i % 2 === 1) {
      ctx.fillStyle = 'rgba(255,255,255,0.018)';
      ctx.fillRect(x, 0, lanePx, H);
    }
    // Center string guide line
    const cx = x + lanePx / 2;
    ctx.fillStyle = 'rgba(220,226,238,0.16)';
    ctx.fillRect(cx - 1.5, 0, 3, H);
    rCtx.fillStyle = '#404040';
    rCtx.fillRect(cx - 2, 0, 4, H);
  }

  // Brushed steel lane dividers with subtle contact AO
  for (let i = 1; i < 5; i += 1) {
    const x = i * lanePx;
    aCtx.fillStyle = 'rgba(40,40,40,0.45)';
    aCtx.fillRect(x - 10, 0, 20, H);

    const divGrad = ctx.createLinearGradient(x - 4, 0, x + 4, 0);
    divGrad.addColorStop(0, 'rgba(20,24,30,0.6)');
    divGrad.addColorStop(0.5, 'rgba(218,224,236,0.52)');
    divGrad.addColorStop(1, 'rgba(20,24,30,0.6)');
    ctx.fillStyle = divGrad;
    ctx.fillRect(x - 3.5, 0, 7, H);

    hCtx.fillStyle = '#c8c8c8';
    hCtx.fillRect(x - 3, 0, 6, H);
    rCtx.fillStyle = '#383838'; // glossy steel
    rCtx.fillRect(x - 3, 0, 6, H);
  }

  // Classic pearloid trapezoid fret inlays (glossy low roughness)
  for (let y = 128; y < H; y += 512) {
    const drawInlay = (target: CanvasRenderingContext2D, fill: string) => {
      target.fillStyle = fill;
      target.beginPath();
      target.moveTo(W / 2 - 42, y - 22);
      target.lineTo(W / 2 + 42, y - 22);
      target.lineTo(W / 2 + 56, y + 22);
      target.lineTo(W / 2 - 56, y + 22);
      target.closePath();
      target.fill();
    };
    drawInlay(ctx, 'rgba(218, 178, 98, 0.24)');
    drawInlay(rCtx, '#242424'); // polished pearloid catches light
    drawInlay(hCtx, '#989898');
  }

  // Beveled metallic fret wires & measure bars
  for (let y = 0; y < H; y += 256) {
    const isMeasure = y % 512 === 0;
    const thick = isMeasure ? 10 : 6;

    // Crevice AO around fret wire
    const aoGrad = aCtx.createLinearGradient(0, y - 14, 0, y + thick + 16);
    aoGrad.addColorStop(0, 'rgba(242,242,242,0)');
    aoGrad.addColorStop(0.45, 'rgba(30,30,30,0.65)');
    aoGrad.addColorStop(0.55, 'rgba(30,30,30,0.65)');
    aoGrad.addColorStop(1, 'rgba(242,242,242,0)');
    aCtx.fillStyle = aoGrad;
    aCtx.fillRect(0, y - 14, W, thick + 30);

    const barGrad = ctx.createLinearGradient(0, y, 0, y + thick);
    if (isMeasure) {
      barGrad.addColorStop(0, '#8a6922');
      barGrad.addColorStop(0.4, '#e9c779');
      barGrad.addColorStop(1, '#4a3510');
    } else {
      barGrad.addColorStop(0, '#626875');
      barGrad.addColorStop(0.4, '#d2d8e4');
      barGrad.addColorStop(1, '#262930');
    }
    ctx.fillStyle = barGrad;
    ctx.fillRect(0, y, W, thick);

    hCtx.fillStyle = '#efefef';
    hCtx.fillRect(0, y, W, thick);
    rCtx.fillStyle = '#222222';
    rCtx.fillRect(0, y, W, thick);
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = anisotropy;

  const normalMap = buildNormalFromHeight(heightCanvas, 2.2);
  normalMap.wrapS = THREE.ClampToEdgeWrapping;
  normalMap.anisotropy = anisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = anisotropy;

  const aoMap = new THREE.CanvasTexture(aoCanvas);
  aoMap.wrapS = THREE.ClampToEdgeWrapping;
  aoMap.wrapT = THREE.RepeatWrapping;
  aoMap.anisotropy = anisotropy;

  return { map, normalMap, roughnessMap, aoMap };
}

/**
 * High-res 512x512 pebbled black tolex PBR textures for classic tube amp cabinets.
 */
export function createTolexPbrTextures(anisotropy: number): PbrTextureSet {
  const S = 512;
  const albedo = document.createElement('canvas');
  albedo.width = S;
  albedo.height = S;
  const ctx = albedo.getContext('2d')!;

  const height = document.createElement('canvas');
  height.width = S;
  height.height = S;
  const hCtx = height.getContext('2d')!;

  const rough = document.createElement('canvas');
  rough.width = S;
  rough.height = S;
  const rCtx = rough.getContext('2d')!;

  const ao = document.createElement('canvas');
  ao.width = S;
  ao.height = S;
  const aCtx = ao.getContext('2d')!;

  ctx.fillStyle = '#121215';
  ctx.fillRect(0, 0, S, S);
  hCtx.fillStyle = '#404040';
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#b8b8b8';
  rCtx.fillRect(0, 0, S, S);
  aCtx.fillStyle = '#cccccc';
  aCtx.fillRect(0, 0, S, S);

  for (let i = 0; i < 6500; i += 1) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    const r = 1.6 + Math.random() * 2.8;
    const shade = 16 + Math.floor(Math.random() * 18);
    ctx.fillStyle = `rgb(${shade},${shade},${shade + 2})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    const hv = 135 + Math.floor(Math.random() * 95);
    hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
    hCtx.beginPath();
    hCtx.arc(x, y, r, 0, Math.PI * 2);
    hCtx.fill();

    const rv = 140 + Math.floor(Math.random() * 65);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.beginPath();
    rCtx.arc(x, y, r, 0, Math.PI * 2);
    rCtx.fill();

    aCtx.fillStyle = '#f5f5f5';
    aCtx.beginPath();
    aCtx.arc(x, y, r * 0.85, 0, Math.PI * 2);
    aCtx.fill();
  }

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.anisotropy = anisotropy;

  const normalMap = buildNormalFromHeight(height, 2.5);
  normalMap.repeat.set(2, 2);
  normalMap.anisotropy = anisotropy;

  const roughnessMap = new THREE.CanvasTexture(rough);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 2);

  const aoMap = new THREE.CanvasTexture(ao);
  aoMap.wrapS = THREE.RepeatWrapping;
  aoMap.wrapT = THREE.RepeatWrapping;
  aoMap.repeat.set(2, 2);

  return { map, normalMap, roughnessMap, aoMap };
}

/**
 * High-res 512x512 woven diamond amp grille PBR texture set.
 */
export function createAmpGrillePbrTextures(anisotropy: number): PbrTextureSet {
  const S = 512;
  const albedo = document.createElement('canvas');
  albedo.width = S;
  albedo.height = S;
  const ctx = albedo.getContext('2d')!;

  const height = document.createElement('canvas');
  height.width = S;
  height.height = S;
  const hCtx = height.getContext('2d')!;

  const rough = document.createElement('canvas');
  rough.width = S;
  rough.height = S;
  const rCtx = rough.getContext('2d')!;

  const ao = document.createElement('canvas');
  ao.width = S;
  ao.height = S;
  const aCtx = ao.getContext('2d')!;

  ctx.fillStyle = '#0f0e0c';
  ctx.fillRect(0, 0, S, S);
  hCtx.fillStyle = '#303030';
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#c8c8c8';
  rCtx.fillRect(0, 0, S, S);
  aCtx.fillStyle = '#5a5a5a';
  aCtx.fillRect(0, 0, S, S);

  const step = 16;
  ctx.lineWidth = 3.2;
  hCtx.lineWidth = 3.4;
  rCtx.lineWidth = 3;
  aCtx.lineWidth = 3.5;

  for (let i = -S; i < S * 2; i += step) {
    ctx.strokeStyle = i % 32 === 0 ? '#3a3226' : '#26211a';
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + S, S);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i, S);
    ctx.lineTo(i + S, 0);
    ctx.stroke();

    hCtx.strokeStyle = '#cfcfcf';
    hCtx.beginPath();
    hCtx.moveTo(i, 0);
    hCtx.lineTo(i + S, S);
    hCtx.stroke();
    hCtx.beginPath();
    hCtx.moveTo(i, S);
    hCtx.lineTo(i + S, 0);
    hCtx.stroke();

    rCtx.strokeStyle = '#888888';
    rCtx.beginPath();
    rCtx.moveTo(i, 0);
    rCtx.lineTo(i + S, S);
    rCtx.stroke();

    aCtx.strokeStyle = '#f2f2f2';
    aCtx.beginPath();
    aCtx.moveTo(i, 0);
    aCtx.lineTo(i + S, S);
    aCtx.stroke();
    aCtx.beginPath();
    aCtx.moveTo(i, S);
    aCtx.lineTo(i + S, 0);
    aCtx.stroke();
  }

  // Subtle edge cabinet shadow inside grille
  const edgeGrad = aCtx.createRadialGradient(S / 2, S / 2, S * 0.28, S / 2, S / 2, S * 0.68);
  edgeGrad.addColorStop(0, 'rgba(0,0,0,0)');
  edgeGrad.addColorStop(1, 'rgba(0,0,0,0.68)');
  aCtx.fillStyle = edgeGrad;
  aCtx.fillRect(0, 0, S, S);

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = anisotropy;

  const normalMap = buildNormalFromHeight(height, 2.8);
  normalMap.anisotropy = anisotropy;

  const roughnessMap = new THREE.CanvasTexture(rough);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;

  const aoMap = new THREE.CanvasTexture(ao);
  aoMap.wrapS = THREE.RepeatWrapping;
  aoMap.wrapT = THREE.RepeatWrapping;

  return { map, normalMap, roughnessMap, aoMap };
}

/**
 * High-res 512x512 brushed dark stage floor PBR textures with subtle panel seams & AO.
 */
export function createStageFloorPbrTextures(anisotropy: number): PbrTextureSet {
  const S = 512;
  const albedo = document.createElement('canvas');
  albedo.width = S;
  albedo.height = S;
  const ctx = albedo.getContext('2d')!;

  const height = document.createElement('canvas');
  height.width = S;
  height.height = S;
  const hCtx = height.getContext('2d')!;

  const rough = document.createElement('canvas');
  rough.width = S;
  rough.height = S;
  const rCtx = rough.getContext('2d')!;

  const ao = document.createElement('canvas');
  ao.width = S;
  ao.height = S;
  const aCtx = ao.getContext('2d')!;

  ctx.fillStyle = '#0c0e13';
  ctx.fillRect(0, 0, S, S);
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#585858'; // semi-gloss dark stage deck for crisp reflections
  rCtx.fillRect(0, 0, S, S);
  aCtx.fillStyle = '#eaeaea';
  aCtx.fillRect(0, 0, S, S);

  // Scuff marks & brushed steel micro-variation
  for (let i = 0; i < 1100; i += 1) {
    const x = Math.random() * S;
    const y = Math.random() * S;
    const len = 18 + Math.random() * 80;
    const alpha = Math.random() * 0.045;
    ctx.fillStyle = `rgba(180,195,215,${alpha})`;
    ctx.fillRect(x, y, len, 1.5);
    const rv = 55 + Math.floor(Math.random() * 90);
    rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.45)`;
    rCtx.fillRect(x, y, len, 4);
  }

  // Stage deck plate seams with contact AO
  for (let p = 0; p < S; p += 256) {
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(p, 0, 3, S);
    ctx.fillRect(0, p, S, 3);
    hCtx.fillStyle = '#181818';
    hCtx.fillRect(p, 0, 4, S);
    hCtx.fillRect(0, p, S, 4);
    aCtx.fillStyle = '#484848';
    aCtx.fillRect(p - 6, 0, 14, S);
    aCtx.fillRect(0, p - 6, S, 14);
  }

  const map = new THREE.CanvasTexture(albedo);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(14, 14);
  map.anisotropy = anisotropy;

  const normalMap = buildNormalFromHeight(height, 1.8);
  normalMap.repeat.set(14, 14);
  normalMap.anisotropy = anisotropy;

  const roughnessMap = new THREE.CanvasTexture(rough);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(14, 14);

  const aoMap = new THREE.CanvasTexture(ao);
  aoMap.wrapS = THREE.RepeatWrapping;
  aoMap.wrapT = THREE.RepeatWrapping;
  aoMap.repeat.set(14, 14);

  return { map, normalMap, roughnessMap, aoMap };
}

/**
 * Soft radial contact-shadow decal texture for grounding notes, receptors, and amp stacks.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const S = 128;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(S / 2, S / 2, 4, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.78)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.34)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Constructs a miniature lit rock-stage environment scene baked into PMREM
 * so metallic chrome rails, brass trim, stage floor, and gem domes receive
 * physically grounded Global Illumination irradiance and realistic reflections.
 */
export function createRockStageEnvironmentMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x090d16);

  // Dark cool arena shell
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(28, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0x0b1220, side: THREE.BackSide }),
  );
  envScene.add(dome);

  // Warm overhead amber light truss strips (create crisp specular streaks on gems & chrome!)
  const amberStripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 2.5, 0.85) });
  const warmWhiteMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 3.3, 2.8) });
  const coolBlueMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.85, 1.85, 3.6) });

  const overhead1 = new THREE.Mesh(new THREE.BoxGeometry(16, 0.6, 1.4), amberStripMat);
  overhead1.position.set(0, 12, -8);
  envScene.add(overhead1);

  const overhead2 = new THREE.Mesh(new THREE.BoxGeometry(14, 0.5, 1.2), warmWhiteMat);
  overhead2.position.set(0, 11, 6);
  envScene.add(overhead2);

  // Left/right side stage bounce walls for realistic Fresnel color separation
  const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(24, 14), coolBlueMat);
  leftWall.position.set(-14, 4, -4);
  leftWall.rotation.y = Math.PI / 2;
  envScene.add(leftWall);

  const rightWall = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 14),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.25, 0.35) }),
  );
  rightWall.position.set(14, 4, -4);
  rightWall.rotation.y = -Math.PI / 2;
  envScene.add(rightWall);

  // Subtle warm floor bounce
  const floorBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(36, 36),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.28, 0.18, 0.08) }),
  );
  floorBounce.rotation.x = -Math.PI / 2;
  floorBounce.position.y = -6;
  envScene.add(floorBounce);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileCubemapShader();
  const rt = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();

  // Cleanup temp geometries/materials
  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      if (obj.material instanceof THREE.Material) obj.material.dispose();
    }
  });

  return rt.texture;
}
