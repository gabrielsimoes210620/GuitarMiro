import * as THREE from 'three';
import type { MocapPoseId } from '../types/game';

export interface MocapPoseMeta {
  id: MocapPoseId;
  label: string;
  description: string;
}

export const MOCAP_POSES: MocapPoseMeta[] = [
  { id: 'idle', label: 'Balanço', description: 'Postura relaxada com mão esquerda na escala' },
  { id: 'riff', label: 'Riff Pesado', description: 'Base aberta e palhetada forte no ritmo' },
  { id: 'solo', label: 'Solo Shred', description: 'Inclinação para trás e digitação veloz no agudo' },
  { id: 'headbang', label: 'Headbang', description: 'Tronco curvado com impacto no tempo' },
  { id: 'starpower', label: 'Star Power', description: 'Salto e braço da guitarra erguido ao céu' },
  { id: 'victory', label: 'Pose Final', description: 'Comemoração com guitarra erguida e punho ao alto' },
];

export interface RockstarRigBones {
  root: THREE.Group;
  hips: THREE.Group;
  spine: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  leftShoulder: THREE.Group;
  leftForearm: THREE.Group;
  rightShoulder: THREE.Group;
  rightForearm: THREE.Group;
  leftHip: THREE.Group;
  leftShin: THREE.Group;
  rightHip: THREE.Group;
  rightShin: THREE.Group;
  guitarMount: THREE.Group;
  hairGroup: THREE.Group;
  setRightHandHorns?: (horns: boolean) => void;
}

export interface PoseSample {
  hipsY: number;
  hipsZ: number;
  hipsRotY: number;
  hipsRotX: number;
  spineX: number;
  spineY: number;
  spineZ: number;
  chestX: number;
  chestY: number;
  headX: number;
  headY: number;
  headZ: number;
  // Legs (FK)
  lHipX: number;
  lHipZ: number;
  lShinX: number;
  rHipX: number;
  rHipZ: number;
  rShinX: number;
  // Guitar orientation relative to chest (neck is local +Y, so NEGATIVE Z points neck toward +X left/fretting shoulder!)
  guitarRotX: number;
  guitarRotY: number;
  guitarRotZ: number;
  guitarPosY: number;
  guitarPosX: number;
  // Realistic playing targets in guitarMount LOCAL coordinates
  fretNeckY: number; // 0.30 (high frets) .. 0.80 (nut/low frets)
  strumY: number; // -0.18 .. 0.04 (over bridge / pickups)
  strumZ: number; // distance off string face
  strumX: number; // lateral sweep across strings
  // 0 = right arm locked on strings via IK, 1 = free celebratory fist pump
  rFreeAmount: number;
  hairSwing: number;
}

// Segment lengths matching rockstarBuilder.ts arm geometry
const UPPER_ARM_LEN = 0.31;
const LOWER_ARM_LEN = 0.34; // forearm (0.28) + mid-palm grip offset (~0.06)

// Module-scoped zero-GC scratch math helpers
const _targetLocal = new THREE.Vector3();
const _shoulderPos = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _elbowPole = new THREE.Vector3();
const _ortho = new THREE.Vector3();
const _elbowPos = new THREE.Vector3();
const _upperVec = new THREE.Vector3();
const _lowerVec = new THREE.Vector3();
const _lowerInUpper = new THREE.Vector3();
const _qUpper = new THREE.Quaternion();
const _qUpperInv = new THREE.Quaternion();
const _qLower = new THREE.Quaternion();
const _downAxis = new THREE.Vector3(0, -1, 0);
const _guitarPos = new THREE.Vector3();
const _guitarEuler = new THREE.Euler();
const _guitarQuat = new THREE.Quaternion();
const _guitarMat = new THREE.Matrix4();
const _unitScale = new THREE.Vector3(1, 1, 1);

/**
 * Analytic 2-bone Inverse Kinematics solver in chest local space.
 * Places the player's wrist/grip point accurately on the guitar neck or strumming zone
 * with zero heap allocations and natural downward-outward elbow bend.
 */
function solveArmIKInChestSpace(
  shoulder: THREE.Group,
  forearm: THREE.Group,
  targetInChest: THREE.Vector3,
  poleDir: THREE.Vector3,
  armScale: number,
): void {
  const L1 = UPPER_ARM_LEN * armScale;
  const L2 = LOWER_ARM_LEN * armScale;

  _shoulderPos.copy(shoulder.position);
  _dir.subVectors(targetInChest, _shoulderPos);
  const rawDist = _dir.length();
  const minDist = Math.abs(L1 - L2) + 0.03;
  const maxDist = L1 + L2 - 0.015;
  const d = THREE.MathUtils.clamp(rawDist, minDist, maxDist);

  if (rawDist > 0.0001) _dir.multiplyScalar(1 / rawDist);
  else _dir.set(0, -1, 0);

  // Law of cosines for elbow distance along shoulder->target axis
  const cosAngle = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const along = L1 * cosAngle;
  const perp = Math.sqrt(Math.max(0, L1 * L1 - along * along));

  // Orthogonalize pole vector against shoulder->target direction
  _ortho.copy(poleDir).addScaledVector(_dir, -poleDir.dot(_dir));
  if (_ortho.lengthSq() < 0.0001) {
    _ortho.set(0, -1, 0.25);
  }
  _ortho.normalize();

  _elbowPos.copy(_shoulderPos).addScaledVector(_dir, along).addScaledVector(_ortho, perp);
  _upperVec.subVectors(_elbowPos, _shoulderPos).normalize();
  _lowerVec.subVectors(targetInChest, _elbowPos).normalize();

  // Align upper arm local -Y axis toward elbow
  _qUpper.setFromUnitVectors(_downAxis, _upperVec);
  shoulder.quaternion.copy(_qUpper);

  // Express lower arm direction in upper-arm local space & align local -Y toward target
  _qUpperInv.copy(_qUpper).invert();
  _lowerInUpper.copy(_lowerVec).applyQuaternion(_qUpperInv).normalize();
  _qLower.setFromUnitVectors(_downAxis, _lowerInUpper);
  forearm.quaternion.copy(_qLower);
}

function createEmptyPose(): PoseSample {
  return {
    hipsY: 0,
    hipsZ: 0,
    hipsRotY: 0,
    hipsRotX: 0,
    spineX: 0,
    spineY: 0,
    spineZ: 0,
    chestX: 0,
    chestY: 0,
    headX: 0,
    headY: 0,
    headZ: 0,
    lHipX: 0,
    lHipZ: 0,
    lShinX: 0,
    rHipX: 0,
    rHipZ: 0,
    rShinX: 0,
    guitarRotX: -0.08,
    guitarRotY: 0.08,
    guitarRotZ: -1.04,
    guitarPosY: 0.02,
    guitarPosX: 0.0,
    fretNeckY: 0.56,
    strumY: -0.08,
    strumZ: 0.075,
    strumX: 0,
    rFreeAmount: 0,
    hairSwing: 0,
  };
}

/**
 * Evaluates a realistic Guitar Hero stage performance pose at time `t` (in seconds).
 * Guitar neck points toward +X (player's LEFT shoulder / fretting arm) via negative guitarRotZ!
 */
export function evaluateMocapPose(
  pose: MocapPoseId,
  t: number,
  bpm: number,
  strumImpulse: number,
  out: PoseSample,
): PoseSample {
  const beatHz = Math.max(45, Math.min(240, bpm)) / 60;
  const w = t * beatHz * Math.PI; // half-beat pulse
  const beat = Math.sin(w);
  const beat2 = Math.sin(w * 2);
  const slow = Math.sin(w * 0.5);
  // Crisp downstroke / upstroke strumming oscillation reinforced by real note hits
  const strumStroke = Math.sin(w * 4) * 0.055 + strumImpulse * 0.068;

  out.rFreeAmount = 0;
  out.guitarPosX = -0.03;

  if (pose === 'idle') {
    out.hipsY = Math.sin(w * 0.5) * 0.02;
    out.hipsZ = slow * 0.025;
    out.hipsRotY = slow * 0.08;
    out.hipsRotX = 0.02;
    out.spineX = 0.04 + beat * 0.015;
    out.spineY = slow * 0.05;
    out.spineZ = -slow * 0.02;
    out.chestX = 0.02;
    out.chestY = -slow * 0.04;
    out.headX = beat * 0.055;
    out.headY = slow * 0.14;
    out.headZ = Math.sin(w * 0.35) * 0.04;
    out.lHipX = -0.06;
    out.lHipZ = 0.12;
    out.lShinX = 0.1;
    out.rHipX = -0.05;
    out.rHipZ = -0.12;
    out.rShinX = 0.08;
    // Neck angled comfortably across body toward player's left hand (+X)
    out.guitarRotX = -0.08;
    out.guitarRotY = -0.12;
    out.guitarRotZ = -1.04 + beat * 0.03;
    out.guitarPosY = 0.0;
    out.fretNeckY = 0.58 + Math.sin(w * 0.45) * 0.06;
    out.strumY = -0.08;
    out.strumX = Math.sin(w * 2) * 0.025 + strumImpulse * 0.04;
    out.strumZ = 0.072;
    out.hairSwing = beat * 0.05;
    return out;
  }

  if (pose === 'riff') {
    const bounce = Math.abs(beat);
    out.hipsY = -0.055 + bounce * 0.05;
    out.hipsZ = slow * 0.055;
    out.hipsRotY = slow * 0.22 - 0.1;
    out.hipsRotX = 0.1;
    out.spineX = 0.12 + bounce * 0.07;
    out.spineY = slow * 0.12;
    out.spineZ = -slow * 0.04;
    out.chestX = 0.07;
    out.chestY = 0.1;
    out.headX = 0.1 + beat * 0.16;
    out.headY = -0.08 + slow * 0.15;
    out.headZ = slow * 0.07;
    // Wide power stance
    out.lHipX = -0.22;
    out.lHipZ = 0.24;
    out.lShinX = 0.34;
    out.rHipX = -0.14;
    out.rHipZ = -0.24;
    out.rShinX = 0.28;
    out.guitarRotX = -0.1;
    out.guitarRotY = -0.16;
    out.guitarRotZ = -1.12 + beat * 0.055;
    out.guitarPosY = bounce * 0.015;
    // Fretting shifts across power-chord region on fretboard
    out.fretNeckY = 0.54 + Math.sin(w * 0.75) * 0.11;
    out.strumY = -0.095;
    out.strumX = strumStroke;
    out.strumZ = 0.078;
    out.hairSwing = beat * 0.18;
    return out;
  }

  if (pose === 'solo') {
    const shred = Math.sin(w * 3.2);
    out.hipsY = -0.035 + Math.sin(w * 0.5) * 0.03;
    out.hipsZ = -0.07 + slow * 0.05;
    out.hipsRotY = 0.2 + slow * 0.22;
    out.hipsRotX = -0.14;
    out.spineX = -0.18 + Math.sin(w) * 0.04;
    out.spineY = -0.1 + slow * 0.12;
    out.spineZ = 0.06;
    out.chestX = -0.15;
    out.chestY = 0.12;
    out.headX = -0.2 + Math.sin(w * 2) * 0.07;
    out.headY = 0.18 + slow * 0.18; // Looks toward the fretting hand!
    out.headZ = -0.12;
    out.lHipX = -0.26;
    out.lHipZ = 0.26;
    out.lShinX = 0.4;
    out.rHipX = -0.08;
    out.rHipZ = -0.24;
    out.rShinX = 0.18;
    // Raised dramatic neck angled up toward soloing hand
    out.guitarRotX = -0.16;
    out.guitarRotY = -0.2;
    out.guitarRotZ = -0.78 + slow * 0.08;
    out.guitarPosY = 0.05;
    // Rapid sweeping up high frets (closer to body) and down mid-neck
    out.fretNeckY = 0.44 + shred * 0.18;
    out.strumY = -0.06;
    out.strumX = Math.sin(w * 7) * 0.048 + strumImpulse * 0.04;
    out.strumZ = 0.072;
    out.hairSwing = -0.16 + Math.sin(w * 2) * 0.14;
    return out;
  }

  if (pose === 'headbang') {
    const bang = Math.sin(w * 2);
    const dip = Math.max(0, bang);
    out.hipsY = -0.11 + (1 - dip) * 0.07;
    out.hipsZ = Math.sin(w) * 0.055;
    out.hipsRotY = Math.sin(w * 0.5) * 0.14;
    out.hipsRotX = 0.2 + dip * 0.12;
    out.spineX = 0.2 + dip * 0.22;
    out.spineY = Math.sin(w) * 0.08;
    out.spineZ = 0;
    out.chestX = 0.14 + dip * 0.16;
    out.chestY = 0;
    out.headX = 0.15 + bang * 0.48;
    out.headY = Math.sin(w * 0.5) * 0.16;
    out.headZ = Math.sin(w) * 0.1;
    out.lHipX = -0.32;
    out.lHipZ = 0.28;
    out.lShinX = 0.48;
    out.rHipX = -0.26;
    out.rHipZ = -0.28;
    out.rShinX = 0.42;
    out.guitarRotX = -0.04;
    out.guitarRotY = -0.12;
    out.guitarRotZ = -1.2 + dip * 0.12;
    out.guitarPosY = -0.03;
    out.fretNeckY = 0.56 + Math.sin(w) * 0.07;
    out.strumY = -0.1;
    out.strumX = beat2 * 0.05 + strumImpulse * 0.05;
    out.strumZ = 0.08;
    out.hairSwing = bang * 0.48;
    return out;
  }

  if (pose === 'starpower') {
    const hop = Math.abs(Math.sin(w * 1.15));
    out.hipsY = 0.08 + hop * 0.22;
    out.hipsZ = Math.sin(w) * 0.05;
    out.hipsRotY = Math.sin(w * 0.7) * 0.28;
    out.hipsRotX = -0.08;
    out.spineX = -0.16;
    out.spineY = Math.sin(w * 0.5) * 0.16;
    out.spineZ = -0.06;
    out.chestX = -0.14;
    out.chestY = 0.1;
    out.headX = -0.24 + Math.sin(w * 2) * 0.1;
    out.headY = Math.sin(w) * 0.18;
    out.headZ = -0.1;
    out.lHipX = -0.22 - hop * 0.16;
    out.lHipZ = 0.22;
    out.lShinX = 0.34 + hop * 0.38;
    out.rHipX = -0.12 - hop * 0.12;
    out.rHipZ = -0.22;
    out.rShinX = 0.2 + hop * 0.32;
    // Neck skyward toward truss lights while left hand stays locked on fretboard!
    out.guitarRotX = -0.14;
    out.guitarRotY = -0.18;
    out.guitarRotZ = -0.52 + Math.sin(w) * 0.08;
    out.guitarPosY = 0.11;
    out.fretNeckY = 0.52 + Math.sin(w * 1.5) * 0.1;
    out.strumY = -0.08;
    out.strumX = strumStroke * 1.1;
    out.strumZ = 0.08;
    out.hairSwing = -hop * 0.26 + Math.sin(w * 2) * 0.12;
    return out;
  }

  // victory: guitar raised diagonally, right arm punches skyward
  out.hipsY = 0.02 + Math.sin(w * 0.5) * 0.02;
  out.hipsZ = 0;
  out.hipsRotY = Math.sin(w * 0.35) * 0.16;
  out.hipsRotX = -0.05;
  out.spineX = -0.12;
  out.spineY = Math.sin(w * 0.5) * 0.08;
  out.spineZ = -0.04;
  out.chestX = -0.1;
  out.chestY = 0.08;
  out.headX = -0.14 + Math.sin(w) * 0.06;
  out.headY = Math.sin(w * 0.4) * 0.18;
  out.headZ = 0.05;
  out.lHipX = -0.12;
  out.lHipZ = 0.2;
  out.lShinX = 0.16;
  out.rHipX = -0.1;
  out.rHipZ = -0.2;
  out.rShinX = 0.12;
  out.guitarRotX = -0.1;
  out.guitarRotY = -0.12;
  out.guitarRotZ = -0.58;
  out.guitarPosY = 0.1;
  out.fretNeckY = 0.58;
  out.strumY = -0.08;
  out.strumX = 0;
  out.strumZ = 0.08;
  out.rFreeAmount = 1;
  out.hairSwing = Math.sin(w) * 0.08;
  return out;
}

export class MocapPoseController {
  private readonly current = createEmptyPose();
  private readonly target = createEmptyPose();
  private initialized = false;
  private strumImpulse = 0;

  triggerStrum(intensity = 1): void {
    this.strumImpulse = Math.min(1.5, Math.max(this.strumImpulse, intensity));
  }

  update(rig: RockstarRigBones, pose: MocapPoseId, t: number, bpm: number, delta: number): void {
    this.strumImpulse = THREE.MathUtils.damp(this.strumImpulse, 0, 13, delta);
    evaluateMocapPose(pose, t, bpm, this.strumImpulse, this.target);

    const lambda = this.initialized ? 9.0 : 100;
    this.initialized = true;
    const c = this.current;
    const dst = this.target;
    const d = (a: number, b: number) => THREE.MathUtils.damp(a, b, lambda, delta);

    c.hipsY = d(c.hipsY, dst.hipsY);
    c.hipsZ = d(c.hipsZ, dst.hipsZ);
    c.hipsRotY = d(c.hipsRotY, dst.hipsRotY);
    c.hipsRotX = d(c.hipsRotX, dst.hipsRotX);
    c.spineX = d(c.spineX, dst.spineX);
    c.spineY = d(c.spineY, dst.spineY);
    c.spineZ = d(c.spineZ, dst.spineZ);
    c.chestX = d(c.chestX, dst.chestX);
    c.chestY = d(c.chestY, dst.chestY);
    c.headX = d(c.headX, dst.headX);
    c.headY = d(c.headY, dst.headY);
    c.headZ = d(c.headZ, dst.headZ);
    c.lHipX = d(c.lHipX, dst.lHipX);
    c.lHipZ = d(c.lHipZ, dst.lHipZ);
    c.lShinX = d(c.lShinX, dst.lShinX);
    c.rHipX = d(c.rHipX, dst.rHipX);
    c.rHipZ = d(c.rHipZ, dst.rHipZ);
    c.rShinX = d(c.rShinX, dst.rShinX);
    c.guitarRotX = d(c.guitarRotX, dst.guitarRotX);
    c.guitarRotY = d(c.guitarRotY, dst.guitarRotY);
    c.guitarRotZ = d(c.guitarRotZ, dst.guitarRotZ);
    c.guitarPosY = d(c.guitarPosY, dst.guitarPosY);
    c.guitarPosX = d(c.guitarPosX, dst.guitarPosX);
    c.fretNeckY = d(c.fretNeckY, dst.fretNeckY);
    c.strumY = d(c.strumY, dst.strumY);
    c.strumZ = d(c.strumZ, dst.strumZ);
    c.strumX = THREE.MathUtils.damp(c.strumX, dst.strumX, 24, delta);
    c.rFreeAmount = d(c.rFreeAmount, dst.rFreeAmount);
    c.hairSwing = d(c.hairSwing, dst.hairSwing);

    // Apply torso, head, legs & guitar orientation
    rig.hips.position.y = 0.96 + c.hipsY;
    rig.hips.position.z = c.hipsZ;
    rig.hips.rotation.set(c.hipsRotX, c.hipsRotY, 0);
    rig.spine.rotation.set(c.spineX, c.spineY, c.spineZ);
    rig.chest.rotation.set(c.chestX, c.chestY, 0);
    rig.head.rotation.set(c.headX, c.headY, c.headZ);
    rig.leftHip.rotation.set(c.lHipX, 0, c.lHipZ);
    rig.leftShin.rotation.set(c.lShinX, 0, 0);
    rig.rightHip.rotation.set(c.rHipX, 0, c.rHipZ);
    rig.rightShin.rotation.set(c.rShinX, 0, 0);

    rig.guitarMount.position.x = c.guitarPosX;
    rig.guitarMount.position.y = 0.05 + c.guitarPosY;
    rig.guitarMount.rotation.set(c.guitarRotX, c.guitarRotY, c.guitarRotZ);
    rig.hairGroup.rotation.x = c.hairSwing;

    // Build guitarMount -> chest transform matrix for exact hand-to-guitar IK
    _guitarPos.copy(rig.guitarMount.position);
    _guitarEuler.set(c.guitarRotX, c.guitarRotY, c.guitarRotZ);
    _guitarQuat.setFromEuler(_guitarEuler);
    _guitarMat.compose(_guitarPos, _guitarQuat, _unitScale);

    // Limb lengths in rockstarBuilder.ts (0.31 upper, 0.28 forearm + ~0.06 grip) are fixed regardless of shoulder width
    const armScale = 1.0;

    // 1. LEFT ARM (fretting hand): LOCKED directly behind/on the fretboard neck!
    _targetLocal.set(0.015, c.fretNeckY, 0.038).applyMatrix4(_guitarMat);
    _elbowPole.set(0.45, -1.0, 0.15).normalize();
    solveArmIKInChestSpace(rig.leftShoulder, rig.leftForearm, _targetLocal, _elbowPole, armScale);

    // 2. RIGHT ARM (strumming hand): LOCKED directly over pickups/strings OR raised victory devil-horns!
    if (c.rFreeAmount > 0.5) {
      rig.setRightHandHorns?.(true);
      const wave = Math.sin(t * (Math.max(45, bpm) / 60) * Math.PI);
      rig.rightShoulder.rotation.set(-2.55 + wave * 0.16, 0, -0.34);
      rig.rightForearm.rotation.set(-0.28, 0, 0);
    } else {
      rig.setRightHandHorns?.(false);
      _targetLocal.set(c.strumX, c.strumY, c.strumZ).applyMatrix4(_guitarMat);
      _elbowPole.set(-0.85, -0.45, 0.35).normalize();
      solveArmIKInChestSpace(rig.rightShoulder, rig.rightForearm, _targetLocal, _elbowPole, armScale);
    }
  }
}
