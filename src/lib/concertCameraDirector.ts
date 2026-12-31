import * as THREE from 'three';

export type ConcertShotId =
  | 'wide_crane'
  | 'hero_low'
  | 'fretboard_close'
  | 'strum_close'
  | 'side_profile'
  | 'backstage_crowd'
  | 'portrait_attitude'
  | 'starpower_orbit';

export interface BandTargetInfo {
  id: string;
  position: THREE.Vector3; // World position of character feet on riser
  scale: number;
  combo: number;
  starPowerActive: boolean;
}

export interface DirectorContext {
  timeSec: number;
  delta: number;
  bpm: number;
  isPlaying: boolean;
  isPaused: boolean;
  sectionName: string;
  combo: number;
  starPowerActive: boolean;
  members: BandTargetInfo[];
}

// Zero-GC pre-allocated scratch vectors
const _focus = new THREE.Vector3();
const _desiredPos = new THREE.Vector3();
const _desiredLook = new THREE.Vector3();

/**
 * Live Multi-Camera Concert Director modeled directly after Guitar Hero III's background stage broadcast.
 * Performs crisp TV hard-cuts synchronized to BPM beats & song sections (intro/verse/chorus/solo/Star Power),
 * keeping framing clear in the UPPER portion of the viewport so the locked foreground highway stays unobstructed.
 */
export class ConcertCameraDirector {
  private currentShot: ConcertShotId = 'wide_crane';
  private shotStartSec = 0;
  private shotDurationSec = 4.0;
  private shotElapsedSec = 0;
  private targetMemberIdx = 0;
  private sideSign = 1;
  private lastSectionName = '';
  private lastStarPower = false;
  private lastCutBeat = -1;
  private initialized = false;

  reset(): void {
    this.currentShot = 'wide_crane';
    this.shotStartSec = 0;
    this.shotElapsedSec = 0;
    this.targetMemberIdx = 0;
    this.sideSign = 1;
    this.lastSectionName = '';
    this.lastStarPower = false;
    this.lastCutBeat = -1;
    this.initialized = false;
  }

  getActiveShot(): ConcertShotId {
    return this.currentShot;
  }

  private pickNextShot(ctx: DirectorContext): void {
    const isSolo = /solo|shred|lead/i.test(ctx.sectionName) || ctx.combo >= 30;
    const isChorus = /refr|chorus|final|epic|bridge|ponte/i.test(ctx.sectionName);
    const partyCount = ctx.members.length;

    let pool: ConcertShotId[];
    if (ctx.starPowerActive) {
      pool = ['starpower_orbit', 'hero_low', 'fretboard_close', 'backstage_crowd'];
    } else if (isSolo) {
      pool = ['fretboard_close', 'side_profile', 'strum_close', 'hero_low', 'portrait_attitude'];
    } else if (isChorus) {
      pool = ['hero_low', 'wide_crane', 'backstage_crowd', 'strum_close', 'portrait_attitude'];
    } else {
      pool = ['wide_crane', 'hero_low', 'portrait_attitude', 'strum_close', 'side_profile'];
    }

    // Avoid repeating identical consecutive shots
    const filtered = pool.filter((s) => s !== this.currentShot);
    const choices = filtered.length > 0 ? filtered : pool;
    const next = choices[Math.floor(Math.random() * choices.length)];
    this.currentShot = next;
    this.shotStartSec = ctx.timeSec;
    this.shotElapsedSec = 0;
    this.sideSign = Math.random() > 0.5 ? 1 : -1;

    // Beat-calibrated hold length
    const secPerBeat = 60 / Math.max(55, Math.min(220, ctx.bpm));
    const beats = ctx.starPowerActive ? 4 : isSolo ? 3.5 : isChorus ? 4.5 : 6.5;
    this.shotDurationSec = THREE.MathUtils.clamp(secPerBeat * beats, 1.9, 5.2);

    // Choose focus bandmate in Party mode: prioritize Star Power or top combo on close-ups
    if (partyCount > 1) {
      let bestIdx = -1;
      for (let i = 0; i < partyCount; i += 1) {
        if (ctx.members[i].starPowerActive) {
          bestIdx = i;
          break;
        }
      }
      if (bestIdx >= 0) {
        this.targetMemberIdx = bestIdx;
      } else {
        this.targetMemberIdx = (this.targetMemberIdx + 1) % partyCount;
      }
    } else {
      this.targetMemberIdx = 0;
    }
  }

  update(camera: THREE.PerspectiveCamera, ctx: DirectorContext): void {
    if (!this.initialized) {
      this.initialized = true;
      this.currentShot = ctx.members.length > 1 ? 'wide_crane' : 'hero_low';
      this.shotStartSec = ctx.timeSec;
      this.shotDurationSec = 3.6;
      this.shotElapsedSec = 0;
    }

    // Advance internal cut clock only when actively playing
    const active = ctx.isPlaying && !ctx.isPaused;
    if (active) {
      this.shotElapsedSec += ctx.delta;
    }

    const secPerBeat = 60 / Math.max(55, Math.min(220, ctx.bpm));
    const currentBeat = Math.floor(ctx.timeSec / secPerBeat);

    const sectionChanged = Boolean(ctx.sectionName && ctx.sectionName !== this.lastSectionName);
    const starTriggered = ctx.starPowerActive && !this.lastStarPower;
    this.lastSectionName = ctx.sectionName;
    this.lastStarPower = ctx.starPowerActive;

    const shouldCut =
      active &&
      (starTriggered ||
        (sectionChanged && this.shotElapsedSec > 1.2) ||
        (this.shotElapsedSec >= this.shotDurationSec && currentBeat !== this.lastCutBeat));

    if (shouldCut) {
      this.lastCutBeat = currentBeat;
      this.pickNextShot(ctx);
    }

    // Resolve featured bandmate anchor
    const count = ctx.members.length;
    const member = ctx.members[Math.min(this.targetMemberIdx, Math.max(0, count - 1))];
    const basePos = member ? member.position : _focus.set(0, 0.38, -17.3);
    const sc = member ? member.scale : 2.05;

    // Key anatomical heights in world space (character grounded at basePos.y)
    const chestY = basePos.y + 1.32 * sc;
    const headY = basePos.y + 1.66 * sc;
    const guitarY = basePos.y + 1.24 * sc;

    // Normalized shot progress (0..1+) for smooth dolly/crane motion inside each TV cut
    const p = this.shotElapsedSec / Math.max(1.5, this.shotDurationSec);
    const t = ctx.timeSec;

    // Subtle organic handheld concert operator sway
    const swayX = Math.sin(t * 0.9) * 0.08;
    const swayY = Math.cos(t * 0.72) * 0.05;

    let targetFov = 48;

    switch (this.currentShot) {
      case 'wide_crane': {
        const span = count > 1 ? 1.8 : 1.0;
        const arc = (p - 0.5) * 2.2 * span;
        _desiredPos.set(arc * 3.8, basePos.y + 3.8 * sc - p * 0.9, basePos.z + 7.2 * span - p * 0.8);
        // Frame musicians slightly higher in view so the foreground highway never hides them
        _desiredLook.set(0, basePos.y + 1.05 * sc, basePos.z);
        targetFov = count > 2 ? 52 : 46;
        break;
      }

      case 'hero_low': {
        const dir = this.sideSign;
        _desiredPos.set(
          basePos.x + dir * (1.7 - p * 0.5) * sc,
          basePos.y + 0.72 * sc + swayY,
          basePos.z + (3.2 - p * 0.45) * sc,
        );
        _desiredLook.set(basePos.x, basePos.y + 1.28 * sc, basePos.z);
        targetFov = 44;
        break;
      }

      case 'fretboard_close': {
        // Track right onto the left/fretting hand side (+X local) sliding up & down guitar neck!
        _desiredPos.set(
          basePos.x + (1.35 + p * 0.25) * sc,
          guitarY + 0.16 * sc + swayY,
          basePos.z + (1.65 - p * 0.2) * sc,
        );
        _desiredLook.set(basePos.x + 0.45 * sc, guitarY + 0.18 * sc, basePos.z + 0.16 * sc);
        targetFov = 36;
        break;
      }

      case 'strum_close': {
        // Sharp close angle over humbuckers, chrome bridge & right strumming hand (-X side)
        _desiredPos.set(
          basePos.x - (1.2 + p * 0.2) * sc,
          guitarY - 0.08 * sc + swayY,
          basePos.z + (1.7 - p * 0.15) * sc,
        );
        _desiredLook.set(basePos.x - 0.08 * sc, guitarY - 0.02 * sc, basePos.z + 0.18 * sc);
        targetFov = 36;
        break;
      }

      case 'side_profile': {
        const dir = this.sideSign;
        const drift = (p - 0.5) * 2.2 * sc;
        _desiredPos.set(basePos.x + dir * 3.1 * sc, chestY + 0.12 * sc, basePos.z + 1.15 * sc + drift * 0.55);
        _desiredLook.set(basePos.x, chestY - 0.05 * sc, basePos.z);
        targetFov = 40;
        break;
      }

      case 'backstage_crowd': {
        // Over-the-shoulder look past guitarist's patch toward the lit crowd & spotlights!
        const dir = this.sideSign;
        _desiredPos.set(
          basePos.x + dir * (1.25 - p * 0.2) * sc,
          chestY + 0.35 * sc,
          basePos.z - (2.35 - p * 0.3) * sc,
        );
        _desiredLook.set(basePos.x * 0.4, chestY - 0.15 * sc, basePos.z + 6.5);
        targetFov = 54;
        break;
      }

      case 'portrait_attitude': {
        // Dynamic medium close-up capturing face expression, sculpted nose/brows & flowing hair
        const dir = this.sideSign;
        _desiredPos.set(
          basePos.x + dir * (0.72 + p * 0.35) * sc + swayX,
          headY - 0.04 * sc + swayY,
          basePos.z + (1.85 - p * 0.28) * sc,
        );
        _desiredLook.set(basePos.x, headY - 0.1 * sc, basePos.z);
        targetFov = 35;
        break;
      }

      case 'starpower_orbit': {
        const angle = (ctx.timeSec - this.shotStartSec) * 0.95 * this.sideSign + 0.4;
        const rad = (count > 1 ? 4.4 : 3.2) * sc;
        _desiredPos.set(
          basePos.x + Math.sin(angle) * rad,
          basePos.y + (0.9 + Math.min(1, p) * 1.45) * sc,
          basePos.z + Math.cos(angle) * rad,
        );
        _desiredLook.set(count > 1 ? 0 : basePos.x, basePos.y + 1.25 * sc, basePos.z);
        targetFov = 50;
        break;
      }
    }

    // Hard TV cut directly to target pose (no motion-sickness swooping through amp stacks)
    camera.position.copy(_desiredPos);
    camera.lookAt(_desiredLook);
    if (Math.abs(camera.fov - targetFov) > 0.2) {
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    }
  }
}
