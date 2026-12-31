import * as THREE from 'three';
import type {
  CharacterAppearance,
  CharacterGuitarShape,
  CharacterMetalTone,
} from '../types/game';
import type { RockstarRigBones } from './mocapAnimations';
import {
  createBandTeeTexture,
  createDenimPbrSet,
  createGh3FaceTextures,
  createHairStrandPbrSet,
  createLeatherPbrSet,
  createRippedDenimPbrSet,
  createRockPatchTexture,
} from './rockstarTextures';

/**
 * Soft-matte sculpted vinyl/clay shader: removes harsh comic ink outlines and fake neon rim stripes,
 * replacing them with a gentle velvety Fresnel sheen and soft warm stage backlight wrap.
 */
export function applySoftMatteVinylShader<T extends THREE.MeshStandardMaterial>(
  mat: T,
  sheenStrength = 0.18,
  warmWrap = 0.24,
  cacheTag = 'matte-vinyl',
): T {
  const prevCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uVelvetSheen = { value: sheenStrength };
    shader.uniforms.uWarmWrap = { value: warmWrap };
    shader.fragmentShader =
      `uniform float uVelvetSheen;\nuniform float uWarmWrap;\n` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <tonemapping_fragment>',
      `
        vec3 mvViewDir = normalize(vViewPosition);
        vec3 mvNorm = normalize(normal);
        float mvNdotV = clamp(dot(mvNorm, mvViewDir), 0.0, 1.0);
        float mvFresnel = pow(1.0 - mvNdotV, 2.75);
        // Subtle warm backlit wrap peaking across shoulders, hair edge & top contours
        float mvBackMask = smoothstep(-0.25, 0.85, mvNorm.y * 0.65 - mvNorm.z * 0.35 + abs(mvNorm.x) * 0.4);
        vec3 mvWarmTint = vec3(1.0, 0.84, 0.58);
        vec3 mvSoftLift = mix(vec3(0.92, 0.90, 0.88), mvWarmTint, mvBackMask * 0.85);
        gl_FragColor.rgb += mvSoftLift * mvFresnel * (uVelvetSheen + uWarmWrap * mvBackMask * 0.45);
        #include <tonemapping_fragment>
      `,
    );
  };
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  const sig = `${cacheTag}-s${sheenStrength.toFixed(2)}-w${warmWrap.toFixed(2)}`;
  mat.customProgramCacheKey = () => (prevKey ? `${prevKey()}|${sig}` : sig);
  mat.needsUpdate = true;
  return mat;
}

export interface BuiltRockstar {
  bones: RockstarRigBones;
  dispose: () => void;
}

function getMetalHex(tone: CharacterMetalTone): number {
  if (tone === 'gold') return 0xdcb358;
  if (tone === 'dark') return 0x3b404d;
  return 0xdce1ea;
}

/**
 * Generates a tapered organic tube along a CatmullRomCurve3 — ideal for sculpted GH3 hair locks,
 * dreads, bandana tails, horns, and draped flannel sleeves.
 */
function createTaperedTubeGeo(
  points: THREE.Vector3[],
  baseRadius: number,
  tipRadius: number,
  tubularSegments = 12,
  radialSegments = 7,
  flatX = 1.0,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, tubularSegments, 1, radialSegments, false);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const center = new THREE.Vector3();
  const v = new THREE.Vector3();

  for (let i = 0; i <= tubularSegments; i += 1) {
    const t = i / tubularSegments;
    curve.getPointAt(t, center);
    // Smooth swell near root, crisp sharp taper near tip
    const r = THREE.MathUtils.lerp(baseRadius, tipRadius, Math.pow(t, 0.85)) * (1 + Math.sin(t * Math.PI) * 0.14);
    for (let j = 0; j <= radialSegments; j += 1) {
      const idx = i * (radialSegments + 1) + j;
      v.fromBufferAttribute(pos, idx).sub(center);
      v.x *= r * flatX;
      v.y *= r;
      v.z *= r;
      v.add(center);
      pos.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a smooth sculpted organic limb segment using LatheGeometry with optional elliptical squash.
 */
function createLimbGeo(
  length: number,
  topR: number,
  midR: number,
  botR: number,
  scaleX = 1.0,
  scaleZ = 1.0,
  radialSegments = 14,
): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.002, 0),
    new THREE.Vector2(botR * 0.92, length * 0.04),
    new THREE.Vector2(botR, length * 0.16),
    new THREE.Vector2(midR, length * 0.54),
    new THREE.Vector2(topR, length * 0.86),
    new THREE.Vector2(topR * 0.9, length * 0.97),
    new THREE.Vector2(0.002, length),
  ];
  const geo = new THREE.LatheGeometry(pts, radialSegments);
  if (scaleX !== 1 || scaleZ !== 1) geo.scale(scaleX, 1, scaleZ);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted GH3 PS2/PS3 stylized head: angular jaw, defined chin, high cheekbones, subtle brow & front UVs.
 */
function createSculptedHeadGeo(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.14, 24, 20);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    const nx = v.x / 0.14;
    const ny = v.y / 0.14;
    const nz = v.z / 0.14;

    // Tall narrow elongated stylized vinyl rocker head proportions
    v.y *= 1.28;
    v.x *= 0.85;
    v.z *= 0.99;

    // Angular sculpted jaw tapering toward defined chin
    if (ny < 0.02) {
      const jawT = Math.min(1, (-ny + 0.02) / 1.02);
      const pinch = 1 - Math.pow(jawT, 1.08) * 0.34;
      v.x *= pinch;
      if (nz > 0) {
        // Long angular chin projecting cleanly forward
        v.z += Math.pow(jawT, 1.35) * (1 - Math.min(1, Math.abs(nx) * 1.45)) * 0.024;
      } else {
        v.z *= 1 - jawT * 0.28;
      }
    }

    // Subtle hollowed cheeks below cheekbones for sculptural read
    if (ny > -0.45 && ny < 0.05 && nz > 0.15) {
      const hollowMask =
        Math.exp(-Math.pow((ny + 0.22) / 0.19, 2)) *
        Math.exp(-Math.pow((Math.abs(nx) - 0.52) / 0.26, 2));
      v.x -= Math.sign(nx) * hollowMask * 0.008;
      v.z -= hollowMask * 0.007;
    }

    // High cheekbones catching soft top/back key light
    if (ny > -0.18 && ny < 0.24 && nz > 0.15) {
      const cheekMask =
        Math.exp(-Math.pow((ny - 0.01) / 0.16, 2)) *
        Math.exp(-Math.pow((Math.abs(nx) - 0.54) / 0.26, 2));
      v.x += Math.sign(nx) * cheekMask * 0.013;
      v.z += cheekMask * 0.012;
    }

    // Subtle recessed eye sockets for deep expressive eyes
    if (ny > 0.02 && ny < 0.32 && nz > 0.45) {
      const socketMask =
        Math.exp(-Math.pow((ny - 0.15) / 0.11, 2)) *
        Math.exp(-Math.pow((Math.abs(nx) - 0.32) / 0.18, 2));
      v.z -= socketMask * 0.011;
    }

    // Smooth pronounced brow ridge overhanging sockets
    if (ny > 0.18 && ny < 0.46 && nz > 0.38) {
      const browMask = Math.exp(-Math.pow((ny - 0.29) / 0.11, 2));
      v.z += browMask * 0.013;
    }

    // Gentle flattening of forehead plane so hair parting sits flush
    if (nz > 0.55 && ny > -0.12 && ny < 0.42) {
      v.z = THREE.MathUtils.lerp(v.z, 0.13, 0.16);
    }

    pos.setXYZ(i, v.x, v.y, v.z);

    // Align UVs cleanly onto the front face (+Z maps to u=0.5, bottom chin v=0.1, top crown v=0.9)
    const u = Math.atan2(nx, nz) / (Math.PI * 2) + 0.5;
    const tv = ny * 0.5 + 0.5;
    uv.setXY(i, u, tv);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Stylized oversized GH3 articulated hand with palm, thumb, and 4 posed fingers.
 */
function buildSculptedHand(
  side: -1 | 1, // 1 = left (fretting), -1 = right (strumming)
  scale: number,
  skinMat: THREE.Material,
  metalMat: THREE.Material,
  track: <T extends THREE.BufferGeometry>(geo: T) => T,
  disposables: { dispose: () => void }[],
  isStrumming: boolean,
): { group: THREE.Group; setHorns: (horns: boolean) => void } {
  const hand = new THREE.Group();
  hand.scale.setScalar(scale * 1.28); // Iconic GH3 oversized expressive hands

  // Tapered sculpted muscular palm
  const palm = new THREE.Mesh(track(createLimbGeo(0.09, 0.047, 0.052, 0.038, 1.08, 0.56, 12)), skinMat);
  palm.position.y = -0.088;
  palm.castShadow = true;
  hand.add(palm);

  // Sculpted knuckle ridge
  const knuckle = new THREE.Mesh(track(new THREE.BoxGeometry(0.09, 0.02, 0.044)), skinMat);
  knuckle.position.set(0, -0.074, 0.002);
  hand.add(knuckle);

  const ringGeo = track(new THREE.TorusGeometry(0.0125, 0.0034, 6, 10));

  const fingerSpecs = [
    { x: -0.033, len: 0.074, curl: isStrumming ? 0.92 : 0.42 }, // index
    { x: -0.011, len: 0.08, curl: isStrumming ? 1.05 : 0.56 },  // middle
    { x: 0.011, len: 0.075, curl: isStrumming ? 1.12 : 0.62 },  // ring
    { x: 0.032, len: 0.066, curl: isStrumming ? 1.18 : 0.48 },  // pinky
  ];
  const segGeo1 = track(new THREE.CapsuleGeometry(0.0108, 0.034, 4, 7));
  const segGeo2 = track(new THREE.CapsuleGeometry(0.0088, 0.028, 4, 7));

  const fingerBases: THREE.Group[] = [];
  const fingerTips: THREE.Group[] = [];

  fingerSpecs.forEach((fs, idx) => {
    const fBase = new THREE.Group();
    fBase.position.set(fs.x * side, -0.084, 0.006);
    fBase.rotation.x = -fs.curl;
    fBase.rotation.z = (idx - 1.5) * 0.06 * side;

    const p1 = new THREE.Mesh(segGeo1, skinMat);
    p1.position.y = -0.021;
    fBase.add(p1);

    if (idx === 1 || idx === 2) {
      const ring = new THREE.Mesh(ringGeo, metalMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = -0.019;
      fBase.add(ring);
    }

    const p2Group = new THREE.Group();
    p2Group.position.set(0, -0.04, 0);
    p2Group.rotation.x = -fs.curl * 0.65;
    const p2 = new THREE.Mesh(segGeo2, skinMat);
    p2.position.y = -0.017;
    p2Group.add(p2);

    fBase.add(p2Group);
    hand.add(fBase);
    fingerBases.push(fBase);
    fingerTips.push(p2Group);
  });

  // Opposed thumb
  const thumb = new THREE.Group();
  thumb.position.set(-0.046 * side, -0.044, 0.016);
  thumb.rotation.set(-0.55, side * -0.4, side * -0.58);
  const tMesh = new THREE.Mesh(track(new THREE.CapsuleGeometry(0.0125, 0.042, 4, 7)), skinMat);
  tMesh.position.y = -0.025;
  thumb.add(tMesh);
  hand.add(thumb);

  // 3D amber/tortoise guitar pick gripped in strumming right hand
  let pickMesh: THREE.Mesh | null = null;
  if (isStrumming) {
    const pickShape = new THREE.Shape();
    pickShape.moveTo(0, 0.024);
    pickShape.quadraticCurveTo(0.022, 0.012, 0.015, -0.012);
    pickShape.quadraticCurveTo(0, -0.03, -0.015, -0.012);
    pickShape.quadraticCurveTo(-0.022, 0.012, 0, 0.024);
    const pickGeo = track(
      new THREE.ExtrudeGeometry(pickShape, { depth: 0.004, bevelEnabled: true, bevelSize: 0.001, bevelThickness: 0.001, bevelSegments: 1 }),
    );
    const pickMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.22, metalness: 0.25 });
    disposables.push(pickMat);
    pickMesh = new THREE.Mesh(pickGeo, pickMat);
    pickMesh.position.set(-0.026 * side, -0.105, 0.05);
    pickMesh.rotation.set(0.45, 0.25, -0.4);
    hand.add(pickMesh);
  }

  let currentHorns = false;
  const setHorns = (horns: boolean) => {
    if (!isStrumming || currentHorns === horns) return;
    currentHorns = horns;
    if (pickMesh) pickMesh.visible = !horns;
    if (horns) {
      // Iconic GH3 devil-horns gesture (🤘)
      fingerBases[0].rotation.set(-0.08, 0, -0.22 * side);
      fingerTips[0].rotation.x = -0.06;
      fingerBases[1].rotation.set(-1.55, 0, 0);
      fingerTips[1].rotation.x = -1.25;
      fingerBases[2].rotation.set(-1.62, 0, 0);
      fingerTips[2].rotation.x = -1.25;
      fingerBases[3].rotation.set(-0.08, 0, 0.26 * side);
      fingerTips[3].rotation.x = -0.08;
      thumb.rotation.set(-0.95, side * -0.95, side * -0.25);
    } else {
      fingerSpecs.forEach((fs, idx) => {
        fingerBases[idx].rotation.set(-fs.curl, 0, (idx - 1.5) * 0.06 * side);
        fingerTips[idx].rotation.x = -fs.curl * 0.65;
      });
      thumb.rotation.set(-0.55, side * -0.4, side * -0.58);
    }
  };

  return { group: hand, setHorns };
}

/**
 * Chunky oversized GH3 skate/combat boot inspired directly by Axel Steel's iconic footwear:
 * puffy collar & tongue, crisp white rubber toe-cap & midsole bumper, 3 buckled straps & dark lug sole.
 */
function buildPlatformBoot(
  limbScale: number,
  bootMat: THREE.Material,
  metalMat: THREE.Material,
  track: <T extends THREE.BufferGeometry>(geo: T) => T,
  disposables: { dispose: () => void }[],
): THREE.Group {
  const g = new THREE.Group();
  const s = limbScale * 1.1;

  const whiteRubberMat = applySoftMatteVinylShader(
    new THREE.MeshStandardMaterial({ color: 0xe6e4de, roughness: 0.72, metalness: 0.02 }),
    0.14,
    0.18,
    'boot-rubber',
  );
  const soleMat = new THREE.MeshStandardMaterial({ color: 0x0f1015, roughness: 0.92, metalness: 0.08 });
  disposables.push(whiteRubberMat, soleMat);

  // Padded upper shaft + puffy skate collar wrapping ankle
  const shaft = new THREE.Mesh(
    track(createLimbGeo(0.22, 0.095 * s, 0.092 * s, 0.086 * s, 1.0, 1.12, 14)),
    bootMat,
  );
  shaft.position.y = -0.43;
  shaft.castShadow = true;
  g.add(shaft);

  const collar = new THREE.Mesh(track(new THREE.TorusGeometry(0.092 * s, 0.02, 8, 18)), whiteRubberMat);
  collar.rotation.x = Math.PI / 2;
  collar.scale.set(1.02, 1.14, 1);
  collar.position.set(0, -0.225, -0.004);
  g.add(collar);

  // Oversized vamp body
  const vamp = new THREE.Mesh(track(new THREE.CapsuleGeometry(0.082 * s, 0.145, 8, 12)), bootMat);
  vamp.rotation.x = Math.PI / 2;
  vamp.scale.set(1.06, 1.0, 0.78);
  vamp.position.set(0, -0.425, 0.082);
  vamp.castShadow = true;
  g.add(vamp);

  // Padded high front tongue peeking under denim cuff
  const tongue = new THREE.Mesh(track(new THREE.BoxGeometry(0.09 * s, 0.14, 0.036)), bootMat);
  tongue.position.set(0, -0.295, 0.092);
  tongue.rotation.x = -0.18;
  g.add(tongue);

  // Bold GH3 white/cream rubber toe-cap + rounded midsole bumper
  const toeCap = new THREE.Mesh(track(new THREE.SphereGeometry(0.084 * s, 14, 10)), whiteRubberMat);
  toeCap.scale.set(1.04, 0.68, 1.18);
  toeCap.position.set(0, -0.435, 0.165);
  g.add(toeCap);

  const soleShape = new THREE.Shape();
  const sw = 0.092 * s;
  soleShape.moveTo(-sw * 0.88, -0.11);
  soleShape.lineTo(sw * 0.88, -0.11);
  soleShape.quadraticCurveTo(sw * 1.1, 0.05, sw * 0.98, 0.185);
  soleShape.quadraticCurveTo(0, 0.255, -sw * 0.98, 0.185);
  soleShape.quadraticCurveTo(-sw * 1.1, 0.05, -sw * 0.88, -0.11);
  soleShape.closePath();

  const midsoleGeo = track(
    new THREE.ExtrudeGeometry(soleShape, {
      depth: 0.028,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.006,
      bevelSegments: 2,
    }),
  );
  midsoleGeo.rotateX(Math.PI / 2);
  const midsole = new THREE.Mesh(midsoleGeo, whiteRubberMat);
  midsole.position.set(0, -0.448, 0.025);
  g.add(midsole);

  const soleGeo = track(
    new THREE.ExtrudeGeometry(soleShape, {
      depth: 0.028,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.008,
      bevelSegments: 1,
    }),
  );
  soleGeo.rotateX(Math.PI / 2);
  const sole = new THREE.Mesh(soleGeo, soleMat);
  sole.position.set(0, -0.474, 0.025);
  g.add(sole);

  // Triple chunky Velcro/leather boot straps + chrome buckles
  for (const [sy, sz] of [[-0.275, 0.005], [-0.34, 0.018], [-0.398, 0.032]]) {
    const strap = new THREE.Mesh(
      track(new THREE.TorusGeometry(0.092 * s, 0.013, 6, 16)),
      bootMat,
    );
    strap.rotation.x = Math.PI / 2;
    strap.scale.set(1.0, 1.16, 1);
    strap.position.set(0, sy, sz);
    g.add(strap);

    const buckle = new THREE.Mesh(track(new THREE.BoxGeometry(0.026, 0.034, 0.048)), metalMat);
    buckle.position.set(0.092 * s, sy, sz + 0.016);
    g.add(buckle);
  }

  return g;
}

function createGuitarBodyShape(shapeId: CharacterGuitarShape): THREE.Shape {
  const s = new THREE.Shape();

  if (shapeId === 'flying_v') {
    s.moveTo(0, 0.25);
    s.lineTo(0.115, 0.22);
    s.lineTo(0.33, -0.36);
    s.lineTo(0.24, -0.39);
    s.lineTo(0, -0.07);
    s.lineTo(-0.24, -0.39);
    s.lineTo(-0.33, -0.36);
    s.lineTo(-0.115, 0.22);
    s.closePath();
    return s;
  }

  if (shapeId === 'explorer') {
    s.moveTo(-0.08, 0.29);
    s.lineTo(0.08, 0.27);
    s.lineTo(0.17, 0.15);
    s.lineTo(0.36, 0.08);
    s.lineTo(0.18, -0.18);
    s.lineTo(0.33, -0.37);
    s.lineTo(0.06, -0.26);
    s.lineTo(-0.27, -0.35);
    s.lineTo(-0.31, -0.04);
    s.lineTo(-0.17, 0.16);
    s.closePath();
    return s;
  }

  if (shapeId === 'doublecut') {
    s.moveTo(-0.055, 0.23);
    s.quadraticCurveTo(-0.15, 0.34, -0.18, 0.24);
    s.quadraticCurveTo(-0.23, 0.12, -0.2, 0.01);
    s.quadraticCurveTo(-0.29, -0.18, -0.19, -0.33);
    s.quadraticCurveTo(0, -0.41, 0.19, -0.33);
    s.quadraticCurveTo(0.29, -0.18, 0.2, 0.01);
    s.quadraticCurveTo(0.23, 0.12, 0.18, 0.24);
    s.quadraticCurveTo(0.15, 0.34, 0.055, 0.23);
    s.closePath();
    return s;
  }

  if (shapeId === 'radical') {
    s.moveTo(0, 0.27);
    s.lineTo(0.11, 0.36);
    s.lineTo(0.25, 0.16);
    s.lineTo(0.16, -0.03);
    s.lineTo(0.38, -0.18);
    s.lineTo(0.16, -0.22);
    s.lineTo(0.24, -0.42);
    s.lineTo(0, -0.17);
    s.lineTo(-0.24, -0.42);
    s.lineTo(-0.16, -0.22);
    s.lineTo(-0.38, -0.18);
    s.lineTo(-0.16, -0.03);
    s.lineTo(-0.25, 0.16);
    s.lineTo(-0.11, 0.36);
    s.closePath();
    return s;
  }

  // Classic Les Paul Singlecut arched silhouette
  s.moveTo(-0.06, 0.25);
  s.quadraticCurveTo(-0.19, 0.27, -0.2, 0.12);
  s.quadraticCurveTo(-0.14, 0.02, -0.15, -0.05);
  s.quadraticCurveTo(-0.28, -0.17, -0.21, -0.33);
  s.quadraticCurveTo(0, -0.41, 0.21, -0.33);
  s.quadraticCurveTo(0.28, -0.15, 0.15, -0.02);
  s.quadraticCurveTo(0.21, 0.12, 0.145, 0.23);
  s.quadraticCurveTo(0.08, 0.18, 0.05, 0.25);
  s.closePath();
  return s;
}

export function buildGuitar(appearance: CharacterAppearance, disposables: { dispose: () => void }[]): THREE.Group {
  const g = new THREE.Group();
  const track = <T extends THREE.BufferGeometry>(geo: T): T => {
    disposables.push(geo);
    return geo;
  };

  const bodyRoughness =
    appearance.guitarFinish === 'matte' ? 0.58 : appearance.guitarFinish === 'metallic' ? 0.15 : 0.10;
  const bodyMetalness =
    appearance.guitarFinish === 'metallic' ? 0.86 : appearance.guitarFinish === 'gloss' ? 0.22 : 0.06;

  const bodyMat = applySoftMatteVinylShader(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(appearance.guitarBodyColor),
      roughness: bodyRoughness,
      metalness: bodyMetalness,
      clearcoat: appearance.guitarFinish === 'matte' ? 0.18 : 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.75,
    }),
    0.14,
    0.22,
    'guitar-body',
  );
  // Crisp bright cream outer binding matching classic Les Paul Custom gleam
  const bindingMat = new THREE.MeshStandardMaterial({
    color: 0xebe5d8,
    roughness: 0.34,
    metalness: 0.08,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(appearance.guitarAccentColor),
    roughness: 0.32,
    metalness: 0.22,
  });
  const darkGuardMat = new THREE.MeshStandardMaterial({
    color: 0x121318,
    roughness: 0.36,
    metalness: 0.1,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: getMetalHex(appearance.metalTone),
    roughness: 0.15,
    metalness: 0.96,
    envMapIntensity: 1.7,
  });
  const woodNeckMat = new THREE.MeshStandardMaterial({ color: 0x1e1410, roughness: 0.44, metalness: 0.04 });
  const inlayMat = new THREE.MeshStandardMaterial({ color: 0xf4f1e8, roughness: 0.22, metalness: 0.28 });
  const strapMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(appearance.strapColor),
    roughness: 0.9,
    metalness: 0.03,
  });
  const stringMat = new THREE.MeshStandardMaterial({ color: 0xe6e8ee, metalness: 0.96, roughness: 0.16 });

  disposables.push(bodyMat, bindingMat, accentMat, darkGuardMat, metalMat, woodNeckMat, inlayMat, strapMat, stringMat);

  const shape = createGuitarBodyShape(appearance.guitarShape);
  const bodyGeo = track(
    new THREE.ExtrudeGeometry(shape, {
      depth: 0.058,
      bevelEnabled: true,
      bevelThickness: 0.019,
      bevelSize: 0.014,
      bevelSegments: 4,
    }),
  );
  bodyGeo.center();
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.castShadow = true;
  g.add(bodyMesh);

  // Crisp bright cream/ivory binding outline clearly framing the glossy body rim
  const bindingGeo = track(
    new THREE.ExtrudeGeometry(shape, {
      depth: 0.008,
      bevelEnabled: true,
      bevelThickness: 0.003,
      bevelSize: 0.0185,
      bevelSegments: 2,
    }),
  );
  bindingGeo.center();
  const binding = new THREE.Mesh(bindingGeo, bindingMat);
  binding.position.z = 0.025;
  binding.scale.set(1.015, 1.015, 1);
  g.add(binding);

  const backBinding = new THREE.Mesh(bindingGeo, bindingMat);
  backBinding.position.z = -0.025;
  backBinding.scale.set(1.015, 1.015, 1);
  g.add(backBinding);

  // Contoured Pickguard (sharp V-plate for Flying V, classic dark Les Paul guard for Singlecut)
  if (appearance.guitarShape === 'flying_v') {
    const vPg = new THREE.Shape();
    vPg.moveTo(0, 0.16);
    vPg.lineTo(0.09, 0.12);
    vPg.lineTo(0.22, -0.22);
    vPg.lineTo(0.085, -0.22);
    vPg.lineTo(0, -0.02);
    vPg.lineTo(-0.085, -0.22);
    vPg.lineTo(-0.145, -0.22);
    vPg.closePath();
    const vPgGeo = track(new THREE.ExtrudeGeometry(vPg, { depth: 0.01, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 1 }));
    const pickguard = new THREE.Mesh(vPgGeo, accentMat);
    pickguard.position.set(0, -0.01, 0.044);
    g.add(pickguard);
  } else {
    const pgShape = new THREE.Shape();
    pgShape.moveTo(0.032, 0.085);
    pgShape.quadraticCurveTo(0.115, 0.085, 0.132, -0.025);
    pgShape.quadraticCurveTo(0.138, -0.105, 0.088, -0.12);
    pgShape.quadraticCurveTo(0.056, -0.115, 0.052, -0.055);
    pgShape.lineTo(0.032, 0.085);
    const pgGeo = track(new THREE.ExtrudeGeometry(pgShape, { depth: 0.007, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.003, bevelSegments: 1 }));
    const pickguard = new THREE.Mesh(pgGeo, appearance.guitarShape === 'singlecut' ? darkGuardMat : accentMat);
    pickguard.position.set(0.01, 0.0, 0.048);
    g.add(pickguard);
  }

  // Dual Humbucker pickups with 6 pole pieces each + Tune-o-matic bridge, tailpiece & whammy bar
  const pickupGeo = track(new THREE.BoxGeometry(0.135, 0.046, 0.022));
  const poleGeo = track(new THREE.CylinderGeometry(0.005, 0.005, 0.026, 6));
  for (const py of [0.075, -0.055]) {
    const pu = new THREE.Mesh(pickupGeo, metalMat);
    pu.position.set(0, py, 0.048);
    g.add(pu);
    for (let i = 0; i < 6; i += 1) {
      const pole = new THREE.Mesh(poleGeo, bodyMat);
      pole.rotation.x = Math.PI / 2;
      pole.position.set(-0.045 + i * 0.018, py, 0.052);
      g.add(pole);
    }
  }
  const bridge = new THREE.Mesh(track(new THREE.BoxGeometry(0.155, 0.024, 0.026)), metalMat);
  bridge.position.set(0, -0.145, 0.049);
  const tailpiece = new THREE.Mesh(track(new THREE.BoxGeometry(0.15, 0.022, 0.022)), metalMat);
  tailpiece.position.set(0, -0.205, 0.047);
  const whammyGeo = track(
    createTaperedTubeGeo(
      [
        new THREE.Vector3(0.055, -0.145, 0.058),
        new THREE.Vector3(0.075, -0.175, 0.115),
        new THREE.Vector3(0.055, -0.295, 0.125),
      ],
      0.007,
      0.011,
      10,
      6,
    ),
  );
  const whammyBar = new THREE.Mesh(whammyGeo, metalMat);
  g.add(bridge, tailpiece, whammyBar);

  // 3-way selector toggle switch + 4 speed knobs
  const switchStem = new THREE.Mesh(track(new THREE.CylinderGeometry(0.006, 0.006, 0.036, 8)), metalMat);
  switchStem.rotation.x = Math.PI / 2 + 0.25;
  switchStem.position.set(-0.11, 0.14, 0.056);
  g.add(switchStem);

  const knobGeo = track(new THREE.CylinderGeometry(0.018, 0.021, 0.024, 12));
  for (const [kx, ky] of [[0.105, -0.15], [0.142, -0.195], [0.075, -0.22], [0.118, -0.26]]) {
    const k = new THREE.Mesh(knobGeo, metalMat);
    k.rotation.x = Math.PI / 2;
    k.position.set(kx, ky, 0.049);
    g.add(k);
  }

  // Long tapered rosewood fretboard neck
  const neck = new THREE.Mesh(track(new THREE.BoxGeometry(0.072, 0.75, 0.03)), bodyMat);
  neck.position.set(0, 0.56, 0.01);
  const fb = new THREE.Mesh(track(new THREE.BoxGeometry(0.064, 0.73, 0.012)), woodNeckMat);
  fb.position.set(0, 0.56, 0.032);
  g.add(neck, fb);

  // Brass frets + pearloid trapezoid inlays
  const fretGeo = track(new THREE.BoxGeometry(0.064, 0.006, 0.006));
  const inlayGeo = track(new THREE.BoxGeometry(0.036, 0.022, 0.004));
  for (let i = 0; i < 10; i += 1) {
    const fy = 0.26 + i * 0.068;
    const f = new THREE.Mesh(fretGeo, metalMat);
    f.position.set(0, fy, 0.039);
    g.add(f);
    if (i === 1 || i === 3 || i === 5 || i === 7 || i === 9) {
      const inlay = new THREE.Mesh(inlayGeo, inlayMat);
      inlay.position.set(0, fy - 0.034, 0.039);
      g.add(inlay);
    }
  }

  // 6 taut metallic strings spanning bridge -> nut
  const strGeo = track(new THREE.CylinderGeometry(0.0018, 0.0018, 1.07, 4));
  for (let i = 0; i < 6; i += 1) {
    const sx = -0.022 + i * 0.0088;
    const str = new THREE.Mesh(strGeo, stringMat);
    str.position.set(sx, 0.39, 0.049);
    g.add(str);
  }

  // Sculpted angled Les Paul Custom headstock with cream binding & diamond emblem inlay
  const hsShape = new THREE.Shape();
  hsShape.moveTo(-0.036, -0.1);
  hsShape.lineTo(0.036, -0.1);
  hsShape.lineTo(0.058, 0.085);
  hsShape.quadraticCurveTo(0.032, 0.105, 0, 0.088);
  hsShape.quadraticCurveTo(-0.032, 0.105, -0.058, 0.085);
  hsShape.closePath();
  const hsGeo = track(
    new THREE.ExtrudeGeometry(hsShape, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.003, bevelSegments: 2 }),
  );
  hsGeo.center();
  const headstock = new THREE.Mesh(hsGeo, appearance.guitarShape === 'singlecut' ? bodyMat : accentMat);
  headstock.position.set(0.008, 1.01, 0.004);
  headstock.rotation.set(-0.18, 0, -0.06);
  g.add(headstock);

  const hsBindGeo = track(
    new THREE.ExtrudeGeometry(hsShape, { depth: 0.005, bevelEnabled: false }),
  );
  hsBindGeo.center();
  const hsBind = new THREE.Mesh(hsBindGeo, bindingMat);
  hsBind.scale.set(1.09, 1.06, 1);
  hsBind.position.set(0.008, 1.01, 0.012);
  hsBind.rotation.set(-0.18, 0, -0.06);
  g.add(hsBind);

  // Split-diamond headstock emblem inlay (classic Custom rock look)
  const diamondGeo = track(new THREE.OctahedronGeometry(0.024, 0));
  const diamond = new THREE.Mesh(diamondGeo, inlayMat);
  diamond.scale.set(0.85, 1.25, 0.18);
  diamond.position.set(0.006, 1.028, 0.026);
  diamond.rotation.set(-0.18, 0, -0.06);
  g.add(diamond);

  const trussCover = new THREE.Mesh(track(new THREE.ConeGeometry(0.019, 0.048, 3)), metalMat);
  trussCover.position.set(0.003, 0.955, 0.024);
  trussCover.rotation.x = -0.18;
  g.add(trussCover);

  const pegGeo = track(new THREE.CylinderGeometry(0.012, 0.012, 0.045, 8));
  for (let i = 0; i < 3; i += 1) {
    for (const side of [-1, 1]) {
      const peg = new THREE.Mesh(pegGeo, metalMat);
      peg.rotation.z = Math.PI / 2;
      peg.position.set(side * 0.072, 0.96 + i * 0.046, 0.004);
      g.add(peg);
    }
  }

  // Contoured guitar strap + chrome straplocks
  const strapGeo = track(
    createTaperedTubeGeo(
      [
        new THREE.Vector3(0, 0.22, -0.015),
        new THREE.Vector3(-0.09, 0.35, -0.15),
        new THREE.Vector3(0.09, 0.2, -0.35),
        new THREE.Vector3(0.05, -0.18, -0.26),
        new THREE.Vector3(0, -0.27, -0.015),
      ],
      0.026,
      0.026,
      16,
      6,
      1.6,
    ),
  );
  const strap = new THREE.Mesh(strapGeo, strapMat);
  g.add(strap);

  const lockGeo = track(new THREE.CylinderGeometry(0.016, 0.016, 0.028, 10));
  for (const ly of [0.22, -0.27]) {
    const lock = new THREE.Mesh(lockGeo, metalMat);
    lock.rotation.x = Math.PI / 2;
    lock.position.set(0, ly, -0.02);
    g.add(lock);
  }

  g.scale.setScalar(1.06);
  return g;
}

/**
 * Builds an articulated Guitar Hero III (PS2/PS3) stylized-caricature 3D rockstar with
 * organic anatomy, sculpted 3D face, articulated hands, flowing curved hair locks,
 * chunky platform boots, and procedural dark PBR leather/denim/hair textures.
 * Grounded bottom-center at y = 0.
 */
export function buildRockstarModel(appearance: CharacterAppearance): BuiltRockstar {
  const disposables: { dispose: () => void }[] = [];

  const bodyScale =
    appearance.bodyType === 'slim'
      ? { width: 0.88, torsoDepth: 0.88, limb: 0.88, height: 1.04 }
      : appearance.bodyType === 'heavy'
        ? { width: 1.18, torsoDepth: 1.16, limb: 1.18, height: 0.99 }
        : { width: 1.02, torsoDepth: 1.0, limb: 1.02, height: 1.01 };

  // Procedural GH3 Painterly PBR texture sets
  const faceSet = createGh3FaceTextures(appearance.skinTone, appearance.faceStyle);
  const isLeather =
    appearance.outfitStyle === 'leather_jacket' ||
    appearance.outfitStyle === 'gothic_coat' ||
    appearance.outfitStyle === 'glam_coat';
  const primarySet = isLeather
    ? createLeatherPbrSet(appearance.outfitPrimary, 2)
    : createDenimPbrSet(appearance.outfitPrimary, 2);
  const pantsSet = createRippedDenimPbrSet(appearance.pantsColor, appearance.faceStyle === 'corpse' ? '#ddd9d2' : appearance.skinTone);
  const bootSet = createLeatherPbrSet(appearance.bootColor, 1.5);
  const hairSet = createHairStrandPbrSet(appearance.hairColor, appearance.hairHighlight);
  const hairHiSet = createHairStrandPbrSet(appearance.hairHighlight);
  const bandTeeTex = createBandTeeTexture(appearance.outfitSecondary);
  const patchSkullTex = createRockPatchTexture('skull');
  const patchBoltTex = createRockPatchTexture('bolt');

  disposables.push(faceSet, primarySet, pantsSet, bootSet, hairSet, hairHiSet, bandTeeTex, patchSkullTex, patchBoltTex);

  // Soft-Matte Sculpted Vinyl/Clay PBR Materials (velvet sheen + warm stage wrap, zero ink outlines)
  const skinMat = applySoftMatteVinylShader(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(appearance.faceStyle === 'corpse' ? '#dfe2e6' : appearance.skinTone),
      roughness: 0.72,
      metalness: 0.0,
    }),
    0.18,
    0.26,
    'skin',
  );
  const faceMat = applySoftMatteVinylShader(
    new THREE.MeshStandardMaterial({
      map: faceSet.map,
      bumpMap: faceSet.bumpMap,
      bumpScale: 0.008,
      roughnessMap: faceSet.roughnessMap,
      roughness: 0.74,
      metalness: 0.0,
    }),
    0.16,
    0.22,
    'face',
  );
  const hairMat = applySoftMatteVinylShader(
    new THREE.MeshPhysicalMaterial({
      map: hairSet.map,
      bumpMap: hairSet.bumpMap,
      bumpScale: 0.012,
      roughness: 0.56,
      metalness: 0.04,
      clearcoat: 0.14,
      clearcoatRoughness: 0.42,
    }),
    0.22,
    0.34,
    'hair',
  );
  const hairHighlightMat = applySoftMatteVinylShader(
    new THREE.MeshPhysicalMaterial({
      map: hairHiSet.map,
      bumpMap: hairHiSet.bumpMap,
      bumpScale: 0.012,
      roughness: 0.52,
      metalness: 0.06,
      clearcoat: 0.18,
      clearcoatRoughness: 0.38,
    }),
    0.25,
    0.36,
    'hair-hi',
  );
  const outfitPrimaryMat = applySoftMatteVinylShader(
    new THREE.MeshStandardMaterial({
      map: primarySet.map,
      bumpMap: primarySet.bumpMap,
      bumpScale: isLeather ? 0.016 : 0.01,
      roughnessMap: primarySet.roughnessMap,
      roughness: isLeather ? 0.56 : 0.92,
      metalness: isLeather ? 0.14 : 0.02,
    }),
    0.1,
    0.2,
    'outfit-p',
  );
  const outfitSecondaryMat = applySoftMatteVinylShader(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(appearance.outfitSecondary),
      roughness: appearance.outfitStyle === 'glam_coat' ? 0.36 : 0.9,
      metalness: appearance.outfitStyle === 'glam_coat' ? 0.48 : 0.02,
    }),
    0.1,
    0.18,
    'outfit-s',
  );
  const bandTeeMat = applySoftMatteVinylShader(
    new THREE.MeshStandardMaterial({
      map: bandTeeTex,
      roughness: 0.92,
      metalness: 0.02,
    }),
    0.09,
    0.16,
    'band-tee',
  );
  const pantsMat = applySoftMatteVinylShader(
    new THREE.MeshStandardMaterial({
      map: pantsSet.map,
      bumpMap: pantsSet.bumpMap,
      bumpScale: 0.012,
      roughnessMap: pantsSet.roughnessMap,
      roughness: 0.92,
      metalness: 0.02,
    }),
    0.1,
    0.18,
    'pants',
  );
  const bootMat = applySoftMatteVinylShader(
    new THREE.MeshStandardMaterial({
      map: bootSet.map,
      bumpMap: bootSet.bumpMap,
      bumpScale: 0.014,
      roughnessMap: bootSet.roughnessMap,
      roughness: 0.48,
      metalness: 0.16,
    }),
    0.14,
    0.2,
    'boot',
  );
  const metalMat = new THREE.MeshStandardMaterial({
    color: getMetalHex(appearance.metalTone),
    roughness: 0.17,
    metalness: 0.96,
    envMapIntensity: 1.6,
  });
  const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.22, metalness: 0.04 });
  const eyeIrisMat = new THREE.MeshStandardMaterial({
    color: appearance.faceStyle === 'corpse' ? 0xe2e8f0 : 0x161214,
    roughness: 0.06,
    metalness: 0.32,
  });
  const lipMat = new THREE.MeshStandardMaterial({
    color:
      appearance.faceStyle === 'corpse'
        ? 0x121216
        : appearance.faceStyle === 'glam'
          ? 0x991b1b
          : new THREE.Color(appearance.skinTone).lerp(new THREE.Color('#4a1f1c'), 0.45),
    roughness: 0.38,
    metalness: 0.08,
  });
  const mouthCavityMat = new THREE.MeshStandardMaterial({ color: 0x1a0709, roughness: 0.9, metalness: 0.02 });
  const teethMat = new THREE.MeshStandardMaterial({ color: 0xf4efe4, roughness: 0.28, metalness: 0.05 });
  const lensMat = new THREE.MeshPhysicalMaterial({
    color: 0x07090e,
    roughness: 0.06,
    metalness: 0.72,
    clearcoat: 1.0,
    envMapIntensity: 1.7,
  });
  const patchSkullMat = new THREE.MeshStandardMaterial({ map: patchSkullTex, roughness: 0.9, metalness: 0.05 });
  const patchBoltMat = new THREE.MeshStandardMaterial({ map: patchBoltTex, roughness: 0.9, metalness: 0.05 });

  disposables.push(
    skinMat,
    faceMat,
    hairMat,
    hairHighlightMat,
    outfitPrimaryMat,
    outfitSecondaryMat,
    bandTeeMat,
    pantsMat,
    bootMat,
    metalMat,
    eyeWhiteMat,
    eyeIrisMat,
    lipMat,
    mouthCavityMat,
    teethMat,
    lensMat,
    patchSkullMat,
    patchBoltMat,
  );

  const track = <T extends THREE.BufferGeometry>(geo: T): T => {
    disposables.push(geo);
    return geo;
  };

  // Root hierarchy grounded at y = 0
  const root = new THREE.Group();
  root.scale.setScalar(bodyScale.height);

  const hips = new THREE.Group();
  hips.position.set(0, 0.96, 0);
  root.add(hips);

  // Sculpted Pelvis & Belt
  const pelvis = new THREE.Mesh(
    track(createLimbGeo(0.22, 0.175 * bodyScale.width, 0.19 * bodyScale.width, 0.165 * bodyScale.width, 1.06, 0.68 * bodyScale.torsoDepth, 18)),
    pantsMat,
  );
  pelvis.position.y = -0.09;
  pelvis.castShadow = true;
  hips.add(pelvis);

  const belt = new THREE.Mesh(
    track(new THREE.TorusGeometry(0.185 * bodyScale.width, 0.024, 8, 24)),
    bootMat,
  );
  belt.rotation.x = Math.PI / 2;
  belt.scale.set(1.04, 0.66 * bodyScale.torsoDepth, 1);
  belt.position.y = 0.065;
  hips.add(belt);

  const buckle = new THREE.Mesh(track(new THREE.BoxGeometry(0.088, 0.066, 0.028)), metalMat);
  buckle.position.set(0, 0.065, 0.128 * bodyScale.torsoDepth);
  hips.add(buckle);

  // Belt studs / bullet belt / hanging metallic wallet chain
  if (appearance.gearStyle === 'bullet_belt') {
    const bulletGeo = track(new THREE.CylinderGeometry(0.012, 0.012, 0.058, 7));
    const tipGeo = track(new THREE.ConeGeometry(0.012, 0.02, 7));
    for (let i = -5; i <= 5; i += 1) {
      const a = i * 0.19;
      const bx = Math.sin(a) * 0.2 * bodyScale.width;
      const bz = Math.cos(a) * 0.132 * bodyScale.torsoDepth;
      const casing = new THREE.Mesh(bulletGeo, metalMat);
      casing.position.set(bx, 0.065, bz);
      const tip = new THREE.Mesh(tipGeo, metalMat);
      tip.position.set(bx, 0.104, bz);
      hips.add(casing, tip);
    }
  } else if (appearance.gearStyle === 'chains') {
    for (const [sag, zOff] of [[0.14, 0.145], [0.22, 0.16]]) {
      const chainGeo = track(
        createTaperedTubeGeo(
          [
            new THREE.Vector3(-0.18 * bodyScale.width, 0.055, 0.07 * bodyScale.torsoDepth),
            new THREE.Vector3(-0.08 * bodyScale.width, -sag * 0.85, zOff * bodyScale.torsoDepth),
            new THREE.Vector3(0.06 * bodyScale.width, -sag, zOff * bodyScale.torsoDepth),
            new THREE.Vector3(0.18 * bodyScale.width, 0.055, 0.07 * bodyScale.torsoDepth),
          ],
          0.01,
          0.01,
          14,
          6,
        ),
      );
      hips.add(new THREE.Mesh(chainGeo, metalMat));
    }
  }

  // Sculpted Waist & Dramatic V-Taper GH3 Torso
  const spine = new THREE.Group();
  spine.position.set(0, 0.09, 0);
  hips.add(spine);

  const waist = new THREE.Mesh(
    track(createLimbGeo(0.26, 0.215 * bodyScale.width, 0.156 * bodyScale.width, 0.168 * bodyScale.width, 1.08, 0.65 * bodyScale.torsoDepth, 18)),
    appearance.outfitStyle === 'grunge_tank' ? bandTeeMat : outfitPrimaryMat,
  );
  waist.castShadow = true;
  spine.add(waist);

  const chest = new THREE.Group();
  chest.position.set(0, 0.22, 0);
  spine.add(chest);

  const torsoMesh = new THREE.Mesh(
    track(createLimbGeo(0.36, 0.265 * bodyScale.width, 0.278 * bodyScale.width, 0.184 * bodyScale.width, 1.14, 0.66 * bodyScale.torsoDepth, 20)),
    outfitPrimaryMat,
  );
  torsoMesh.castShadow = true;
  chest.add(torsoMesh);

  // Stronger sculpted upper back/traps sloping into neck
  const traps = new THREE.Mesh(
    track(new THREE.SphereGeometry(0.168 * bodyScale.width, 16, 12)),
    outfitPrimaryMat,
  );
  traps.scale.set(1.52, 0.44, 0.74);
  traps.position.set(0, 0.34, -0.01);
  chest.add(traps);

  // Iconic GH3 graphic skull + dagger band tee peeking between open vest/jacket lapels
  const torsoFrontZ = 0.278 * bodyScale.width * 0.66 * bodyScale.torsoDepth;
  const shirtStrip = new THREE.Mesh(
    track(createLimbGeo(0.34, 0.105 * bodyScale.width, 0.112 * bodyScale.width, 0.08 * bodyScale.width, 1.02, 1.48 * bodyScale.torsoDepth, 12)),
    outfitSecondaryMat,
  );
  shirtStrip.position.set(0, 0.01, 0.045 * bodyScale.torsoDepth);
  chest.add(shirtStrip);

  const teeFrontPanel = new THREE.Mesh(
    track(new THREE.PlaneGeometry(0.24 * bodyScale.width, 0.34)),
    bandTeeMat,
  );
  teeFrontPanel.position.set(0, 0.175, torsoFrontZ + 0.008);
  chest.add(teeFrontPanel);

  // Outfit-specific sculpted GH3 layers
  const studGeo = track(new THREE.ConeGeometry(0.01, 0.022, 4));
  if (appearance.outfitStyle === 'leather_jacket' || appearance.outfitStyle === 'glam_coat') {
    const lapelMat = appearance.outfitStyle === 'glam_coat' ? outfitSecondaryMat : outfitPrimaryMat;
    for (const side of [-1, 1]) {
      const lapelShape = new THREE.Shape();
      lapelShape.moveTo(0, 0);
      lapelShape.lineTo(side * 0.11 * bodyScale.width, 0.22);
      lapelShape.lineTo(side * 0.03 * bodyScale.width, 0.26);
      lapelShape.lineTo(0, 0.08);
      lapelShape.closePath();
      const lapelGeo = track(
        new THREE.ExtrudeGeometry(lapelShape, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 2 }),
      );
      const lapel = new THREE.Mesh(lapelGeo, lapelMat);
      lapel.position.set(side * 0.048 * bodyScale.width, 0.08, torsoFrontZ - 0.006);
      lapel.rotation.y = side * -0.22;
      chest.add(lapel);

      // Shoulder epaulette + chrome studs
      const ep = new THREE.Mesh(
        track(new THREE.BoxGeometry(0.13 * bodyScale.width, 0.026, 0.068)),
        appearance.outfitStyle === 'glam_coat' ? metalMat : outfitPrimaryMat,
      );
      ep.position.set(side * 0.21 * bodyScale.width, 0.34, 0);
      ep.rotation.z = side * -0.14;
      chest.add(ep);

      for (let i = 0; i < 3; i += 1) {
        const stud = new THREE.Mesh(studGeo, metalMat);
        stud.position.set(side * (0.075 + i * 0.018) * bodyScale.width, 0.25 + i * 0.025, torsoFrontZ + 0.018);
        stud.rotation.x = Math.PI / 2;
        chest.add(stud);
      }
    }

    // Diagonal metallic biker zipper
    const zip = new THREE.Mesh(track(new THREE.BoxGeometry(0.014, 0.28, 0.016)), metalMat);
    zip.position.set(0.088 * bodyScale.width, 0.15, torsoFrontZ + 0.006);
    zip.rotation.z = -0.12;
    chest.add(zip);

    // Sewn rock patch on back
    const backPatch = new THREE.Mesh(track(new THREE.PlaneGeometry(0.22, 0.22)), patchSkullMat);
    backPatch.position.set(0, 0.18, -(torsoFrontZ + 0.006));
    backPatch.rotation.y = Math.PI;
    chest.add(backPatch);
  } else if (appearance.outfitStyle === 'denim_vest') {
    for (const side of [-1, 1]) {
      // Sculpted upturned battle-vest collar & open front lapels framing graphic skull tee
      const collar = new THREE.Mesh(track(new THREE.BoxGeometry(0.125, 0.074, 0.185)), outfitPrimaryMat);
      collar.position.set(side * 0.132 * bodyScale.width, 0.33, 0.02);
      collar.rotation.z = side * -0.24;
      chest.add(collar);

      const vestFlap = new THREE.Mesh(track(new THREE.BoxGeometry(0.115 * bodyScale.width, 0.31, 0.036)), outfitPrimaryMat);
      vestFlap.position.set(side * 0.145 * bodyScale.width, 0.165, torsoFrontZ - 0.004);
      vestFlap.rotation.y = side * -0.2;
      chest.add(vestFlap);

      // Raised chest flap pocket + chrome button (reference 1 detail)
      const pocket = new THREE.Mesh(track(new THREE.BoxGeometry(0.082 * bodyScale.width, 0.092, 0.018)), outfitPrimaryMat);
      pocket.position.set(side * 0.148 * bodyScale.width, 0.215, torsoFrontZ + 0.016);
      pocket.rotation.y = side * -0.2;
      chest.add(pocket);

      const btn = new THREE.Mesh(track(new THREE.CylinderGeometry(0.009, 0.009, 0.012, 8)), metalMat);
      btn.rotation.x = Math.PI / 2;
      btn.position.set(side * 0.148 * bodyScale.width, 0.248, torsoFrontZ + 0.027);
      chest.add(btn);

      // Short rolled tee sleeve cuff sticking out from vest armhole
      const teeSleeve = new THREE.Mesh(
        track(new THREE.TorusGeometry(0.076 * bodyScale.limb, 0.018, 7, 14)),
        outfitSecondaryMat,
      );
      teeSleeve.rotation.y = Math.PI / 2;
      teeSleeve.position.set(side * 0.255 * bodyScale.width, 0.285, 0);
      chest.add(teeSleeve);
    }
    const chestPatch = new THREE.Mesh(track(new THREE.PlaneGeometry(0.072, 0.072)), patchBoltMat);
    chestPatch.position.set(-0.148 * bodyScale.width, 0.115, torsoFrontZ + 0.02);
    chest.add(chestPatch);
    const backPatch = new THREE.Mesh(track(new THREE.PlaneGeometry(0.26, 0.26)), patchSkullMat);
    backPatch.position.set(0, 0.18, -(torsoFrontZ + 0.006));
    backPatch.rotation.y = Math.PI;
    chest.add(backPatch);
  } else if (appearance.outfitStyle === 'gothic_coat') {
    const highCollar = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.185 * bodyScale.width, 0.15 * bodyScale.width, 0.17, 16, 1, true, Math.PI * 0.18, Math.PI * 1.64)),
      outfitSecondaryMat,
    );
    highCollar.material = outfitSecondaryMat;
    highCollar.position.set(0, 0.36, -0.02);
    highCollar.rotation.y = Math.PI;
    chest.add(highCollar);
    // Double-sided collar lining
    const innerCollar = highCollar.clone();
    innerCollar.scale.set(0.96, 1, 0.96);
    chest.add(innerCollar);

    // Ornate metallic frog clasps across chest
    for (const cy of [0.1, 0.18, 0.26]) {
      const clasp = new THREE.Mesh(track(new THREE.BoxGeometry(0.19 * bodyScale.width, 0.014, 0.02)), metalMat);
      clasp.position.set(0, cy, torsoFrontZ + 0.006);
      chest.add(clasp);
    }

    // Flared dual split gothic coattails
    for (const side of [-1, 1]) {
      const tailGeo = track(
        createTaperedTubeGeo(
          [
            new THREE.Vector3(side * 0.09 * bodyScale.width, 0.02, -0.08 * bodyScale.torsoDepth),
            new THREE.Vector3(side * 0.14 * bodyScale.width, -0.26, -0.15 * bodyScale.torsoDepth),
            new THREE.Vector3(side * 0.19 * bodyScale.width, -0.52, -0.26 * bodyScale.torsoDepth),
          ],
          0.11 * bodyScale.width,
          0.085 * bodyScale.width,
          10,
          8,
          1.4,
        ),
      );
      const tail = new THREE.Mesh(tailGeo, outfitPrimaryMat);
      tail.scale.set(1, 1, 0.35);
      tail.castShadow = true;
      hips.add(tail);
    }
  } else if (appearance.outfitStyle === 'grunge_tank') {
    // Tied flannel accent with hanging sleeve knots around hips
    const knot = new THREE.Mesh(
      track(new THREE.TorusGeometry(0.195 * bodyScale.width, 0.048, 8, 22)),
      outfitSecondaryMat,
    );
    knot.rotation.x = Math.PI / 2;
    knot.scale.set(1.06, 0.72 * bodyScale.torsoDepth, 1);
    knot.position.y = -0.01;
    hips.add(knot);
    for (const side of [-1, 1]) {
      const sl = new THREE.Mesh(
        track(
          createTaperedTubeGeo(
            [
              new THREE.Vector3(side * 0.08, -0.02, -0.14 * bodyScale.torsoDepth),
              new THREE.Vector3(side * 0.12, -0.16, -0.17 * bodyScale.torsoDepth),
              new THREE.Vector3(side * 0.1, -0.32, -0.15 * bodyScale.torsoDepth),
            ],
            0.045,
            0.032,
          ),
        ),
        outfitSecondaryMat,
      );
      hips.add(sl);
    }
  }

  // Guitar mounted cleanly in front of torso
  const guitarMount = new THREE.Group();
  guitarMount.position.set(0.02, 0.05, 0.22 * bodyScale.torsoDepth);
  const guitarModel = buildGuitar(appearance, disposables);
  guitarMount.add(guitarModel);
  chest.add(guitarMount);

  // Sculpted Neck & GH3 Caricature Head
  const neck = new THREE.Group();
  neck.position.set(0, 0.35, 0);
  chest.add(neck);

  const neckMesh = new THREE.Mesh(track(createLimbGeo(0.15, 0.076, 0.082, 0.098, 0.98, 1.04, 14)), skinMat);
  neckMesh.position.y = -0.01;
  neck.add(neckMesh);

  const head = new THREE.Group();
  head.position.set(0, 0.115, 0.006);
  head.scale.setScalar(1.13); // Iconic GH3 expressive oversized head scale
  neck.add(head);

  const headGeo = track(createSculptedHeadGeo());
  const headMesh = new THREE.Mesh(headGeo, faceMat);
  headMesh.position.y = 0.135;
  headMesh.castShadow = true;
  head.add(headMesh);

  // Smooth Sculpted Nasal Bridge + Tip (replaces angular box nose)
  const noseMat = appearance.faceStyle === 'corpse' ? eyeIrisMat : skinMat;
  const noseBridgeGeo = track(
    createTaperedTubeGeo(
      [
        new THREE.Vector3(0, 0.172, 0.122),
        new THREE.Vector3(0, 0.145, 0.142),
        new THREE.Vector3(0, 0.114, 0.156),
      ],
      0.013,
      0.0185,
      10,
      9,
      0.92,
    ),
  );
  const noseBridge = new THREE.Mesh(noseBridgeGeo, skinMat);
  const noseTip = new THREE.Mesh(track(new THREE.SphereGeometry(0.0195, 12, 10)), appearance.faceStyle === 'corpse' ? noseMat : skinMat);
  noseTip.scale.set(1.16, 0.82, 1.08);
  noseTip.position.set(0, 0.111, 0.154);
  head.add(noseBridge, noseTip);
  for (const side of [-1, 1]) {
    const nostril = new THREE.Mesh(track(new THREE.SphereGeometry(0.0105, 8, 8)), skinMat);
    nostril.scale.set(1.0, 0.72, 0.9);
    nostril.position.set(side * 0.0155, 0.106, 0.144);
    head.add(nostril);
  }

  const eyeBallGeo = track(new THREE.SphereGeometry(0.019, 10, 8));
  const irisGeo = track(new THREE.SphereGeometry(0.0105, 8, 8));
  const glintGeo = track(new THREE.SphereGeometry(0.003, 6, 6));
  const browGeo = track(new THREE.BoxGeometry(0.052, 0.014, 0.02));
  const lidGeo = track(new THREE.SphereGeometry(0.0225, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.48));
  for (const side of [-1, 1]) {
    const ex = side * 0.039;
    const ey = 0.16;
    const ez = 0.11;

    const eyeBall = new THREE.Mesh(eyeBallGeo, eyeWhiteMat);
    eyeBall.position.set(ex, ey, ez);
    head.add(eyeBall);

    const iris = new THREE.Mesh(irisGeo, eyeIrisMat);
    iris.position.set(ex, ey, ez + 0.0115);
    head.add(iris);

    const glint = new THREE.Mesh(glintGeo, eyeWhiteMat);
    glint.position.set(ex + 0.003, ey + 0.0035, ez + 0.02);
    head.add(glint);

    const lid = new THREE.Mesh(lidGeo, appearance.faceStyle === 'corpse' ? eyeIrisMat : skinMat);
    lid.position.set(ex, ey + 0.0035, ez);
    lid.rotation.x = -0.26;
    head.add(lid);

    // Sculpted moody angled brows sitting cleanly above recessed sockets
    const brow = new THREE.Mesh(browGeo, appearance.faceStyle === 'corpse' ? eyeIrisMat : hairMat);
    brow.position.set(ex, ey + 0.028, ez + 0.019);
    brow.rotation.z = side * 0.24;
    brow.rotation.y = side * -0.26;
    head.add(brow);
  }

  // Expressive Sculpted Mouth (moody grimace inside corpse beard mask, smirk for glam, open rock mouth otherwise)
  if (appearance.faceStyle === 'glam') {
    const smirkGeo = track(
      createTaperedTubeGeo(
        [
          new THREE.Vector3(-0.034, 0.072, 0.12),
          new THREE.Vector3(-0.008, 0.064, 0.132),
          new THREE.Vector3(0.022, 0.069, 0.129),
          new THREE.Vector3(0.042, 0.082, 0.116),
        ],
        0.0095,
        0.0055,
        10,
        6,
      ),
    );
    head.add(new THREE.Mesh(smirkGeo, lipMat));
  } else {
    const isCorpse = appearance.faceStyle === 'corpse';
    const isShriek = appearance.faceStyle === 'clean';
    const mHeight = isCorpse ? 0.018 : isShriek ? 0.032 : 0.022;
    const mWidth = isCorpse ? 0.05 : isShriek ? 0.06 : 0.054;

    const cavity = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.026, 12, 8)),
      mouthCavityMat,
    );
    cavity.scale.set(mWidth / 0.054, mHeight / 0.054, 0.36);
    cavity.position.set(0, 0.066, 0.122);
    head.add(cavity);

    const upperTeeth = new THREE.Mesh(
      track(new THREE.BoxGeometry(mWidth * 0.72, 0.0075, 0.01)),
      teethMat,
    );
    upperTeeth.position.set(0, 0.066 + mHeight * 0.24, 0.131);
    head.add(upperTeeth);

    if (!isCorpse) {
      const lowerTeeth = new THREE.Mesh(
        track(new THREE.BoxGeometry(mWidth * 0.68, 0.007, 0.01)),
        teethMat,
      );
      lowerTeeth.position.set(0, 0.066 - mHeight * 0.24, 0.129);
      head.add(lowerTeeth);
    }

    const upperLipGeo = track(
      createTaperedTubeGeo(
        [
          new THREE.Vector3(-mWidth * 0.56, 0.065, 0.118),
          new THREE.Vector3(-mWidth * 0.18, 0.066 + mHeight * 0.52, 0.134),
          new THREE.Vector3(mWidth * 0.18, 0.066 + mHeight * 0.52, 0.134),
          new THREE.Vector3(mWidth * 0.56, 0.065, 0.118),
        ],
        0.0062,
        0.005,
        10,
        6,
      ),
    );
    const lowerLipGeo = track(
      createTaperedTubeGeo(
        [
          new THREE.Vector3(-mWidth * 0.52, 0.065, 0.118),
          new THREE.Vector3(0, 0.066 - mHeight * 0.52, 0.133),
          new THREE.Vector3(mWidth * 0.52, 0.065, 0.118),
        ],
        0.0065,
        0.0055,
        10,
        6,
      ),
    );
    head.add(new THREE.Mesh(upperLipGeo, lipMat), new THREE.Mesh(lowerLipGeo, lipMat));
  }

  // Contoured ears + silver stud earrings
  const earGeo = track(new THREE.SphereGeometry(0.026, 8, 8));
  const earringGeo = track(new THREE.TorusGeometry(0.008, 0.002, 5, 8));
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.scale.set(0.48, 1.35, 0.85);
    ear.position.set(side * 0.128, 0.138, -0.012);
    ear.rotation.y = side * -0.2;
    head.add(ear);

    const earring = new THREE.Mesh(earringGeo, metalMat);
    earring.position.set(side * 0.132, 0.106, -0.005);
    head.add(earring);
  }

  // Organic Sculpted Hair Locks (animated by hairSwing in mocap)
  const hairGroup = new THREE.Group();
  hairGroup.position.set(0, 0.23, 0);
  head.add(hairGroup);

  // Underlying fitted hair skull cap so scalp never shows through locks
  if (appearance.hairStyle !== 'bandana') {
    const scalp = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.136, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56)),
      hairMat,
    );
    scalp.scale.set(0.95, 1.08, 1.02);
    scalp.position.set(0, -0.045, -0.008);
    hairGroup.add(scalp);
  }

  if (appearance.hairStyle === 'spiky') {
    // Swept jagged GH3 punk blade spikes with layered highlights
    for (let i = 0; i < 14; i += 1) {
      const a = (i / 14) * Math.PI * 2;
      const ring = i < 6 ? 0.042 : 0.088;
      const sx = Math.cos(a) * ring;
      const sz = Math.sin(a) * ring - 0.01;
      const hLen = i < 6 ? 0.21 : 0.15;
      const lock = createTaperedTubeGeo(
        [
          new THREE.Vector3(sx, 0.0, sz),
          new THREE.Vector3(sx * 1.35, hLen * 0.58, sz * 1.25 - 0.025),
          new THREE.Vector3(sx * 1.75, hLen, sz * 1.5 - 0.075),
        ],
        0.042,
        0.004,
        8,
        6,
        0.72,
      );
      hairGroup.add(new THREE.Mesh(track(lock), i % 3 === 0 ? hairHighlightMat : hairMat));
    }
  } else if (appearance.hairStyle === 'long') {
    // Full smooth overlapping curtain drapes framing temples, cheeks, ears & shoulders (no scalp gaps)
    const crownCap = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.145, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.58)),
      hairMat,
    );
    crownCap.scale.set(0.92, 1.12, 1.06);
    crownCap.position.set(0, -0.04, -0.012);
    hairGroup.add(crownCap);

    // Dense back & side curtain locks cascading past collar/shoulders
    for (let i = -7; i <= 7; i += 1) {
      const u = i / 7;
      const absU = Math.abs(u);
      const isSide = absU > 0.65;
      const zRoot = THREE.MathUtils.lerp(-0.115, 0.055, absU);
      const zMid = THREE.MathUtils.lerp(-0.145, 0.065, absU);
      const zTip = THREE.MathUtils.lerp(-0.13, 0.035, absU);
      const lock = createTaperedTubeGeo(
        [
          new THREE.Vector3(u * 0.115, 0.055, zRoot),
          new THREE.Vector3(u * (isSide ? 0.142 : 0.14), -0.14, zMid),
          new THREE.Vector3(u * 0.162, -0.34, zMid - 0.02),
          new THREE.Vector3(u * 0.17, -0.49, zTip),
        ],
        isSide ? 0.052 : 0.058,
        0.014,
        14,
        8,
        1.18,
      );
      hairGroup.add(new THREE.Mesh(track(lock), Math.abs(i) % 4 === 0 ? hairHighlightMat : hairMat));
    }

    // Smooth center-parted temple/cheek drapes hugging the elongated face silhouette
    for (const side of [-1, 1]) {
      const frontDrape = createTaperedTubeGeo(
        [
          new THREE.Vector3(side * 0.016, 0.088, 0.035),
          new THREE.Vector3(side * 0.095, 0.012, 0.098),
          new THREE.Vector3(side * 0.128, -0.155, 0.095),
          new THREE.Vector3(side * 0.148, -0.33, 0.082),
          new THREE.Vector3(side * 0.156, -0.45, 0.06),
        ],
        0.048,
        0.012,
        14,
        8,
        1.12,
      );
      hairGroup.add(new THREE.Mesh(track(frontDrape), hairMat));

      const templeFill = createTaperedTubeGeo(
        [
          new THREE.Vector3(side * 0.048, 0.078, 0.02),
          new THREE.Vector3(side * 0.118, -0.02, 0.072),
          new THREE.Vector3(side * 0.142, -0.22, 0.045),
          new THREE.Vector3(side * 0.155, -0.41, 0.015),
        ],
        0.046,
        0.014,
        12,
        7,
        1.16,
      );
      hairGroup.add(new THREE.Mesh(track(templeFill), side === 1 ? hairHighlightMat : hairMat));
    }
  } else if (appearance.hairStyle === 'mohawk') {
    // Tall sharp curved punk Liberty-fin crest
    for (let i = 0; i < 8; i += 1) {
      const t = i / 7;
      const zBase = THREE.MathUtils.lerp(0.11, -0.14, t);
      const finH = 0.25 - Math.abs(t - 0.35) * 0.11;
      const blade = createTaperedTubeGeo(
        [
          new THREE.Vector3(0, 0.02 - t * 0.06, zBase),
          new THREE.Vector3(0, finH * 0.58, zBase - 0.025),
          new THREE.Vector3(0, finH, zBase - 0.06),
        ],
        0.044,
        0.004,
        8,
        6,
        0.48,
      );
      hairGroup.add(new THREE.Mesh(track(blade), i % 2 === 0 ? hairMat : hairHighlightMat));
    }
  } else if (appearance.hairStyle === 'pompadour') {
    // Sculpted glossy rockabilly pompadour wave
    for (let i = -2; i <= 2; i += 1) {
      const x = i * 0.044;
      const roll = createTaperedTubeGeo(
        [
          new THREE.Vector3(x, 0.0, -0.12),
          new THREE.Vector3(x, 0.09, -0.02),
          new THREE.Vector3(x * 0.9, 0.125, 0.115),
          new THREE.Vector3(x * 0.85, 0.06, 0.165),
        ],
        0.046,
        0.022,
        11,
        7,
      );
      hairGroup.add(new THREE.Mesh(track(roll), Math.abs(i) <= 1 ? hairHighlightMat : hairMat));
    }
  } else if (appearance.hairStyle === 'dreads') {
    for (let i = 0; i < 14; i += 1) {
      const angle = (i / 14) * Math.PI * 1.65 + Math.PI * 0.18;
      const sx = Math.sin(angle) * 0.125;
      const sz = Math.cos(angle) * 0.125 - 0.01;
      const len = 0.34 + (i % 3) * 0.06;
      const cord = createTaperedTubeGeo(
        [
          new THREE.Vector3(sx * 0.85, 0.02, sz * 0.85),
          new THREE.Vector3(sx * 1.15, -len * 0.42, sz * 1.12),
          new THREE.Vector3(sx * 1.24, -len * 0.78, sz * 1.04),
          new THREE.Vector3(sx * 1.1, -len, sz * 1.15),
        ],
        0.024,
        0.014,
        10,
        6,
      );
      hairGroup.add(new THREE.Mesh(track(cord), i % 4 === 0 ? hairHighlightMat : hairMat));
    }
  } else if (appearance.hairStyle === 'bandana') {
    const band = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.142, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52)),
      outfitSecondaryMat,
    );
    band.scale.set(0.97, 1.06, 1.02);
    band.position.set(0, -0.055, -0.005);
    hairGroup.add(band);

    const foldRim = new THREE.Mesh(track(new THREE.TorusGeometry(0.136, 0.016, 7, 20)), outfitSecondaryMat);
    foldRim.rotation.x = Math.PI / 2;
    foldRim.position.set(0, -0.052, 0.002);
    hairGroup.add(foldRim);

    for (const side of [-1, 1]) {
      const tail = createTaperedTubeGeo(
        [
          new THREE.Vector3(0, -0.05, -0.145),
          new THREE.Vector3(side * 0.05, -0.16, -0.19),
          new THREE.Vector3(side * 0.09, -0.28, -0.16),
        ],
        0.026,
        0.008,
        8,
        6,
        0.6,
      );
      hairGroup.add(new THREE.Mesh(track(tail), outfitSecondaryMat));
    }
  }

  // Headwear (fitted smoothly over sculpted cranium)
  if (appearance.headwear === 'tophat') {
    const brim = new THREE.Mesh(track(new THREE.CylinderGeometry(0.24, 0.23, 0.022, 22)), bootMat);
    brim.position.y = 0.275;
    brim.scale.set(1.02, 1, 1.12);
    const crown = new THREE.Mesh(track(new THREE.CylinderGeometry(0.15, 0.122, 0.26, 20)), bootMat);
    crown.position.y = 0.405;
    const band = new THREE.Mesh(track(new THREE.CylinderGeometry(0.132, 0.128, 0.045, 20)), metalMat);
    band.position.y = 0.31;
    head.add(brim, crown, band);
  } else if (appearance.headwear === 'cowboy') {
    const brim = new THREE.Mesh(track(new THREE.TorusGeometry(0.2, 0.085, 8, 22)), outfitSecondaryMat);
    brim.rotation.x = Math.PI / 2;
    brim.scale.set(1.05, 1.28, 0.18);
    brim.position.y = 0.268;
    const crown = new THREE.Mesh(track(createLimbGeo(0.15, 0.11, 0.135, 0.138, 0.94, 1.12, 16)), outfitSecondaryMat);
    crown.position.y = 0.265;
    head.add(brim, crown);
  } else if (appearance.headwear === 'beanie') {
    const cap = new THREE.Mesh(track(new THREE.SphereGeometry(0.156, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62)), outfitSecondaryMat);
    cap.scale.set(1.0, 0.95, 1.08);
    cap.position.set(0, 0.21, -0.015);
    const cuff = new THREE.Mesh(track(new THREE.TorusGeometry(0.145, 0.026, 8, 20)), outfitPrimaryMat);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = 0.22;
    head.add(cap, cuff);
  } else if (appearance.headwear === 'crown') {
    const ring = new THREE.Mesh(track(new THREE.TorusGeometry(0.148, 0.016, 8, 18)), metalMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.28;
    head.add(ring);
    const spGeo = track(new THREE.ConeGeometry(0.02, 0.115, 5));
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      const sp = new THREE.Mesh(spGeo, metalMat);
      sp.position.set(Math.cos(a) * 0.142, 0.335, Math.sin(a) * 0.142);
      head.add(sp);
    }
  }

  // Eyewear with sculpted ear stems
  const stemGeo = track(new THREE.BoxGeometry(0.008, 0.01, 0.15));
  if (appearance.eyewear === 'aviator') {
    for (const side of [-1, 1]) {
      const lens = new THREE.Mesh(track(new THREE.SphereGeometry(0.042, 12, 10)), lensMat);
      lens.scale.set(1.06, 0.85, 0.24);
      lens.position.set(side * 0.048, 0.156, 0.142);
      const rim = new THREE.Mesh(track(new THREE.TorusGeometry(0.04, 0.005, 6, 14)), metalMat);
      rim.position.set(side * 0.048, 0.156, 0.144);
      const stem = new THREE.Mesh(stemGeo, metalMat);
      stem.position.set(side * 0.115, 0.162, 0.068);
      head.add(lens, rim, stem);
    }
    const bar = new THREE.Mesh(track(new THREE.BoxGeometry(0.22, 0.009, 0.012)), metalMat);
    bar.position.set(0, 0.184, 0.148);
    head.add(bar);
  } else if (appearance.eyewear === 'round') {
    for (const side of [-1, 1]) {
      const rim = new THREE.Mesh(track(new THREE.TorusGeometry(0.036, 0.006, 7, 16)), metalMat);
      rim.position.set(side * 0.046, 0.156, 0.148);
      const glass = new THREE.Mesh(track(new THREE.CircleGeometry(0.033, 14)), lensMat);
      glass.position.set(side * 0.046, 0.156, 0.147);
      const stem = new THREE.Mesh(stemGeo, metalMat);
      stem.position.set(side * 0.115, 0.158, 0.072);
      head.add(rim, glass, stem);
    }
  } else if (appearance.eyewear === 'visor') {
    const visor = new THREE.Mesh(track(new THREE.CylinderGeometry(0.148, 0.148, 0.066, 16, 1, true, -0.78, 1.56)), lensMat);
    visor.position.set(0, 0.156, 0.016);
    const frame = new THREE.Mesh(track(new THREE.TorusGeometry(0.15, 0.007, 6, 18, 1.58)), metalMat);
    frame.rotation.x = Math.PI / 2;
    frame.rotation.z = Math.PI / 2 - 0.79;
    frame.position.set(0, 0.19, 0.016);
    head.add(visor, frame);
  }

  // Smooth Organic Arms with Continuous Joint Spheres + Articulated GH3 Hands
  const upperSleeveMat =
    appearance.outfitStyle === 'denim_vest' || appearance.outfitStyle === 'grunge_tank'
      ? skinMat
      : outfitPrimaryMat;
  const lowerSleeveMat = appearance.outfitStyle === 'grunge_tank' ? skinMat : upperSleeveMat;

  const isShortSleeveTee = appearance.outfitStyle === 'grunge_tank';

  const makeArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.27 * bodyScale.width, 0.3, 0);
    chest.add(shoulder);

    // Muscular sculpted deltoid cap (covered by fitted matte tee sleeve on grunge_tank)
    const deltoid = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.082 * bodyScale.limb, 16, 12)),
      isShortSleeveTee ? outfitPrimaryMat : upperSleeveMat,
    );
    deltoid.scale.set(1.06, 1.12, 1.02);
    deltoid.castShadow = true;
    shoulder.add(deltoid);

    // Fitted matte short sleeve wrapping upper deltoid/bicep so muscular arms emerge cleanly
    if (isShortSleeveTee) {
      const sleeve = new THREE.Mesh(
        track(createLimbGeo(0.145, 0.08 * bodyScale.limb, 0.081 * bodyScale.limb, 0.078 * bodyScale.limb, 1.02, 1.05, 16)),
        outfitPrimaryMat,
      );
      sleeve.position.y = -0.135;
      sleeve.castShadow = true;
      shoulder.add(sleeve);
    }

    // Defined sculpted bicep/tricep tapering cleanly into elbow
    const upper = new THREE.Mesh(
      track(createLimbGeo(0.31, 0.072 * bodyScale.limb, 0.079 * bodyScale.limb, 0.056 * bodyScale.limb, 0.99, 1.07, 16)),
      upperSleeveMat,
    );
    upper.position.y = -0.31;
    upper.castShadow = true;
    shoulder.add(upper);

    const forearm = new THREE.Group();
    forearm.position.set(0, -0.31, 0);
    shoulder.add(forearm);

    const elbow = new THREE.Mesh(track(new THREE.SphereGeometry(0.056 * bodyScale.limb, 12, 10)), lowerSleeveMat);
    forearm.add(elbow);

    // Athletic tapered forearm
    const lower = new THREE.Mesh(
      track(createLimbGeo(0.28, 0.062 * bodyScale.limb, 0.059 * bodyScale.limb, 0.041 * bodyScale.limb, 0.99, 1.04, 16)),
      lowerSleeveMat,
    );
    lower.position.y = -0.28;
    lower.castShadow = true;
    forearm.add(lower);

    if (appearance.gearStyle === 'wristbands') {
      const band = new THREE.Mesh(track(new THREE.CylinderGeometry(0.048 * bodyScale.limb, 0.045 * bodyScale.limb, 0.078, 12)), bootMat);
      band.position.y = -0.22;
      forearm.add(band);
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2;
        const stud = new THREE.Mesh(track(new THREE.ConeGeometry(0.008, 0.02, 4)), metalMat);
        stud.position.set(Math.sin(a) * 0.05 * bodyScale.limb, -0.22, Math.cos(a) * 0.05 * bodyScale.limb);
        stud.rotation.set(Math.cos(a) * (Math.PI / 2), 0, -Math.sin(a) * (Math.PI / 2));
        forearm.add(stud);
      }
    }

    const builtHand = buildSculptedHand(side, bodyScale.limb, skinMat, metalMat, track, disposables, side === -1);
    builtHand.group.position.y = -0.275;
    forearm.add(builtHand.group);

    return { shoulder, forearm, setHorns: builtHand.setHorns };
  };

  const leftArm = makeArm(1);
  const rightArm = makeArm(-1);

  // Relaxed Cargo/Rock Pants with 3D Outer Thigh Pockets + Chunky Combat Boots
  const makeLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.125 * bodyScale.width, -0.05, 0);
    hips.add(hip);

    const hipJoint = new THREE.Mesh(track(new THREE.SphereGeometry(0.095 * bodyScale.limb, 14, 10)), pantsMat);
    hip.add(hipJoint);

    const thigh = new THREE.Mesh(
      track(createLimbGeo(0.45, 0.102 * bodyScale.limb, 0.098 * bodyScale.limb, 0.08 * bodyScale.limb, 0.99, 1.07, 16)),
      pantsMat,
    );
    thigh.position.y = -0.45;
    thigh.castShadow = true;
    hip.add(thigh);

    // 3D sculpted outer thigh cargo pocket + flap
    const pocketBody = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.044 * bodyScale.limb, 0.165, 0.122 * bodyScale.limb)),
      pantsMat,
    );
    pocketBody.position.set(side * 0.094 * bodyScale.limb, -0.255, 0.012);
    pocketBody.rotation.z = side * 0.05;
    pocketBody.castShadow = true;
    hip.add(pocketBody);

    const pocketFlap = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.052 * bodyScale.limb, 0.048, 0.128 * bodyScale.limb)),
      pantsMat,
    );
    pocketFlap.position.set(side * 0.096 * bodyScale.limb, -0.175, 0.012);
    pocketFlap.rotation.z = side * 0.05;
    hip.add(pocketFlap);

    const shin = new THREE.Group();
    shin.position.set(0, -0.45, 0);
    hip.add(shin);

    const knee = new THREE.Mesh(track(new THREE.SphereGeometry(0.078 * bodyScale.limb, 12, 10)), pantsMat);
    shin.add(knee);

    const calf = new THREE.Mesh(
      track(createLimbGeo(0.32, 0.084 * bodyScale.limb, 0.086 * bodyScale.limb, 0.088 * bodyScale.limb, 1.0, 1.1, 16)),
      pantsMat,
    );
    calf.position.y = -0.32;
    calf.castShadow = true;
    shin.add(calf);

    const boot = buildPlatformBoot(bodyScale.limb, bootMat, metalMat, track, disposables);
    shin.add(boot);

    return { hip, shin };
  };

  const leftLeg = makeLeg(1);
  const rightLeg = makeLeg(-1);

  return {
    bones: {
      root,
      hips,
      spine,
      chest,
      neck,
      head,
      leftShoulder: leftArm.shoulder,
      leftForearm: leftArm.forearm,
      rightShoulder: rightArm.shoulder,
      rightForearm: rightArm.forearm,
      leftHip: leftLeg.hip,
      leftShin: leftLeg.shin,
      rightHip: rightLeg.hip,
      rightShin: rightLeg.shin,
      guitarMount,
      hairGroup,
      setRightHandHorns: rightArm.setHorns,
    },
    dispose: () => {
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
