import * as THREE from 'three';
import type { CharacterAppearance } from '../types/game';

export interface ProceduralPbrSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function configureTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeatX > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeatY > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (repeatX > 1 || repeatY > 1) tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Fast deterministic pseudo-random helper so textures look consistent across rebuilds
function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * High-resolution 512x512 GH3 (PS2/PS3) painterly stylized face texture set.
 * Designed for UV-mapped sculpted head geometry with 3D nose, brows, eyes & lips overlaid.
 */
export function createGh3FaceTextures(
  skinHex: string,
  faceStyle: CharacterAppearance['faceStyle'],
): ProceduralPbrSet {
  const size = 512;
  const [cMap, ctx] = makeCanvas(size, size);
  const [cBump, bCtx] = makeCanvas(size, size);
  const [cRough, rCtx] = makeCanvas(size, size);
  const rand = seededRand(1337);

  // Base skin fill
  const baseSkin = faceStyle === 'corpse' ? '#e5e2dc' : skinHex;
  ctx.fillStyle = baseSkin;
  ctx.fillRect(0, 0, size, size);

  // Neutral bump & skin roughness base
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = faceStyle === 'corpse' ? '#b8b8b8' : '#a8a8a8';
  rCtx.fillRect(0, 0, size, size);

  // Subtle organic skin pore / grit noise for close-up PBR realism
  for (let i = 0; i < 2400; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.7 + rand() * 1.6;
    const dark = rand() > 0.5;
    ctx.fillStyle = dark ? 'rgba(0,0,0,0.025)' : 'rgba(255,245,235,0.02)';
    ctx.fillRect(x, y, r, r);
    bCtx.fillStyle = dark ? 'rgba(95,95,95,0.22)' : 'rgba(160,160,160,0.18)';
    bCtx.fillRect(x, y, r, r);
  }

  // Soft velvety sculpted cheekbone & temple AO shading (smooth matte vinyl style)
  const cheekL = ctx.createRadialGradient(188, 286, 12, 188, 286, 86);
  cheekL.addColorStop(0, 'rgba(20,10,10,0.22)');
  cheekL.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = cheekL;
  ctx.fillRect(92, 190, 190, 200);

  const cheekR = ctx.createRadialGradient(324, 286, 12, 324, 286, 86);
  cheekR.addColorStop(0, 'rgba(20,10,10,0.22)');
  cheekR.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = cheekR;
  ctx.fillRect(230, 190, 190, 200);

  // Subtle glabella & brow furrow AO (soft, not inked comic scratches)
  ctx.strokeStyle = 'rgba(28,14,12,0.24)';
  ctx.lineCap = 'round';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(242, 184);
  ctx.lineTo(250, 210);
  ctx.moveTo(270, 184);
  ctx.lineTo(262, 210);
  ctx.stroke();

  bCtx.strokeStyle = '#5c5c5c';
  bCtx.lineWidth = 4.5;
  bCtx.beginPath();
  bCtx.moveTo(242, 184);
  bCtx.lineTo(250, 210);
  bCtx.moveTo(270, 184);
  bCtx.lineTo(262, 210);
  bCtx.stroke();

  // Warm subsurface glow across bridge of nose & upper cheeks
  if (faceStyle !== 'corpse') {
    const blush = ctx.createRadialGradient(256, 258, 16, 256, 258, 128);
    blush.addColorStop(0, 'rgba(225,102,74,0.24)');
    blush.addColorStop(1, 'rgba(215,105,78,0)');
    ctx.fillStyle = blush;
    ctx.fillRect(104, 146, 304, 228);
  }

  // Deep recessed eye socket shading for dramatic stage depth
  for (const ex of [212, 300]) {
    const sock = ctx.createRadialGradient(ex, 222, 8, ex, 222, 54);
    sock.addColorStop(0, 'rgba(10,6,10,0.52)');
    sock.addColorStop(1, 'rgba(12,8,12,0)');
    ctx.fillStyle = sock;
    ctx.fillRect(ex - 58, 166, 116, 112);
  }

  // Soft forehead & under-jaw shadow gradient
  const topGrad = ctx.createLinearGradient(0, 0, 0, 145);
  topGrad.addColorStop(0, 'rgba(0,0,0,0.3)');
  topGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, size, 145);

  const chinGrad = ctx.createLinearGradient(0, 344, 0, size);
  chinGrad.addColorStop(0, 'rgba(0,0,0,0)');
  chinGrad.addColorStop(1, 'rgba(0,0,0,0.36)');
  ctx.fillStyle = chinGrad;
  ctx.fillRect(0, 344, size, 168);

  // Subtle stubble grain along jaw for clean & scar faces
  if (faceStyle === 'clean' || faceStyle === 'scar') {
    for (let i = 0; i < 640; i += 1) {
      const a = (rand() - 0.5) * 1.45;
      const rx = 256 + Math.sin(a) * (40 + rand() * 62);
      const ry = 315 + Math.cos(a) * (10 + rand() * 48) + rand() * 20;
      ctx.fillStyle = 'rgba(28,22,20,0.18)';
      ctx.fillRect(rx, ry, 1.5, 1.5);
      bCtx.fillStyle = 'rgba(65,65,65,0.28)';
      bCtx.fillRect(rx, ry, 1.5, 1.5);
    }
  }

  // Iconic sharp black-metal corpse paint spikes & face paints
  if (faceStyle === 'corpse') {
    ctx.fillStyle = '#0e0c0d';
    // Dramatic pointed vertical spikes framing eyes & forehead
    for (const dir of [-1, 1]) {
      const cx = 256 + dir * 48;
      ctx.beginPath();
      // Upper outer spike sweeping high up forehead
      ctx.moveTo(cx + dir * 26, 152);
      ctx.lineTo(cx + dir * 44, 214);
      // Long razor cheek spike sweeping down beside jaw
      ctx.lineTo(cx + dir * 22, 314);
      ctx.lineTo(cx + dir * 8, 250);
      ctx.lineTo(cx - dir * 10, 294);
      ctx.lineTo(cx - dir * 18, 232);
      // Inner sharp brow spike pointing up toward center forehead
      ctx.lineTo(cx - dir * 28, 174);
      ctx.lineTo(cx - dir * 6, 204);
      ctx.lineTo(cx + dir * 2, 166);
      ctx.lineTo(cx + dir * 14, 198);
      ctx.closePath();
      ctx.fill();
    }
    // Thin sharp center forehead spike
    ctx.beginPath();
    ctx.moveTo(256, 160);
    ctx.lineTo(246, 208);
    ctx.lineTo(256, 196);
    ctx.lineTo(266, 208);
    ctx.closePath();
    ctx.fill();

    // Heavy matte blackened chin / jaw beard-mask framing fierce mouth & pale cheeks
    ctx.beginPath();
    ctx.moveTo(192, 304);
    ctx.quadraticCurveTo(228, 286, 256, 294);
    ctx.quadraticCurveTo(284, 286, 320, 304);
    ctx.lineTo(318, 430);
    ctx.quadraticCurveTo(256, 466, 194, 430);
    ctx.closePath();
    ctx.fill();

    // Upper brow-to-cheek dark tip on nose sides
    ctx.beginPath();
    ctx.moveTo(242, 266);
    ctx.lineTo(256, 252);
    ctx.lineTo(270, 266);
    ctx.lineTo(276, 298);
    ctx.lineTo(236, 298);
    ctx.closePath();
    ctx.fill();
  } else if (faceStyle === 'glam') {
    ctx.fillStyle = '#991b1b';
    ctx.beginPath();
    ctx.moveTo(286, 152);
    ctx.lineTo(348, 204);
    ctx.lineTo(318, 226);
    ctx.lineTo(356, 292);
    ctx.lineTo(286, 242);
    ctx.lineTo(306, 218);
    ctx.closePath();
    ctx.fill();
    rCtx.fillStyle = '#4f4f4f';
    rCtx.beginPath();
    rCtx.moveTo(286, 152);
    rCtx.lineTo(348, 204);
    rCtx.lineTo(318, 226);
    rCtx.lineTo(356, 292);
    rCtx.lineTo(286, 242);
    rCtx.lineTo(306, 218);
    rCtx.closePath();
    rCtx.fill();

    ctx.fillStyle = '#18181c';
    ctx.beginPath();
    ctx.ellipse(212, 224, 34, 20, -0.14, 0, Math.PI * 2);
    ctx.fill();
  } else if (faceStyle === 'scar') {
    ctx.strokeStyle = '#6f1d1d';
    ctx.lineWidth = 6.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(196, 178);
    ctx.lineTo(224, 302);
    ctx.stroke();

    bCtx.strokeStyle = '#262626';
    bCtx.lineWidth = 7;
    bCtx.beginPath();
    bCtx.moveTo(196, 178);
    bCtx.lineTo(224, 302);
    bCtx.stroke();

    ctx.strokeStyle = '#c83e3b';
    ctx.lineWidth = 2.6;
    for (let i = 0; i < 4; i += 1) {
      const sy = 198 + i * 26;
      const sx = 200 + i * 6;
      ctx.beginPath();
      ctx.moveTo(sx - 9, sy - 2);
      ctx.lineTo(sx + 9, sy + 2);
      ctx.stroke();
    }
  }

  // Oily specular highlight zones on forehead & cheekbones (GH3 PS3 skin response)
  for (const [hx, hy, hr] of [[256, 165, 58], [212, 258, 32], [300, 258, 32]]) {
    const g = rCtx.createRadialGradient(hx, hy, 4, hx, hy, hr);
    g.addColorStop(0, 'rgba(72,72,72,0.72)');
    g.addColorStop(1, 'rgba(168,168,168,0)');
    rCtx.fillStyle = g;
    rCtx.fillRect(hx - hr, hy - hr, hr * 2, hr * 2);
  }

  const map = configureTex(cMap, true);
  const bumpMap = configureTex(cBump, false);
  const roughnessMap = configureTex(cRough, false);
  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Pebbled leather texture with bold stylized ink crease wrinkles, edge wear & stitched seams
 * for GH3 biker jackets, gothic coats & chunky combat/skate boots.
 */
export function createLeatherPbrSet(colorHex: string, repeat = 2): ProceduralPbrSet {
  const size = 256;
  const [cMap, ctx] = makeCanvas(size, size);
  const [cBump, bCtx] = makeCanvas(size, size);
  const [cRough, rCtx] = makeCanvas(size, size);
  const rand = seededRand(4049);

  ctx.fillStyle = colorHex;
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#686868';
  rCtx.fillRect(0, 0, size, size);

  // Pebbled leather grain
  for (let i = 0; i < 1800; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 1.1 + rand() * 2.1;
    const bright = rand() > 0.45;
    ctx.fillStyle = bright ? 'rgba(255,255,255,0.048)' : 'rgba(0,0,0,0.12)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    bCtx.fillStyle = bright ? '#a2a2a2' : '#505050';
    bCtx.beginPath();
    bCtx.arc(x, y, r, 0, Math.PI * 2);
    bCtx.fill();

    rCtx.fillStyle = bright ? '#4c4c4c' : '#969696';
    rCtx.fillRect(x, y, r, r);
  }

  // Bold GH3 painterly sleeve/jacket fold creases + highlight lips
  for (let i = 0; i < 18; i += 1) {
    const y0 = rand() * size;
    const amp = 14 + rand() * 28;
    const cx = size * 0.5;
    const cy = y0 + (rand() - 0.5) * amp;
    const y1 = y0 + (rand() - 0.5) * 20;
    ctx.strokeStyle = 'rgba(0,0,0,0.38)';
    ctx.lineWidth = 2.6 + rand() * 2.4;
    ctx.beginPath();
    ctx.moveTo(0, y0);
    ctx.quadraticCurveTo(cx, cy, size, y1);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,235,210,0.10)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, y0 - 2.4);
    ctx.quadraticCurveTo(cx, cy - 2.4, size, y1 - 2.4);
    ctx.stroke();

    bCtx.strokeStyle = '#2c2c2c';
    bCtx.lineWidth = 3.5;
    bCtx.beginPath();
    bCtx.moveTo(0, y0);
    bCtx.quadraticCurveTo(cx, cy, size, y1);
    bCtx.stroke();
  }

  // Double stitched contrast seam lines
  ctx.strokeStyle = 'rgba(225,205,170,0.28)';
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(124, 0);
  ctx.lineTo(124, size);
  ctx.moveTo(132, 0);
  ctx.lineTo(132, size);
  ctx.stroke();

  const map = configureTex(cMap, true, repeat, repeat);
  const bumpMap = configureTex(cBump, false, repeat, repeat);
  const roughnessMap = configureTex(cRough, false, repeat, repeat);
  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Diagonal twill denim texture with bold distress fading and reinforced seams for battle vests.
 */
export function createDenimPbrSet(colorHex: string, repeat = 2): ProceduralPbrSet {
  const size = 256;
  const [cMap, ctx] = makeCanvas(size, size);
  const [cBump, bCtx] = makeCanvas(size, size);
  const [cRough, rCtx] = makeCanvas(size, size);
  const rand = seededRand(8111);

  ctx.fillStyle = colorHex;
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#d0d0d0';
  rCtx.fillRect(0, 0, size, size);

  for (let i = -size; i < size * 2; i += 4) {
    ctx.strokeStyle = i % 8 === 0 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.12)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();

    bCtx.strokeStyle = i % 8 === 0 ? '#a4a4a4' : '#585858';
    bCtx.lineWidth = 1.4;
    bCtx.beginPath();
    bCtx.moveTo(i, 0);
    bCtx.lineTo(i + size, size);
    bCtx.stroke();
  }

  // Painted GH3 distress patches & amber-warm contrast seams
  for (let i = 0; i < 8; i += 1) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rad = 28 + rand() * 48;
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad);
    g.addColorStop(0, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }

  ctx.strokeStyle = 'rgba(218,165,88,0.42)';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(10, 10, size - 20, size - 20);
  ctx.setLineDash([]);

  const map = configureTex(cMap, true, repeat, repeat);
  const bumpMap = configureTex(cBump, false, repeat, repeat);
  const roughnessMap = configureTex(cRough, false, repeat, repeat);
  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Stylized ripped GH3 rock denim jeans texture with vertical acid-wash fade, bold dark crease
 * folds, horizontal knee/thigh tears exposing skin, and bright frayed cotton threads.
 */
export function createRippedDenimPbrSet(colorHex: string, skinHex: string): ProceduralPbrSet {
  const size = 512;
  const [cMap, ctx] = makeCanvas(size, size);
  const [cBump, bCtx] = makeCanvas(size, size);
  const [cRough, rCtx] = makeCanvas(size, size);
  const rand = seededRand(5277);

  ctx.fillStyle = colorHex;
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#cfcfcf';
  rCtx.fillRect(0, 0, size, size);

  // Diagonal twill denim weave
  for (let i = -size; i < size * 2; i += 4) {
    ctx.strokeStyle = i % 8 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.12)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();

    bCtx.strokeStyle = i % 8 === 0 ? '#9e9e9e' : '#5c5c5c';
    bCtx.lineWidth = 1.4;
    bCtx.beginPath();
    bCtx.moveTo(i, 0);
    bCtx.lineTo(i + size, size);
    bCtx.stroke();
  }

  // Acid-wash vertical highlight bands simulating strong PS2/PS3 comic denim lighting
  for (const hx of [128, 384]) {
    const wash = ctx.createLinearGradient(hx - 110, 0, hx + 110, 0);
    wash.addColorStop(0, 'rgba(0,0,0,0.38)');
    wash.addColorStop(0.5, 'rgba(220,235,255,0.22)');
    wash.addColorStop(1, 'rgba(0,0,0,0.38)');
    ctx.fillStyle = wash;
    ctx.fillRect(hx - 110, 0, 220, size);
  }

  // Stylized inked denim fold whiskers
  for (let i = 0; i < 22; i += 1) {
    const y = rand() * size;
    const x0 = rand() * size;
    const w = 48 + rand() * 88;
    ctx.strokeStyle = 'rgba(0,0,0,0.44)';
    ctx.lineWidth = 3 + rand() * 2;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.quadraticCurveTo(x0 + w * 0.5, y + (rand() - 0.5) * 18, x0 + w, y + (rand() - 0.5) * 12);
    ctx.stroke();
  }

  // Iconic ripped knee & thigh gashes with warm skin peeking behind frayed white cotton threads
  const rips = [
    { cx: 128, cy: 190, w: 98, h: 36 },
    { cx: 138, cy: 310, w: 112, h: 52 },
    { cx: 384, cy: 255, w: 104, h: 44 },
    { cx: 374, cy: 365, w: 86, h: 28 },
  ];
  for (const rip of rips) {
    // Dark recessed lip around tear
    ctx.fillStyle = 'rgba(8,8,12,0.72)';
    ctx.beginPath();
    ctx.ellipse(rip.cx, rip.cy, rip.w * 0.56, rip.h * 0.62, -0.05, 0, Math.PI * 2);
    ctx.fill();

    // Skin showing through rip
    ctx.fillStyle = skinHex;
    ctx.beginPath();
    ctx.ellipse(rip.cx, rip.cy, rip.w * 0.46, rip.h * 0.42, -0.04, 0, Math.PI * 2);
    ctx.fill();

    bCtx.fillStyle = '#242424';
    bCtx.beginPath();
    bCtx.ellipse(rip.cx, rip.cy, rip.w * 0.48, rip.h * 0.45, -0.04, 0, Math.PI * 2);
    bCtx.fill();

    // Inner tear shadow
    const sh = ctx.createLinearGradient(rip.cx, rip.cy - rip.h * 0.5, rip.cx, rip.cy + rip.h * 0.5);
    sh.addColorStop(0, 'rgba(0,0,0,0.45)');
    sh.addColorStop(0.5, 'rgba(0,0,0,0)');
    sh.addColorStop(1, 'rgba(0,0,0,0.32)');
    ctx.fillStyle = sh;
    ctx.beginPath();
    ctx.ellipse(rip.cx, rip.cy, rip.w * 0.46, rip.h * 0.42, -0.04, 0, Math.PI * 2);
    ctx.fill();

    // Frayed pale cotton horizontal threads spanning across the rip
    ctx.strokeStyle = 'rgba(232,238,245,0.88)';
    for (let t = 0; t < 7; t += 1) {
      const ty = rip.cy - rip.h * 0.34 + t * (rip.h * 0.115);
      ctx.lineWidth = 1.6 + rand() * 1.4;
      ctx.beginPath();
      ctx.moveTo(rip.cx - rip.w * 0.48, ty);
      ctx.quadraticCurveTo(rip.cx, ty + (rand() - 0.5) * 8, rip.cx + rip.w * 0.48, ty + (rand() - 0.5) * 5);
      ctx.stroke();
    }
  }

  // Heavy contrast outer denim seam stripe
  ctx.strokeStyle = 'rgba(12,12,18,0.68)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(256, 0);
  ctx.lineTo(256, size);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(218,165,88,0.42)';
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.moveTo(248, 0);
  ctx.lineTo(248, size);
  ctx.moveTo(264, 0);
  ctx.lineTo(264, size);
  ctx.stroke();
  ctx.setLineDash([]);

  const map = configureTex(cMap, true);
  const bumpMap = configureTex(cBump, false);
  const roughnessMap = configureTex(cRough, false);
  return {
    map,
    bumpMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/**
 * Bold GH3 graphic rock t-shirt texture featuring distressed skull + dagger + gothic rock banner.
 * Directly inspired by Axel Steel's iconic stage tee underneath an open battle vest.
 */
export function createBandTeeTexture(baseColorHex: string): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const rand = seededRand(6661);

  // Dark base cotton jersey
  ctx.fillStyle = baseColorHex;
  ctx.fillRect(0, 0, size, size);

  // Subtle fabric fold shadows
  for (let i = 0; i < 10; i += 1) {
    const x = rand() * size;
    const g = ctx.createLinearGradient(x - 36, 0, x + 36, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, 'rgba(0,0,0,0.32)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - 36, 0, 72, size);
  }

  // Arched distressed metal lettering across chest
  ctx.save();
  ctx.translate(256, 138);
  ctx.fillStyle = '#ece6d8';
  ctx.strokeStyle = '#0c0c10';
  ctx.lineWidth = 6;
  ctx.font = 'bold 58px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeText('RIFF FORGE', 0, 0);
  ctx.fillText('RIFF FORGE', 0, 0);
  ctx.restore();

  // Horizontal gothic crest banner lines
  ctx.strokeStyle = '#c8c0ad';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(118, 174);
  ctx.lineTo(394, 174);
  ctx.stroke();

  // Large iconic GH3 distressed skull pierced by vertical dagger
  ctx.save();
  ctx.translate(256, 290);
  // Dagger blade top & bottom
  ctx.fillStyle = '#cbd5e1';
  ctx.strokeStyle = '#09090d';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(0, -112);
  ctx.lineTo(14, -74);
  ctx.lineTo(10, 128);
  ctx.lineTo(0, 152);
  ctx.lineTo(-10, 128);
  ctx.lineTo(-14, -74);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Crossguard
  ctx.fillStyle = '#d9b05a';
  ctx.fillRect(-44, -84, 88, 14);
  ctx.strokeRect(-44, -84, 88, 14);

  // Skull cranium
  ctx.fillStyle = '#f1ede4';
  ctx.beginPath();
  ctx.arc(0, -6, 78, Math.PI * 0.86, Math.PI * 0.14, false);
  ctx.lineTo(52, 62);
  ctx.lineTo(38, 92);
  ctx.lineTo(-38, 92);
  ctx.lineTo(-52, 62);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Fierce dark sockets & nose cavity
  ctx.fillStyle = '#0c0c10';
  ctx.beginPath();
  ctx.ellipse(-28, -4, 21, 26, -0.18, 0, Math.PI * 2);
  ctx.ellipse(28, -4, 21, 26, 0.18, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, 18);
  ctx.lineTo(-13, 44);
  ctx.lineTo(13, 44);
  ctx.closePath();
  ctx.fill();
  // Grinning tooth slits
  for (let i = -2; i <= 2; i += 1) {
    ctx.fillRect(i * 13 - 2, 58, 4, 28);
  }
  ctx.restore();

  // Distressed vintage print speckles so it looks screen-printed & worn
  ctx.fillStyle = baseColorHex;
  for (let i = 0; i < 620; i += 1) {
    const x = 96 + rand() * 320;
    const y = 90 + rand() * 350;
    const r = 1 + rand() * 3.4;
    ctx.globalAlpha = 0.25 + rand() * 0.4;
    ctx.fillRect(x, y, r, r);
  }
  ctx.globalAlpha = 1;

  return configureTex(canvas, true);
}

/**
 * Directional hair strand albedo + bump texture with darker roots transitioning to luminous tips
 * so sculpted GH3 hair locks catch dual amber/cyan/green stage rim light richly.
 */
export function createHairStrandPbrSet(
  colorHex: string,
  tipHex?: string,
): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture; dispose: () => void } {
  const size = 256;
  const [cMap, ctx] = makeCanvas(size, size);
  const [cBump, bCtx] = makeCanvas(size, size);
  const rand = seededRand(9001);

  const rootCol = new THREE.Color(colorHex).multiplyScalar(0.62);
  const endCol = tipHex ? new THREE.Color(tipHex) : new THREE.Color(colorHex).offsetHSL(0, 0.08, 0.14);
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, `#${rootCol.getHexString()}`);
  grad.addColorStop(0.55, colorHex);
  grad.addColorStop(1, `#${endCol.getHexString()}`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  for (let x = 0; x < size; x += 2) {
    const bright = rand() > 0.44;
    ctx.fillStyle = bright ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.28)';
    ctx.fillRect(x, 0, 1 + rand() * 1.6, size);

    bCtx.fillStyle = bright ? '#c0c0c0' : '#404040';
    bCtx.fillRect(x, 0, 1.4, size);
  }

  const map = configureTex(cMap, true, 1, 1);
  const bumpMap = configureTex(cBump, false, 1, 1);
  return {
    map,
    bumpMap,
    dispose: () => {
      map.dispose();
      bumpMap.dispose();
    },
  };
}

/**
 * Vintage woven patch emblem texture (skull/lightning/star) for battle vests and leather jackets.
 */
export function createRockPatchTexture(variant: 'skull' | 'bolt'): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  ctx.fillStyle = '#131317';
  ctx.fillRect(0, 0, 128, 128);

  // Stitched amber/cream border
  ctx.strokeStyle = '#d9b05a';
  ctx.lineWidth = 6;
  ctx.setLineDash([7, 4]);
  ctx.strokeRect(8, 8, 112, 112);
  ctx.setLineDash([]);

  if (variant === 'bolt') {
    ctx.fillStyle = '#eab308';
    ctx.beginPath();
    ctx.moveTo(74, 18);
    ctx.lineTo(36, 70);
    ctx.lineTo(62, 70);
    ctx.lineTo(50, 112);
    ctx.lineTo(94, 56);
    ctx.lineTo(66, 56);
    ctx.closePath();
    ctx.fill();
  } else {
    // Stylized GH3 rock skull emblem
    ctx.fillStyle = '#f1f5f9';
    ctx.beginPath();
    ctx.arc(64, 56, 28, Math.PI * 0.85, Math.PI * 0.15, false);
    ctx.lineTo(80, 92);
    ctx.lineTo(48, 92);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#111216';
    ctx.beginPath();
    ctx.ellipse(52, 54, 7, 9, -0.15, 0, Math.PI * 2);
    ctx.ellipse(76, 54, 7, 9, 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(64, 64);
    ctx.lineTo(59, 75);
    ctx.lineTo(69, 75);
    ctx.closePath();
    ctx.fill();
    for (let i = -1; i <= 1; i += 1) {
      ctx.fillRect(62 + i * 9, 82, 4, 10);
    }
  }

  return configureTex(canvas, true);
}
