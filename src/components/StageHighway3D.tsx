import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type {
  CharacterAppearance,
  LiveHudSnapshot,
  MocapPoseId,
  NoteEvent,
  SectionMarker,
} from '../types/game';
import { FRET_CONFIG, STAGE_BACKDROP_URL } from '../types/game';
import { sharedAudioEngine } from '../lib/audioEngine';
import { MocapPoseController } from '../lib/mocapAnimations';
import { ConcertCameraDirector, type BandTargetInfo } from '../lib/concertCameraDirector';
import { STARTER_ARCHETYPES, extractAppearance } from '../lib/characterStore';
import { buildRockstarModel, type BuiltRockstar } from '../lib/rockstarBuilder';
import {
  DEFAULT_SETTINGS,
  type ControlSettings,
  type VideoSettings,
} from '../lib/gameSettings';
import {
  applyHorizonFadeToMaterial,
  createColorGradingShader,
  createFretFlameMaterial,
  createGemBaseGeometry,
  createGemDomeGeometry,
  createHighwayShaderMaterial,
  createSssGemMaterial,
  createStageHazeMaterial,
  createVolumetricBeamMaterial,
  updateLightningLine,
} from '../lib/stageShaders';
import {
  createAmpGrillePbrTextures,
  createContactShadowTexture,
  createFretboardPbrTextures,
  createRockStageEnvironmentMap,
  createStageFloorPbrTextures,
  createTolexPbrTextures,
} from '../lib/stageTextures';

export interface StagePartyMember {
  clientId: string;
  appearance: CharacterAppearance;
  combo: number;
  starPowerActive: boolean;
  finished: boolean;
}

interface StageHighway3DProps {
  notes: NoteEvent[];
  sections: SectionMarker[];
  bpm: number;
  durationSec: number;
  audioOffsetMs: number;
  noteSpeed: number;
  strumMode: boolean;
  isPlaying: boolean;
  isPaused: boolean;
  resetSignal: number;
  onHudUpdate: (snapshot: LiveHudSnapshot) => void;
  onFinish: (snapshot: LiveHudSnapshot) => void;
  externalLaneRef?: React.MutableRefObject<((lane: number, down: boolean) => void) | null>;
  externalStarPowerRef?: React.MutableRefObject<(() => void) | null>;
  externalTimeMsRef?: React.MutableRefObject<number | null>;
  controls?: ControlSettings;
  videoSettings?: VideoSettings;
  onFpsUpdate?: (fps: number) => void;
  playerCharacter?: CharacterAppearance;
  partyCharacters?: StagePartyMember[];
}

// Exact Clone Hero default highway geometry & perspective framing
const LANE_SPACING = 1.28;
const HIGHWAY_WIDTH = LANE_SPACING * 5 + 0.6;
const HIGHWAY_LENGTH = 44;
const HIT_Z = 4.2;
const VISIBLE_LEAD_MS_BASE = 2100;

const CAM_BASE_POS = { x: 0, y: 4.15, z: 12.0 };
const CAM_LOOK_AT = { x: 0, y: 0.05, z: -9.5 };
const CAM_BASE_FOV = 48;

const PERFECT_MS = 60;
const GREAT_MS = 115;
const GOOD_MS = 165;

const _dummy = new THREE.Object3D();
const _boltStart = new THREE.Vector3();
const _boltEnd = new THREE.Vector3();

function createKeyBadgeTexture(keyLabel: string, colorHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);
  const grad = ctx.createRadialGradient(128, 108, 12, 128, 128, 104);
  grad.addColorStop(0, '#2a2d36');
  grad.addColorStop(1, '#090a0d');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(128, 128, 100, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = colorHex;
  ctx.lineWidth = 14;
  ctx.stroke();
  ctx.fillStyle = '#fefce8';
  ctx.font = 'bold 108px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(keyLabel, 128, 136);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface ActiveNoteRuntime {
  note: NoteEvent;
  hit: boolean;
  missed: boolean;
  holding: boolean;
  holdCompleted: boolean;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
}

export const StageHighway3D: React.FC<StageHighway3DProps> = ({
  notes,
  sections,
  bpm,
  durationSec,
  audioOffsetMs,
  noteSpeed,
  strumMode,
  isPlaying,
  isPaused,
  resetSignal,
  onHudUpdate,
  onFinish,
  externalLaneRef,
  externalStarPowerRef,
  externalTimeMsRef,
  controls,
  videoSettings,
  onFpsUpdate,
  playerCharacter,
  partyCharacters,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  const propsRef = useRef({
    notes,
    sections,
    bpm,
    durationSec,
    audioOffsetMs,
    noteSpeed,
    strumMode,
    isPlaying,
    isPaused,
    resetSignal,
    onHudUpdate,
    onFinish,
    externalTimeMsRef,
    controls,
    videoSettings,
    onFpsUpdate,
    playerCharacter,
    partyCharacters,
  });
  propsRef.current = {
    notes,
    sections,
    bpm,
    durationSec,
    audioOffsetMs,
    noteSpeed,
    strumMode,
    isPlaying,
    isPaused,
    resetSignal,
    onHudUpdate,
    onFinish,
    externalTimeMsRef,
    controls,
    videoSettings,
    onFpsUpdate,
    playerCharacter,
    partyCharacters,
  };

  const gameStateRef = useRef({
    runtimeNotes: [] as ActiveNoteRuntime[],
    pressedLanes: [false, false, false, false, false],
    score: 0,
    combo: 0,
    maxCombo: 0,
    rockMeter: 55,
    starPower: 35,
    starPowerActive: false,
    perfect: 0,
    great: 0,
    good: 0,
    miss: 0,
    judgementSeq: 0,
    lastJudgement: null as LiveHudSnapshot['lastJudgement'],
    finished: false,
    failed: false,
    cameraShake: 0,
    lastHudEmit: 0,
    lastFinishEmit: false,
    lastSectionName: '',
    lastPyroCombo: 0,
    pyroTrigger: 0,
  });

  const laneFlameRef = useRef<number[]>([0, 0, 0, 0, 0]);
  const laneShockRef = useRef<number[]>([0, 0, 0, 0, 0]);
  const hitBurstQueueRef = useRef<{ lane: number; color: number; heavy: boolean }[]>([]);

  useEffect(() => {
    const st = gameStateRef.current;
    st.runtimeNotes = notes.map((n) => ({
      note: n,
      hit: false,
      missed: false,
      holding: false,
      holdCompleted: false,
    }));
    st.score = 0;
    st.combo = 0;
    st.maxCombo = 0;
    st.rockMeter = 58;
    st.starPower = 35;
    st.starPowerActive = false;
    st.perfect = 0;
    st.great = 0;
    st.good = 0;
    st.miss = 0;
    st.judgementSeq = 0;
    st.lastJudgement = null;
    st.finished = false;
    st.failed = false;
    st.cameraShake = 0;
    st.lastFinishEmit = false;
    st.lastSectionName = '';
    st.lastPyroCombo = 0;
    st.pyroTrigger = 0;
  }, [notes, resetSignal]);

  // Input & scoring handler
  useEffect(() => {
    const getMultiplier = (combo: number, starActive: boolean) => {
      const base = combo >= 30 ? 4 : combo >= 20 ? 3 : combo >= 10 ? 2 : 1;
      return starActive ? base * 2 : base;
    };

    const registerJudgement = (label: 'PERFEITO' | 'BOM' | 'OK' | 'ERRO') => {
      const st = gameStateRef.current;
      st.judgementSeq += 1;
      st.lastJudgement = { label, seq: st.judgementSeq };
    };

    const activateStarPower = () => {
      const st = gameStateRef.current;
      if (!st.starPowerActive && st.starPower >= 50 && propsRef.current.isPlaying && !propsRef.current.isPaused) {
        st.starPowerActive = true;
        st.cameraShake = 0.26;
        st.pyroTrigger = 1.0;
        sharedAudioEngine.playStarPowerSound();
      }
    };

    const triggerLaneHit = (lane: number, isStrum: boolean) => {
      const { audioOffsetMs: offsetMs, isPlaying: playing, isPaused: paused, strumMode: requireStrum } = propsRef.current;
      if (!playing || paused) return;
      const st = gameStateRef.current;
      if (st.finished) return;

      const extMs = propsRef.current.externalTimeMsRef?.current;
      const clockMs = typeof extMs === 'number' && Number.isFinite(extMs) ? extMs : sharedAudioEngine.getCurrentTimeMs();
      const songTimeMs = clockMs - offsetMs;
      let bestIdx = -1;
      let bestAbs = Infinity;
      for (let i = 0; i < st.runtimeNotes.length; i += 1) {
        const rn = st.runtimeNotes[i];
        if (rn.hit || rn.missed || rn.note.lane !== lane) continue;
        const diff = rn.note.timeMs - songTimeMs;
        if (diff > GOOD_MS + 40) break;
        const absDiff = Math.abs(diff);
        if (absDiff <= GOOD_MS && absDiff < bestAbs) {
          if (requireStrum && !isStrum && !(rn.note.isHopo && st.combo > 0)) continue;
          bestAbs = absDiff;
          bestIdx = i;
        }
      }

      if (bestIdx >= 0) {
        const target = st.runtimeNotes[bestIdx];
        target.hit = true;
        target.holding = target.note.durationMs >= 160;
        st.combo += 1;
        if (st.combo > st.maxCombo) st.maxCombo = st.combo;

        if (st.combo >= 25 && st.combo % 25 === 0 && st.combo !== st.lastPyroCombo) {
          st.lastPyroCombo = st.combo;
          st.pyroTrigger = 1.0;
        }

        const mult = getMultiplier(st.combo, st.starPowerActive);
        let heavyBurst = false;
        if (bestAbs <= PERFECT_MS) {
          st.perfect += 1;
          st.score += 100 * mult;
          st.rockMeter = Math.min(100, st.rockMeter + 3.4);
          laneFlameRef.current[lane] = 1.35;
          heavyBurst = true;
          registerJudgement('PERFEITO');
        } else if (bestAbs <= GREAT_MS) {
          st.great += 1;
          st.score += 75 * mult;
          st.rockMeter = Math.min(100, st.rockMeter + 2.1);
          laneFlameRef.current[lane] = 1.0;
          registerJudgement('BOM');
        } else {
          st.good += 1;
          st.score += 45 * mult;
          st.rockMeter = Math.min(100, st.rockMeter + 1.0);
          laneFlameRef.current[lane] = 0.72;
          registerJudgement('OK');
        }

        laneShockRef.current[lane] = 1.0;
        st.starPower = Math.min(100, st.starPower + (target.note.isStarPower ? 8.5 : 1.2));

        hitBurstQueueRef.current.push({
          lane,
          color: st.starPowerActive ? 0x7dd3fc : FRET_CONFIG[lane].threeHex,
          heavy: heavyBurst,
        });
        // Micro-shake ONLY during Star Power (keeps Clone Hero camera rock-solid on normal hits)
        if (st.starPowerActive) {
          st.cameraShake = Math.min(0.14, st.cameraShake + 0.045);
        }
        sharedAudioEngine.playLaneFeedback(lane);
      } else if (isStrum || !requireStrum) {
        st.combo = 0;
        st.miss += 1;
        st.rockMeter = Math.max(0, st.rockMeter - 3.5);
        st.cameraShake = Math.min(0.18, st.cameraShake + 0.14);
        registerJudgement('ERRO');
        sharedAudioEngine.playMissSound();
      }
    };

    const handleLaneInput = (lane: number, down: boolean) => {
      const st = gameStateRef.current;
      if (down && !st.pressedLanes[lane]) {
        st.pressedLanes[lane] = true;
        triggerLaneHit(lane, false);
      } else if (!down) {
        st.pressedLanes[lane] = false;
        for (const rn of st.runtimeNotes) {
          if (rn.note.lane === lane && rn.holding) rn.holding = false;
        }
      }
    };

    if (externalLaneRef) externalLaneRef.current = handleLaneInput;
    if (externalStarPowerRef) externalStarPowerRef.current = activateStarPower;

    const resolveKeyToLane = (code: string): number | undefined => {
      const cfg = propsRef.current.controls || DEFAULT_SETTINGS.controls;
      const fretIdx = cfg.frets.indexOf(code);
      if (fretIdx >= 0) return fretIdx;
      // Preserve secondary Digit1..Digit5 convenience keys if not rebound to another action
      if (code === cfg.strumPrimary || code === cfg.strumAlt || code === cfg.starPower) return undefined;
      const secondary: Record<string, number> = {
        Digit1: 0,
        Digit2: 1,
        Digit3: 2,
        Digit4: 3,
        Digit5: 4,
      };
      return secondary[code];
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      const cfg = propsRef.current.controls || DEFAULT_SETTINGS.controls;
      const lane = resolveKeyToLane(e.code);
      if (lane !== undefined) {
        e.preventDefault();
        handleLaneInput(lane, true);
        return;
      }
      if (e.code === cfg.starPower) {
        e.preventDefault();
        activateStarPower();
        return;
      }
      if (
        (e.code === cfg.strumPrimary || e.code === cfg.strumAlt || e.code === 'ArrowDown') &&
        propsRef.current.strumMode
      ) {
        if (propsRef.current.isPlaying && !propsRef.current.isPaused) {
          e.preventDefault();
          const st = gameStateRef.current;
          for (let l = 0; l < 5; l += 1) {
            if (st.pressedLanes[l]) triggerLaneHit(l, true);
          }
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const lane = resolveKeyToLane(e.code);
      if (lane !== undefined) handleLaneInput(lane, false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [externalLaneRef, externalStarPowerRef]);

  // Turbinated Three.js WebGL Arena Scene
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const initialVideo = propsRef.current.videoSettings || DEFAULT_SETTINGS.video;
    const enableComposer = !isSoftwareGl && initialVideo.quality !== 'low';
    const enableShadows = !isSoftwareGl && initialVideo.quality === 'high';
    const targetPixelRatio = isSoftwareGl
      ? 1
      : initialVideo.resolutionScale === '0.75'
        ? 0.75
        : initialVideo.resolutionScale === '1.0'
          ? 1
          : Math.min(window.devicePixelRatio, 2);

    const width = container.clientWidth || 1280;
    const height = container.clientHeight || 720;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.setPixelRatio(targetPixelRatio);
    renderer.shadowMap.enabled = enableShadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.autoClear = false;
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglFailed(true);
    };
    const onContextRestored = () => setWebglFailed(false);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    // Pass 1: Live Multi-Camera Concert Stage Venue
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090b10);
    scene.fog = new THREE.FogExp2(0x090b10, 0.0145);

    // Pass 2: Locked Straight-On Foreground Highway Overlay
    const highwayScene = new THREE.Scene();

    // Stage-accurate PMREM Global Illumination & Realistic Reflections map
    const envMap = createRockStageEnvironmentMap(renderer);
    scene.environment = envMap;
    highwayScene.environment = envMap;

    // Exact Clone Hero default camera framing for locked highway (wide, low, straight-on trapezoid)
    const camera = new THREE.PerspectiveCamera(CAM_BASE_FOV, width / height, 0.1, 160);
    camera.position.set(CAM_BASE_POS.x, CAM_BASE_POS.y, CAM_BASE_POS.z);
    camera.lookAt(CAM_LOOK_AT.x, CAM_LOOK_AT.y, CAM_LOOK_AT.z);

    // Dynamic GH3 multi-camera director for the live band behind the highway
    const stageCamera = new THREE.PerspectiveCamera(48, width / height, 0.1, 180);
    const cameraDirector = new ConcertCameraDirector();
    const defaultBandAppearance = extractAppearance(STARTER_ARCHETYPES[0]);

    // Dedicated crisp lighting for the locked foreground highway so chrome & gems always shine
    const hwHemi = new THREE.HemisphereLight(0xa4c0e2, 0x2a1b0e, 0.95);
    highwayScene.add(hwHemi);
    const hwKey = new THREE.DirectionalLight(0xffdfb0, 2.55);
    hwKey.position.set(4, 14, 12);
    highwayScene.add(hwKey);
    const hwFill = new THREE.DirectionalLight(0x7aa4d6, 0.85);
    hwFill.position.set(-8, 6, 8);
    highwayScene.add(hwFill);
    const hwStarLight = new THREE.PointLight(0x38bdf8, 0, 42, 1.4);
    hwStarLight.position.set(0, 6.2, 0.5);
    highwayScene.add(hwStarLight);

    // High-FPS Balanced Two-Pass Post-Processing Pipeline:
    // Stage RenderPass -> Highway Overlay RenderPass (clearDepth) -> Bloom -> Grading -> SMAA -> Output
    let composer: EffectComposer | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    let gradingPass: ShaderPass | null = null;
    let composerRT: THREE.WebGLRenderTarget | null = null;
    if (enableComposer) {
      composerRT = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.HalfFloatType,
        samples: renderer.capabilities.isWebGL2 && initialVideo.quality === 'high' ? 4 : 0,
      });
      composer = new EffectComposer(renderer, composerRT);
      composer.addPass(new RenderPass(scene, stageCamera));
      const hwPass = new RenderPass(highwayScene, camera);
      hwPass.clear = false;
      hwPass.clearDepth = true;
      composer.addPass(hwPass);
      // Restrained bloom: high threshold so notes stay crisp, flames/sparks glow cleanly
      bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.22, 0.32, 0.92);
      composer.addPass(bloomPass);
      gradingPass = new ShaderPass(createColorGradingShader());
      composer.addPass(gradingPass);
      composer.addPass(new SMAAPass());
      composer.addPass(new OutputPass());
    }

    // Balanced Global Illumination & 3-Point Rock Stage Lighting Rig
    const hemi = new THREE.HemisphereLight(0x98b4d8, 0x2a1b0e, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffd79e, 2.35);
    keyLight.position.set(5, 16, 12);
    if (enableShadows) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -14;
      keyLight.shadow.camera.right = 14;
      keyLight.shadow.camera.top = 18;
      keyLight.shadow.camera.bottom = -26;
      keyLight.shadow.bias = -0.0004;
      keyLight.shadow.normalBias = 0.025;
      keyLight.shadow.radius = 2.5;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x7098cc, 0.65);
    fillLight.position.set(-10, 7, 8);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xd97706, 1.45);
    rimLight.position.set(-6, 12, -28);
    scene.add(rimLight);

    const bounceLight = new THREE.PointLight(0xd9822b, 2.2, 28, 1.8);
    bounceLight.position.set(0, 1.6, -4.0);
    scene.add(bounceLight);

    const starLight = new THREE.PointLight(0x38bdf8, 0, 42, 1.4);
    starLight.position.set(0, 6.2, 0.5);
    scene.add(starLight);

    const pyroLightLeft = new THREE.PointLight(0xff9b28, 0, 28, 1.6);
    pyroLightLeft.position.set(-6.0, 4.2, -9.5);
    scene.add(pyroLightLeft);

    const pyroLightRight = new THREE.PointLight(0xff9b28, 0, 28, 1.6);
    pyroLightRight.position.set(6.0, 4.2, -9.5);
    scene.add(pyroLightRight);

    // High-Resolution PBR Texture Sets (with normal, roughness & AO maps)
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const fretboardSet = createFretboardPbrTextures(maxAniso);
    const tolexSet = createTolexPbrTextures(maxAniso);
    const grilleSet = createAmpGrillePbrTextures(maxAniso);
    const floorSet = createStageFloorPbrTextures(maxAniso);
    const contactShadowTex = createContactShadowTexture();
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });

    // GLSL PBR/Specular/AO Highway Deck with smooth transparency fade over the final third
    const deckZCenter = HIT_Z - HIGHWAY_LENGTH / 2 + 1.8;
    const hwFadeStartZ = HIT_Z - HIGHWAY_LENGTH * 0.62;
    const hwFadeEndZ = deckZCenter - HIGHWAY_LENGTH / 2 + 1.2;
    const highwayMat = createHighwayShaderMaterial(
      fretboardSet.map,
      fretboardSet.aoMap,
      fretboardSet.roughnessMap,
      hwFadeStartZ,
      hwFadeEndZ,
    );
    const deckMesh = new THREE.Mesh(new THREE.PlaneGeometry(HIGHWAY_WIDTH, HIGHWAY_LENGTH), highwayMat);
    deckMesh.rotation.x = -Math.PI / 2;
    deckMesh.position.set(0, 0, deckZCenter);
    deckMesh.receiveShadow = true;
    deckMesh.renderOrder = 0;
    highwayScene.add(deckMesh);

    // Chrome Side Rails with Brass Trim & Instanced Rivets (sharing the exact horizon fade curve)
    const railMat = applyHorizonFadeToMaterial(
      new THREE.MeshPhysicalMaterial({
        color: 0x5c6674,
        metalness: 0.96,
        roughness: 0.16,
        clearcoat: 0.85,
        clearcoatRoughness: 0.1,
        envMapIntensity: 1.45,
      }),
      hwFadeStartZ,
      hwFadeEndZ,
      'rail',
    );
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xf5b133,
      emissive: 0xd97706,
      emissiveIntensity: 0.28,
      metalness: 0.88,
      roughness: 0.22,
      envMapIntensity: 1.35,
    });
    const hwTrimMat = applyHorizonFadeToMaterial(trimMat.clone(), hwFadeStartZ, hwFadeEndZ, 'trim');
    const railGeo = new THREE.BoxGeometry(0.32, 0.36, HIGHWAY_LENGTH + 0.8);
    const trimGeo = new THREE.BoxGeometry(0.08, 0.08, HIGHWAY_LENGTH + 0.8);
    const rivetGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.06, 10);
    const rivetMat = applyHorizonFadeToMaterial(
      new THREE.MeshStandardMaterial({ color: 0xe8c77a, metalness: 0.94, roughness: 0.2 }),
      hwFadeStartZ,
      hwFadeEndZ,
      'rivet',
    );
    const rivets = new THREE.InstancedMesh(rivetGeo, rivetMat, 44);
    rivets.renderOrder = 2;

    let rIdx = 0;
    for (const side of [-1, 1]) {
      const rx = side * (HIGHWAY_WIDTH / 2 + 0.16);
      const rail = new THREE.Mesh(railGeo, railMat);
      rail.position.set(rx, 0.14, deckZCenter);
      rail.receiveShadow = true;
      rail.renderOrder = 1;
      highwayScene.add(rail);
      const trim = new THREE.Mesh(trimGeo, hwTrimMat);
      trim.position.set(side * (HIGHWAY_WIDTH / 2 + 0.02), 0.33, deckZCenter);
      trim.renderOrder = 1;
      highwayScene.add(trim);

      for (let i = 0; i < 22; i += 1) {
        _dummy.position.set(rx, 0.34, HIT_Z - i * 1.9);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        rivets.setMatrixAt(rIdx++, _dummy.matrix);
      }
    }
    rivets.instanceMatrix.needsUpdate = true;
    highwayScene.add(rivets);

    // High-res PBR Reflective Stage Floor with AO plate seams
    const floorGeo = new THREE.PlaneGeometry(120, 120);
    floorGeo.setAttribute('uv2', floorGeo.attributes.uv);
    const stageFloor = new THREE.Mesh(
      floorGeo,
      new THREE.MeshStandardMaterial({
        map: floorSet.map,
        normalMap: floorSet.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: floorSet.roughnessMap,
        roughness: 0.72,
        metalness: 0.58,
        aoMap: floorSet.aoMap,
        aoMapIntensity: 0.9,
        envMapIntensity: 1.25,
      }),
    );
    stageFloor.rotation.x = -Math.PI / 2;
    stageFloor.position.set(0, -0.35, -20);
    stageFloor.receiveShadow = true;
    scene.add(stageFloor);

    const hazeMat = createStageHazeMaterial();
    const hazePlane = new THREE.Mesh(new THREE.PlaneGeometry(52, 20), hazeMat);
    hazePlane.position.set(0, 7.6, -26);
    scene.add(hazePlane);

    // Classic Tube Amp Stacks with high-res PBR Tolex, woven diamond grille, AO & contact shadows
    const ampBodyMat = new THREE.MeshStandardMaterial({
      map: tolexSet.map,
      normalMap: tolexSet.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: tolexSet.roughnessMap,
      roughness: 0.88,
      metalness: 0.1,
      aoMap: tolexSet.aoMap,
      aoMapIntensity: 0.85,
    });
    const ampGrilleMat = new THREE.MeshStandardMaterial({
      map: grilleSet.map,
      normalMap: grilleSet.normalMap,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughnessMap: grilleSet.roughnessMap,
      roughness: 0.78,
      metalness: 0.35,
      aoMap: grilleSet.aoMap,
      aoMapIntensity: 1.0,
    });
    const brassPlateMat = new THREE.MeshStandardMaterial({
      color: 0xd9b05a,
      metalness: 0.92,
      roughness: 0.24,
      emissive: 0x78350f,
      emissiveIntensity: 0.15,
      envMapIntensity: 1.35,
    });
    const ampGlowMats: THREE.MeshStandardMaterial[] = [];

    const createAmpStack = (x: number, z: number, rotY: number) => {
      const g = new THREE.Group();
      const cabShadow = new THREE.Mesh(new THREE.PlaneGeometry(5.8, 3.6), contactShadowMat);
      cabShadow.rotation.x = -Math.PI / 2;
      cabShadow.position.y = 0.015;
      g.add(cabShadow);

      const bottomGeo = new THREE.BoxGeometry(3.8, 3.0, 1.9);
      bottomGeo.setAttribute('uv2', bottomGeo.attributes.uv);
      const bottomCab = new THREE.Mesh(bottomGeo, ampBodyMat);
      bottomCab.position.y = 1.5;
      bottomCab.castShadow = !isSoftwareGl;
      bottomCab.receiveShadow = true;
      g.add(bottomCab);

      const g1Geo = new THREE.PlaneGeometry(3.25, 2.35);
      g1Geo.setAttribute('uv2', g1Geo.attributes.uv);
      const grille1 = new THREE.Mesh(g1Geo, ampGrilleMat);
      grille1.position.set(0, 1.5, 0.96);
      g.add(grille1);

      const topGeo = new THREE.BoxGeometry(3.8, 2.5, 1.7);
      topGeo.setAttribute('uv2', topGeo.attributes.uv);
      const topCab = new THREE.Mesh(topGeo, ampBodyMat);
      topCab.position.y = 4.3;
      topCab.castShadow = !isSoftwareGl;
      topCab.receiveShadow = true;
      g.add(topCab);

      const g2Geo = new THREE.PlaneGeometry(3.25, 1.95);
      g2Geo.setAttribute('uv2', g2Geo.attributes.uv);
      const grille2 = new THREE.Mesh(g2Geo, ampGrilleMat);
      grille2.position.set(0, 4.3, 0.86);
      g.add(grille2);

      const headGeo = new THREE.BoxGeometry(3.4, 1.1, 1.4);
      headGeo.setAttribute('uv2', headGeo.attributes.uv);
      const head = new THREE.Mesh(headGeo, ampBodyMat);
      head.position.y = 6.15;
      head.castShadow = !isSoftwareGl;
      g.add(head);

      const facePlate = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 0.42), brassPlateMat);
      facePlate.position.set(0, 6.15, 0.71);
      g.add(facePlate);

      const jewelMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xf59e0b,
        emissiveIntensity: 2.2,
      });
      ampGlowMats.push(jewelMat);
      const jewel = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 10), jewelMat);
      jewel.position.set(-1.18, 6.15, 0.72);
      g.add(jewel);

      g.position.set(x, -0.35, z);
      g.rotation.y = rotY;
      scene.add(g);
    };

    createAmpStack(-8.8, -14.2, 0.36);
    createAmpStack(8.8, -14.2, -0.36);
    createAmpStack(-12.6, -20.5, 0.48);
    createAmpStack(12.6, -20.5, -0.48);

    // Elevated Stage Riser behind the highway horizon for 3D rockstar bandmates
    const riserGroup = new THREE.Group();
    const riserMat = new THREE.MeshStandardMaterial({
      color: 0x181a21,
      metalness: 0.72,
      roughness: 0.34,
      envMapIntensity: 1.2,
    });
    const riserDeck = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.72, 4.8), riserMat);
    riserDeck.position.set(0, 0.02, -17.4);
    riserDeck.receiveShadow = true;
    riserGroup.add(riserDeck);
    const riserFrontTrim = new THREE.Mesh(
      new THREE.BoxGeometry(15.32, 0.1, 0.12),
      trimMat,
    );
    riserFrontTrim.position.set(0, 0.36, -14.96);
    riserGroup.add(riserFrontTrim);
    const riserTopShadow = new THREE.Mesh(new THREE.PlaneGeometry(14.8, 4.4), contactShadowMat);
    riserTopShadow.rotation.x = -Math.PI / 2;
    riserTopShadow.position.set(0, 0.39, -17.4);
    riserGroup.add(riserTopShadow);
    scene.add(riserGroup);

    const bandKeyLight = new THREE.SpotLight(0xffe0aa, 30, 36, 0.78, 0.5, 1.25);
    bandKeyLight.position.set(0, 10.6, -10.2);
    bandKeyLight.target.position.set(0, 2.3, -17.3);
    scene.add(bandKeyLight, bandKeyLight.target);

    const bandRimAmber = new THREE.SpotLight(0xf59e0b, 38, 28, 0.85, 0.55, 1.15);
    bandRimAmber.position.set(-8.5, 7.2, -23.0);
    bandRimAmber.target.position.set(-1.5, 2.3, -17.3);
    scene.add(bandRimAmber, bandRimAmber.target);

    const bandRimCyan = new THREE.SpotLight(0x38bdf8, 32, 28, 0.85, 0.55, 1.15);
    bandRimCyan.position.set(8.5, 7.2, -23.0);
    bandRimCyan.target.position.set(1.5, 2.3, -17.3);
    scene.add(bandRimCyan, bandRimCyan.target);

    interface BandmateSlot {
      id: string;
      sig: string;
      built: BuiltRockstar;
      controller: MocapPoseController;
      phaseOffset: number;
    }
    const bandGroup = new THREE.Group();
    scene.add(bandGroup);
    const bandSlots = new Map<string, BandmateSlot>();
    let bandVisible = false;

    const getBandLayout = (count: number, idx: number): { x: number; z: number; scale: number; rotY: number } => {
      if (count <= 1) return { x: 0, z: -17.3, scale: 2.05, rotY: 0 };
      if (count === 2) return { x: idx === 0 ? -2.6 : 2.6, z: -17.3, scale: 1.92, rotY: idx === 0 ? 0.14 : -0.14 };
      if (count === 3) {
        const xs = [-4.2, 0, 4.2];
        const rots = [0.2, 0, -0.2];
        return { x: xs[idx] || 0, z: idx === 1 ? -17.6 : -17.1, scale: 1.82, rotY: rots[idx] || 0 };
      }
      const xs = [-5.4, -1.85, 1.85, 5.4];
      const rots = [0.24, 0.08, -0.08, -0.24];
      return { x: xs[idx] || 0, z: idx === 1 || idx === 2 ? -17.55 : -17.0, scale: 1.72, rotY: rots[idx] || 0 };
    };

    const syncBandmates = (
      members: {
        id: string;
        appearance: CharacterAppearance;
        combo: number;
        starPowerActive: boolean;
        finished: boolean;
      }[],
    ) => {
      const hasAny = members.length > 0;
      if (bandVisible !== hasAny) {
        bandVisible = hasAny;
        riserGroup.visible = hasAny;
        bandKeyLight.visible = hasAny;
        bandRimAmber.visible = hasAny;
        bandRimCyan.visible = hasAny;
      }
      const activeIds = new Set(members.map((m) => m.id));
      for (const [id, slot] of bandSlots.entries()) {
        if (!activeIds.has(id)) {
          bandGroup.remove(slot.built.bones.root);
          slot.built.dispose();
          bandSlots.delete(id);
        }
      }
      members.forEach((member, idx) => {
        const sig = JSON.stringify(member.appearance);
        let slot = bandSlots.get(member.id);
        if (!slot || slot.sig !== sig) {
          if (slot) {
            bandGroup.remove(slot.built.bones.root);
            slot.built.dispose();
          }
          const built = buildRockstarModel(member.appearance);
          if (!isSoftwareGl) {
            built.bones.root.traverse((obj) => {
              if (obj instanceof THREE.Mesh) {
                obj.castShadow = enableShadows;
                obj.receiveShadow = true;
              }
            });
          }
          bandGroup.add(built.bones.root);
          slot = {
            id: member.id,
            sig,
            built,
            controller: new MocapPoseController(),
            phaseOffset: idx * 0.42,
          };
          bandSlots.set(member.id, slot);
        }
        const lay = getBandLayout(members.length, idx);
        slot.built.bones.root.position.set(lay.x, 0.38, lay.z);
        slot.built.bones.root.scale.setScalar(lay.scale);
        slot.built.bones.root.rotation.y = lay.rotY;
      });
    };
    riserGroup.visible = false;
    bandKeyLight.visible = false;
    bandRimAmber.visible = false;
    bandRimCyan.visible = false;

    // Overhead Steel Truss Rigging & GLSL Volumetric Spotlight Beams
    const trussMat = new THREE.MeshStandardMaterial({ color: 0x353b46, metalness: 0.92, roughness: 0.24 });
    const trussBar = new THREE.Mesh(new THREE.BoxGeometry(34, 0.68, 0.68), trussMat);
    trussBar.position.set(0, 11.8, -22);
    scene.add(trussBar);
    for (const sx of [-16, 16]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.74, 12.6, 0.74), trussMat);
      pillar.position.set(sx, 5.7, -22);
      scene.add(pillar);
    }

    const beamGeo = new THREE.ConeGeometry(4.4, 24, 24, 1, true);
    beamGeo.translate(0, -12, 0);
    const beamMeshes: THREE.Mesh[] = [];
    const beamMats: THREE.ShaderMaterial[] = [];
    for (let i = 0; i < 6; i += 1) {
      const bMat = createVolumetricBeamMaterial(i % 2 === 0 ? 0xf59e0b : 0x93c5fd);
      beamMats.push(bMat);
      const beam = new THREE.Mesh(beamGeo, bMat);
      beam.position.set(-12.5 + i * 5, 11.6, -22);
      scene.add(beam);
      beamMeshes.push(beam);
    }

    // Instanced Silhouette Crowd Jumping to the Beat
    const CROWD_COUNT = 160;
    const crowdGeo = new THREE.BoxGeometry(0.58, 1.5, 0.32);
    const crowdHeadGeo = new THREE.SphereGeometry(0.24, 8, 8);
    const crowdArmGeo = new THREE.BoxGeometry(0.16, 0.9, 0.16);
    const crowdMat = new THREE.MeshStandardMaterial({
      color: 0x0d0e12,
      roughness: 0.95,
      metalness: 0.05,
    });
    const crowdBodies = new THREE.InstancedMesh(crowdGeo, crowdMat, CROWD_COUNT);
    const crowdHeads = new THREE.InstancedMesh(crowdHeadGeo, crowdMat, CROWD_COUNT);
    const crowdArms = new THREE.InstancedMesh(crowdArmGeo, crowdMat, CROWD_COUNT);
    crowdBodies.frustumCulled = false;
    crowdHeads.frustumCulled = false;
    crowdArms.frustumCulled = false;

    const crowdMeta: { x: number; z: number; phase: number; scale: number; armUp: boolean }[] = [];
    for (let i = 0; i < CROWD_COUNT; i += 1) {
      const side = i % 2 === 0 ? -1 : 1;
      const row = Math.floor(i / 20);
      const laneIdx = i % 20;
      const x = side * (4.6 + (laneIdx / 10) * 10.5 + (Math.random() - 0.5) * 1.4);
      const z = -9.5 - row * 2.2 - Math.random() * 1.5;
      crowdMeta.push({
        x,
        z,
        phase: Math.random() * Math.PI * 2,
        scale: 0.84 + Math.random() * 0.34,
        armUp: i % 3 !== 0,
      });
    }
    scene.add(crowdBodies, crowdHeads, crowdArms);

    // Electric Lightning Arcs along highway rails (visible during Star Power)
    const lightningArcs: THREE.Line[] = [];
    const arcMat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
    });
    for (let i = 0; i < 4; i += 1) {
      const pts = new Float32Array(18 * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      const line = new THREE.Line(geo, arcMat);
      highwayScene.add(line);
      lightningArcs.push(line);
    }

    // Strikeline Receptors + GLSL Flame Planes + Shockwave Rings
    const receptorCaps: THREE.Mesh[] = [];
    const receptorGlows: THREE.Mesh[] = [];
    const flameMats: THREE.ShaderMaterial[] = [];
    const flameMeshes: THREE.Mesh[] = [];
    const shockRings: THREE.Mesh[] = [];

    const strikelineBar = new THREE.Mesh(
      new THREE.BoxGeometry(HIGHWAY_WIDTH, 0.06, 0.16),
      new THREE.MeshStandardMaterial({
        color: 0xe2be70,
        metalness: 0.92,
        roughness: 0.2,
        emissive: 0x92400e,
        emissiveIntensity: 0.28,
      }),
    );
    strikelineBar.position.set(0, 0.03, HIT_Z);
    highwayScene.add(strikelineBar);

    const ringGeo = new THREE.TorusGeometry(0.47, 0.085, 12, 26);
    const capGeo = new THREE.CylinderGeometry(0.42, 0.46, 0.16, 26);
    const glowGeo = new THREE.RingGeometry(0.45, 0.82, 28);
    const shockGeo = new THREE.RingGeometry(0.48, 0.62, 28);
    const flameGeo = new THREE.PlaneGeometry(1.75, 2.85);
    flameGeo.translate(0, 1.32, 0);

    for (let l = 0; l < 5; l += 1) {
      const cfg = FRET_CONFIG[l];
      const x = (l - 2) * LANE_SPACING;
      const g = new THREE.Group();
      g.position.set(x, 0.07, HIT_Z);

      const ring = new THREE.Mesh(
        ringGeo,
        new THREE.MeshStandardMaterial({
          color: cfg.threeHex,
          metalness: 0.9,
          roughness: 0.16,
          emissive: cfg.threeHex,
          emissiveIntensity: 0.12,
        }),
      );
      ring.rotation.x = Math.PI / 2;
      g.add(ring);

      const receptorShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 1.45), contactShadowMat);
      receptorShadow.rotation.x = -Math.PI / 2;
      receptorShadow.position.y = -0.055;
      g.add(receptorShadow);

      const cap = new THREE.Mesh(
        capGeo,
        new THREE.MeshStandardMaterial({
          color: 0x16181e,
          emissive: cfg.threeHex,
          emissiveIntensity: 0.08,
          metalness: 0.72,
          roughness: 0.28,
        }),
      );
      cap.position.y = 0.05;
      g.add(cap);
      receptorCaps.push(cap);

      const badge = new THREE.Mesh(
        new THREE.PlaneGeometry(0.76, 0.76),
        new THREE.MeshBasicMaterial({ map: createKeyBadgeTexture(cfg.keyLabel, cfg.hex), transparent: true }),
      );
      badge.rotation.x = -Math.PI / 2;
      badge.position.y = 0.14;
      g.add(badge);

      const glow = new THREE.Mesh(
        glowGeo,
        new THREE.MeshBasicMaterial({
          color: cfg.threeHex,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      glow.rotation.x = -Math.PI / 2;
      glow.position.y = 0.03;
      g.add(glow);
      receptorGlows.push(glow);

      const shock = new THREE.Mesh(
        shockGeo,
        new THREE.MeshBasicMaterial({
          color: cfg.threeHex,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      shock.rotation.x = -Math.PI / 2;
      shock.position.y = 0.04;
      g.add(shock);
      shockRings.push(shock);

      // GLSL Real Flame Mesh rising above receptor
      const fMat = createFretFlameMaterial(cfg.threeHex);
      flameMats.push(fMat);
      const flameMesh = new THREE.Mesh(flameGeo, fMat);
      flameMesh.position.set(0, 0.08, -0.05);
      flameMesh.rotation.x = -0.22;
      g.add(flameMesh);
      flameMeshes.push(flameMesh);

      highwayScene.add(g);
    }

    // Pooled Classic Beveled Gem Notes (PBR + SSS + Contact AO Shadows, toned-down glow)
    const MAX_VISIBLE_NOTES = 115;
    const gemBaseGeo = createGemBaseGeometry();
    const gemDomeGeo = createGemDomeGeometry();
    const hopoCrownGeo = new THREE.TorusGeometry(0.25, 0.055, 10, 24);
    const tailOuterGeo = new THREE.BoxGeometry(0.26, 0.045, 1);
    const tailCoreGeo = new THREE.BoxGeometry(0.095, 0.06, 1);
    const noteShadowGeo = new THREE.PlaneGeometry(1.42, 1.38);

    const noteShadowMat = applyHorizonFadeToMaterial(
      contactShadowMat.clone(),
      hwFadeStartZ,
      hwFadeEndZ,
      'note-shadow',
    );
    const gemChromeMat = applyHorizonFadeToMaterial(
      new THREE.MeshPhysicalMaterial({
        color: 0xd4d9e2,
        metalness: 0.96,
        roughness: 0.14,
        clearcoat: 0.9,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.45,
      }),
      hwFadeStartZ,
      hwFadeEndZ,
      'gem-chrome',
    );
    const hopoMat = applyHorizonFadeToMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        emissive: 0xbae6fd,
        emissiveIntensity: 0.52,
        roughness: 0.14,
        metalness: 0.25,
      }),
      hwFadeStartZ,
      hwFadeEndZ,
      'hopo',
    );
    const laneDomeMats = FRET_CONFIG.map((c) =>
      applyHorizonFadeToMaterial(
        createSssGemMaterial(c.threeHex, false),
        hwFadeStartZ,
        hwFadeEndZ,
        `dome-${c.threeHex.toString(16)}`,
      ),
    );
    const starDomeMat = applyHorizonFadeToMaterial(
      createSssGemMaterial(0x38bdf8, true),
      hwFadeStartZ,
      hwFadeEndZ,
      'star-dome',
    );
    const laneTailMats = FRET_CONFIG.map((c) =>
      applyHorizonFadeToMaterial(
        new THREE.MeshBasicMaterial({ color: c.threeHex, transparent: true, opacity: 0.52 }),
        hwFadeStartZ,
        hwFadeEndZ,
        `tail-${c.threeHex.toString(16)}`,
      ),
    );
    const tailCoreMat = applyHorizonFadeToMaterial(
      new THREE.MeshBasicMaterial({ color: 0xf8fafc, transparent: true, opacity: 0.62 }),
      hwFadeStartZ,
      hwFadeEndZ,
      'tail-core',
    );
    const starTailMat = applyHorizonFadeToMaterial(
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.66 }),
      hwFadeStartZ,
      hwFadeEndZ,
      'star-tail',
    );

    interface NotePoolItem {
      group: THREE.Group;
      dome: THREE.Mesh;
      hopoCrown: THREE.Mesh;
      tailOuter: THREE.Mesh;
      tailCore: THREE.Mesh;
    }

    const notePool: NotePoolItem[] = [];
    for (let i = 0; i < MAX_VISIBLE_NOTES; i += 1) {
      const group = new THREE.Group();
      const shadowDecal = new THREE.Mesh(noteShadowGeo, noteShadowMat);
      shadowDecal.rotation.x = -Math.PI / 2;
      shadowDecal.position.y = -0.165;
      shadowDecal.renderOrder = 3;
      const tailOuter = new THREE.Mesh(tailOuterGeo, laneTailMats[0]);
      tailOuter.position.y = 0.02;
      tailOuter.renderOrder = 4;
      const tailCore = new THREE.Mesh(tailCoreGeo, tailCoreMat);
      tailCore.position.y = 0.038;
      tailCore.renderOrder = 5;
      const base = new THREE.Mesh(gemBaseGeo, gemChromeMat);
      base.renderOrder = 6;
      const dome = new THREE.Mesh(gemDomeGeo, laneDomeMats[0]);
      dome.renderOrder = 7;
      const hopoCrown = new THREE.Mesh(hopoCrownGeo, hopoMat);
      hopoCrown.rotation.x = Math.PI / 2;
      hopoCrown.position.y = 0.22;
      hopoCrown.renderOrder = 8;
      group.add(shadowDecal, base, dome, hopoCrown, tailOuter, tailCore);
      group.visible = false;
      highwayScene.add(group);
      notePool.push({ group, dome, hopoCrown, tailOuter, tailCore });
    }

    // Spark + Pyrotechnic Particle Pool
    const sparks: SparkParticle[] = [];
    const sparkGeo = new THREE.BoxGeometry(0.11, 0.22, 0.11);
    for (let i = 0; i < 160; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(sparkGeo, mat);
      mesh.visible = false;
      highwayScene.add(mesh);
      sparks.push({ mesh, vel: new THREE.Vector3(), life: 0, maxLife: 0.4, gravity: 14 });
    }
    let sparkCursor = 0;

    const spawnHitSparks = (lane: number, colorHex: number, heavy: boolean) => {
      const baseX = (lane - 2) * LANE_SPACING;
      const count = heavy ? 16 : 10;
      for (let i = 0; i < count; i += 1) {
        const sp = sparks[sparkCursor % sparks.length];
        sparkCursor += 1;
        sp.mesh.position.set(baseX + (Math.random() - 0.5) * 0.42, 0.3, HIT_Z + (Math.random() - 0.5) * 0.2);
        sp.vel.set(
          (Math.random() - 0.5) * (heavy ? 5.8 : 4.2),
          3.0 + Math.random() * (heavy ? 6.2 : 4.0),
          (Math.random() - 0.5) * 3.0,
        );
        sp.life = 0;
        sp.maxLife = 0.26 + Math.random() * 0.22;
        sp.gravity = 14;
        (sp.mesh.material as THREE.MeshBasicMaterial).color.setHex(i % 3 === 0 ? 0xffffff : colorHex);
        (sp.mesh.material as THREE.MeshBasicMaterial).opacity = 1;
        sp.mesh.scale.setScalar(heavy ? 1.1 : 0.85);
        sp.mesh.visible = true;
      }
    };

    const spawnPyrotechnicBlast = () => {
      for (const sx of [-5.2, 5.2]) {
        for (let i = 0; i < 24; i += 1) {
          const sp = sparks[sparkCursor % sparks.length];
          sparkCursor += 1;
          sp.mesh.position.set(sx + (Math.random() - 0.5) * 0.8, 0.2, -9.2 + (Math.random() - 0.5) * 0.8);
          sp.vel.set(
            (Math.random() - 0.5) * 2.2,
            10 + Math.random() * 10,
            (Math.random() - 0.5) * 2.2,
          );
          sp.life = 0;
          sp.maxLife = 0.65 + Math.random() * 0.35;
          sp.gravity = 12;
          (sp.mesh.material as THREE.MeshBasicMaterial).color.setHex(i % 2 === 0 ? 0xfef08a : 0xf97316);
          (sp.mesh.material as THREE.MeshBasicMaterial).opacity = 1;
          sp.mesh.scale.set(1.2, 2.2, 1.2);
          sp.mesh.visible = true;
        }
      }
    };

    const resize = () => {
      const w = container.clientWidth || 1280;
      const h = container.clientHeight || 720;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      stageCamera.aspect = w / h;
      stageCamera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (composer) composer.setSize(w, h);
      if (bloomPass) bloomPass.resolution.set(w, h);
    };
    window.addEventListener('resize', resize);

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;
    let scrollAcc = 0;
    let starPowerMix = 0;
    let pyroGlow = 0;
    let lastResetSignal = propsRef.current.resetSignal;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) frameId = window.setTimeout(poll, 5);
        else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    let fpsFrames = 0;
    let fpsLastSampleMs = performance.now();

    const tick = () => {
      if (disposed) return;
      const delta = Math.min(0.05, clock.getDelta());
      const elapsed = clock.getElapsedTime();
      const p = propsRef.current;
      const st = gameStateRef.current;

      const extMs = p.externalTimeMsRef?.current;
      const clockMs = typeof extMs === 'number' && Number.isFinite(extMs) ? extMs : sharedAudioEngine.getCurrentTimeMs();
      const songTimeMs = p.isPlaying ? clockMs - p.audioOffsetMs : 0;
      const durationMs = Math.max(5000, p.durationSec * 1000);
      const visibleLeadMs = VISIBLE_LEAD_MS_BASE / Math.max(0.5, Math.min(2.0, p.noteSpeed));

      const beatPeriodMs = 60000 / Math.max(40, p.bpm);
      const beatFrac = (Math.max(0, songTimeMs) % beatPeriodMs) / beatPeriodMs;
      const beatPulse = Math.pow(1 - beatFrac, 3.0);

      // Update highway scroll & shader uniforms
      if (p.isPlaying && !p.isPaused) {
        scrollAcc += (HIGHWAY_LENGTH / (visibleLeadMs / 1000)) * delta * 0.095;
      }
      if (p.isPlaying && !p.isPaused && st.starPowerActive) {
        st.starPower = Math.max(0, st.starPower - delta * 11.5);
        if (st.starPower <= 0) st.starPowerActive = false;
      }
      starPowerMix = THREE.MathUtils.damp(starPowerMix, st.starPowerActive ? 1 : 0, 5.5, delta);

      highwayMat.uniforms.uTime.value = elapsed;
      highwayMat.uniforms.uScroll.value = scrollAcc;
      highwayMat.uniforms.uStarPower.value = starPowerMix;
      highwayMat.uniforms.uBeatPulse.value = p.isPlaying ? beatPulse : 0.25;
      hazeMat.uniforms.uTime.value = elapsed;
      hazeMat.uniforms.uStarPower.value = starPowerMix;

      if (p.resetSignal !== lastResetSignal) {
        lastResetSignal = p.resetSignal;
        cameraDirector.reset();
      }

      starLight.intensity = starPowerMix * 3.8;
      hwStarLight.intensity = starPowerMix * 3.2;
      trimMat.emissive.setHex(st.starPowerActive ? 0x38bdf8 : 0xd97706);
      trimMat.emissiveIntensity = 0.26 + starPowerMix * 0.85 + beatPulse * 0.16;
      hwTrimMat.emissive.copy(trimMat.emissive);
      hwTrimMat.emissiveIntensity = trimMat.emissiveIntensity;
      for (const jm of ampGlowMats) {
        jm.emissiveIntensity = 1.6 + beatPulse * 1.1 + starPowerMix * 1.2;
      }

      if (bloomPass) {
        bloomPass.strength = 0.22 + starPowerMix * 0.12 + pyroGlow * 0.14;
      }
      if (gradingPass) {
        gradingPass.uniforms.uStarPower.value = starPowerMix;
      }

      // Section transition check → trigger pyrotechnics
      const activeSec = p.sections.find((s) => songTimeMs >= s.startMs && songTimeMs <= s.endMs);
      if (p.isPlaying && activeSec && activeSec.name !== st.lastSectionName) {
        st.lastSectionName = activeSec.name;
        if (/refr|solo|final|chorus|epic/i.test(activeSec.name)) {
          st.pyroTrigger = 1.0;
        }
      }

      if (st.pyroTrigger > 0.5) {
        st.pyroTrigger = 0;
        pyroGlow = 1.0;
        spawnPyrotechnicBlast();
      }
      pyroGlow = THREE.MathUtils.damp(pyroGlow, 0, 3.8, delta);
      pyroLightLeft.intensity = pyroGlow * 12;
      pyroLightRight.intensity = pyroGlow * 12;

      // Overhead GLSL volumetric spotlight cones swaying smoothly to the beat
      const beatPhase = (elapsed * (Math.max(60, p.bpm) / 60)) * Math.PI * 0.5;
      for (let i = 0; i < beamMeshes.length; i += 1) {
        const b = beamMeshes[i];
        b.rotation.z = Math.sin(beatPhase * 0.5 + i * 1.2) * 0.36;
        b.rotation.x = 0.22 + Math.cos(beatPhase * 0.3 + i) * 0.1;
        const bm = beamMats[i];
        bm.uniforms.uTime.value = elapsed + i * 1.3;
        bm.uniforms.uIntensity.value = 0.16 + beatPulse * 0.08 + starPowerMix * 0.14;
        bm.uniforms.uColor.value.setHex(
          st.starPowerActive ? (i % 2 === 0 ? 0x38bdf8 : 0xfde68a) : i % 2 === 0 ? 0xf59e0b : 0x93c5fd,
        );
      }

      // Animate Instanced Crowd reacting to BPM & Combo
      const energy = p.isPlaying ? Math.min(1.6, 0.55 + st.combo * 0.015 + starPowerMix * 0.5) : 0.2;
      for (let i = 0; i < CROWD_COUNT; i += 1) {
        const m = crowdMeta[i];
        const hop = Math.abs(Math.sin(beatPhase * 1.4 + m.phase)) * 0.36 * energy;
        const sc = m.scale;
        _dummy.position.set(m.x, 0.4 + hop, m.z);
        _dummy.rotation.set(0, 0, Math.sin(elapsed * 2 + m.phase) * 0.08 * energy);
        _dummy.scale.set(sc, sc, sc);
        _dummy.updateMatrix();
        crowdBodies.setMatrixAt(i, _dummy.matrix);

        _dummy.position.set(m.x, 1.38 * sc + hop, m.z);
        _dummy.scale.set(sc, sc, sc);
        _dummy.updateMatrix();
        crowdHeads.setMatrixAt(i, _dummy.matrix);

        if (m.armUp && (energy > 0.45 || i % 2 === 0)) {
          _dummy.position.set(m.x + 0.32 * sc, 1.55 * sc + hop * 1.3, m.z);
          _dummy.rotation.set(0, 0, 0.28 + Math.sin(beatPhase * 2 + m.phase) * 0.25);
          _dummy.scale.set(sc, sc, sc);
        } else {
          _dummy.position.set(m.x, -10, m.z);
          _dummy.scale.setScalar(0.01);
        }
        _dummy.updateMatrix();
        crowdArms.setMatrixAt(i, _dummy.matrix);
      }
      crowdBodies.instanceMatrix.needsUpdate = true;
      crowdHeads.instanceMatrix.needsUpdate = true;
      crowdArms.instanceMatrix.needsUpdate = true;

      // Lightning arcs across highway rails during Star Power
      arcMat.opacity = starPowerMix * (0.55 + Math.random() * 0.45);
      if (starPowerMix > 0.05) {
        for (let i = 0; i < lightningArcs.length; i += 1) {
          const zPos = HIT_Z - 3 - i * 6.5 - Math.sin(elapsed * 4 + i) * 1.5;
          _boltStart.set(-HIGHWAY_WIDTH / 2 - 0.1, 0.55, zPos);
          _boltEnd.set(HIGHWAY_WIDTH / 2 + 0.1, 0.55 + (i % 2) * 0.4, zPos - 0.8);
          updateLightningLine(lightningArcs[i], _boltStart, _boltEnd, 0.65);
        }
      }

      // Check missed notes & continuous sustain blaze
      const sustainHoldingLane = [false, false, false, false, false];
      if (p.isPlaying && !p.isPaused && !st.finished) {
        for (const rn of st.runtimeNotes) {
          if (!rn.hit && !rn.missed && songTimeMs - rn.note.timeMs > GOOD_MS + 35) {
            rn.missed = true;
            st.combo = 0;
            st.miss += 1;
            st.rockMeter = Math.max(0, st.rockMeter - 4.0);
            st.cameraShake = Math.min(0.18, st.cameraShake + 0.12);
            st.judgementSeq += 1;
            st.lastJudgement = { label: 'ERRO', seq: st.judgementSeq };
            sharedAudioEngine.playMissSound();
          } else if (rn.holding) {
            const endMs = rn.note.timeMs + rn.note.durationMs;
            if (!st.pressedLanes[rn.note.lane] || songTimeMs >= endMs) {
              rn.holding = false;
              rn.holdCompleted = true;
            } else {
              sustainHoldingLane[rn.note.lane] = true;
              laneFlameRef.current[rn.note.lane] = Math.max(laneFlameRef.current[rn.note.lane], 0.95);
              st.score += Math.round(delta * 95 * (st.starPowerActive ? 2 : 1));
              if (rn.note.isStarPower) st.starPower = Math.min(100, st.starPower + delta * 11);
            }
          }
        }
        if (songTimeMs >= durationMs + 600) st.finished = true;
      }

      // Render visible pooled gem notes
      let poolIdx = 0;
      for (let i = 0; i < st.runtimeNotes.length && poolIdx < MAX_VISIBLE_NOTES; i += 1) {
        const rn = st.runtimeNotes[i];
        const endMs = rn.note.timeMs + rn.note.durationMs;
        if (rn.hit && !rn.holding) continue;
        const dtMs = rn.note.timeMs - songTimeMs;
        if (dtMs > visibleLeadMs) break;
        if (endMs - songTimeMs < -260) continue;

        const item = notePool[poolIdx++];
        const frac = dtMs / visibleLeadMs;
        const z = Math.min(HIT_Z + 0.15, HIT_Z - frac * HIGHWAY_LENGTH);
        const x = (rn.note.lane - 2) * LANE_SPACING;

        item.group.position.set(x, 0.18, rn.holding ? HIT_Z : z);
        item.group.visible = true;

        const isStar = Boolean(rn.note.isStarPower) || st.starPowerActive;
        item.dome.material = isStar ? starDomeMat : laneDomeMats[rn.note.lane];
        item.dome.visible = !rn.holding;
        item.hopoCrown.visible = Boolean(rn.note.isHopo) && !rn.holding;

        if (rn.note.durationMs >= 160) {
          const remainingMs = rn.holding ? Math.max(0, endMs - songTimeMs) : rn.note.durationMs;
          const tailLen = (remainingMs / visibleLeadMs) * HIGHWAY_LENGTH;
          item.tailOuter.visible = tailLen > 0.15;
          item.tailCore.visible = tailLen > 0.15;
          item.tailOuter.scale.set(1, 1, tailLen);
          item.tailOuter.position.z = -tailLen / 2;
          item.tailOuter.material = isStar ? starTailMat : laneTailMats[rn.note.lane];
          item.tailCore.scale.set(1, 1, tailLen);
          item.tailCore.position.z = -tailLen / 2;
        } else {
          item.tailOuter.visible = false;
          item.tailCore.visible = false;
        }
      }
      for (let i = poolIdx; i < MAX_VISIBLE_NOTES; i += 1) {
        notePool[i].group.visible = false;
      }

      // Update receptor depression, shockwave rings & GLSL flames
      for (let l = 0; l < 5; l += 1) {
        const pressed = st.pressedLanes[l];
        laneFlameRef.current[l] = Math.max(0, laneFlameRef.current[l] - delta * 3.1);
        laneShockRef.current[l] = Math.max(0, laneShockRef.current[l] - delta * 4.2);
        const fl = laneFlameRef.current[l];
        const sk = laneShockRef.current[l];

        receptorCaps[l].position.y = THREE.MathUtils.damp(receptorCaps[l].position.y, pressed ? -0.025 : 0.05, 24, delta);
        const capMat = receptorCaps[l].material as THREE.MeshStandardMaterial;
        capMat.emissiveIntensity = pressed ? 0.42 : fl > 0 ? 0.72 * fl : 0.08;

        const gMat = receptorGlows[l].material as THREE.MeshBasicMaterial;
        gMat.opacity = Math.max(pressed ? 0.35 : 0, Math.min(1, fl * 0.9));
        receptorGlows[l].scale.setScalar(1 + fl * 0.4);

        const sMat = shockRings[l].material as THREE.MeshBasicMaterial;
        sMat.opacity = sk * 0.9;
        shockRings[l].scale.setScalar(1 + (1 - sk) * 1.6);

        flameMats[l].uniforms.uTime.value = elapsed + l * 1.7;
        flameMats[l].uniforms.uIntensity.value = Math.min(1.25, fl);
        flameMeshes[l].scale.y = 0.8 + fl * 0.45;
        if (sustainHoldingLane[l] && Math.random() < 0.35) {
          spawnHitSparks(l, st.starPowerActive ? 0x7dd3fc : FRET_CONFIG[l].threeHex, false);
        }
      }

      let hadHitThisFrame = false;
      while (hitBurstQueueRef.current.length > 0) {
        const burst = hitBurstQueueRef.current.shift()!;
        hadHitThisFrame = true;
        spawnHitSparks(burst.lane, burst.color, burst.heavy);
      }

      // Update live 3D Rockstar bandmates (Solo, default starter rockstar, or up to 4 Party players)
      const bandList = p.partyCharacters && p.partyCharacters.length > 0
        ? p.partyCharacters.slice(0, 4).map((m) => ({
            id: m.clientId,
            appearance: m.appearance,
            combo: m.combo,
            starPowerActive: m.starPowerActive,
            finished: m.finished,
          }))
        : [
            {
              id: 'solo-player',
              appearance: p.playerCharacter || defaultBandAppearance,
              combo: st.combo,
              starPowerActive: st.starPowerActive,
              finished: st.finished,
            },
          ];
      syncBandmates(bandList);

      const isSoloSection = Boolean(activeSec && /solo/i.test(activeSec.name));
      for (const m of bandList) {
        const slot = bandSlots.get(m.id);
        if (!slot) continue;
        if (hadHitThisFrame && (m.id === 'solo-player' || m.combo > 0)) {
          slot.controller.triggerStrum(1.0);
        }
        let pose: MocapPoseId = 'idle';
        if (m.finished) pose = 'victory';
        else if (!p.isPlaying || p.isPaused) pose = 'idle';
        else if (m.starPowerActive) pose = 'starpower';
        else if (isSoloSection || m.combo >= 30) pose = 'solo';
        else if (m.combo >= 15) pose = 'headbang';
        else pose = 'riff';
        const animTime = p.isPaused ? elapsed * 0.25 : elapsed + slot.phaseOffset;
        slot.controller.update(slot.built.bones, pose, animTime, p.bpm, delta);
      }

      for (const sp of sparks) {
        if (!sp.mesh.visible) continue;
        sp.life += delta;
        if (sp.life >= sp.maxLife) {
          sp.mesh.visible = false;
          continue;
        }
        sp.vel.y -= sp.gravity * delta;
        sp.mesh.position.addScaledVector(sp.vel, delta);
        sp.mesh.rotation.x += delta * 6;
        sp.mesh.rotation.y += delta * 9;
        (sp.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - sp.life / sp.maxLife;
      }

      // Update live GH3 multi-camera TV cuts behind the locked highway
      const bandTargets: BandTargetInfo[] = [];
      for (const m of bandList) {
        const slot = bandSlots.get(m.id);
        if (!slot) continue;
        bandTargets.push({
          id: m.id,
          position: slot.built.bones.root.position,
          scale: slot.built.bones.root.scale.x,
          combo: m.combo,
          starPowerActive: m.starPowerActive,
        });
      }
      cameraDirector.update(stageCamera, {
        timeSec: elapsed,
        delta,
        bpm: p.bpm,
        isPlaying: p.isPlaying,
        isPaused: p.isPaused,
        sectionName: activeSec?.name || '',
        combo: st.combo,
        starPowerActive: st.starPowerActive,
        members: bandTargets,
      });

      // Locked Clone Hero highway camera: zero idle sway; micro-shake ONLY on errors & Star Power
      const targetFov = st.starPowerActive ? CAM_BASE_FOV + 1.5 : CAM_BASE_FOV;
      camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 6, delta);
      camera.updateProjectionMatrix();

      st.cameraShake = THREE.MathUtils.damp(st.cameraShake, 0, 16, delta);
      const sx = (Math.random() - 0.5) * st.cameraShake;
      const sy = (Math.random() - 0.5) * st.cameraShake;
      camera.position.set(CAM_BASE_POS.x + sx, CAM_BASE_POS.y + sy, CAM_BASE_POS.z);
      camera.lookAt(CAM_LOOK_AT.x, CAM_LOOK_AT.y, CAM_LOOK_AT.z);

      if (composer) {
        composer.render();
      } else {
        renderer.clear(true, true, true);
        renderer.render(scene, stageCamera);
        renderer.clearDepth();
        renderer.render(highwayScene, camera);
      }

      if (p.videoSettings?.showFps && p.onFpsUpdate) {
        fpsFrames += 1;
        const nowMs = performance.now();
        if (nowMs - fpsLastSampleMs >= 450) {
          const fps = Math.round((fpsFrames * 1000) / Math.max(1, nowMs - fpsLastSampleMs));
          fpsFrames = 0;
          fpsLastSampleMs = nowMs;
          p.onFpsUpdate(fps);
        }
      }

      if (elapsed - st.lastHudEmit >= 0.055 || (st.finished && !st.lastFinishEmit)) {
        st.lastHudEmit = elapsed;
        const judged = st.perfect + st.great + st.good + st.miss;
        const accuracy = judged > 0 ? ((st.perfect + st.great * 0.75 + st.good * 0.45) / judged) * 100 : 100;
        const multBase = st.combo >= 30 ? 4 : st.combo >= 20 ? 3 : st.combo >= 10 ? 2 : 1;
        const snapshot: LiveHudSnapshot = {
          score: st.score,
          combo: st.combo,
          maxCombo: st.maxCombo,
          multiplier: st.starPowerActive ? multBase * 2 : multBase,
          rockMeter: st.rockMeter,
          starPower: st.starPower,
          starPowerActive: st.starPowerActive,
          accuracy,
          progress: Math.max(0, Math.min(1, songTimeMs / durationMs)),
          currentTimeMs: Math.max(0, songTimeMs),
          durationMs,
          sectionName: activeSec?.name || '',
          lastJudgement: st.lastJudgement,
          perfect: st.perfect,
          great: st.great,
          good: st.good,
          miss: st.miss,
          failed: st.failed,
          finished: st.finished,
        };
        p.onHudUpdate(snapshot);
        if (st.finished && !st.lastFinishEmit) {
          st.lastFinishEmit = true;
          p.onFinish(snapshot);
        }
      }

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    if (!isSoftwareGl) {
      renderer.compile(scene, stageCamera);
      renderer.compile(highwayScene, camera);
    }
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      window.removeEventListener('resize', resize);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      fretboardSet.map.dispose();
      fretboardSet.normalMap.dispose();
      fretboardSet.roughnessMap.dispose();
      fretboardSet.aoMap.dispose();
      tolexSet.map.dispose();
      tolexSet.normalMap.dispose();
      tolexSet.roughnessMap.dispose();
      tolexSet.aoMap.dispose();
      grilleSet.map.dispose();
      grilleSet.normalMap.dispose();
      grilleSet.roughnessMap.dispose();
      grilleSet.aoMap.dispose();
      floorSet.map.dispose();
      floorSet.normalMap.dispose();
      floorSet.roughnessMap.dispose();
      floorSet.aoMap.dispose();
      contactShadowTex.dispose();
      hwTrimMat.dispose();
      noteShadowMat.dispose();
      for (const slot of bandSlots.values()) {
        slot.built.dispose();
      }
      bandSlots.clear();
      envMap.dispose();
      if (composerRT) composerRT.dispose();
      if (composer) composer.dispose();
      renderer.dispose();
    };
  }, []);

  if (webglFailed) {
    return (
      <div className="relative w-full h-full bg-[#090a0d] flex items-center justify-center overflow-hidden">
        <img
          src={STAGE_BACKDROP_URL}
          alt="Palco de rock"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
        />
        <div className="relative z-10 amp-tolex border border-amber-500/40 p-6 max-w-md text-center">
          <h3 className="font-display text-2xl text-amber-400">Visualização 3D indisponível</h3>
          <p className="mt-2 text-sm text-neutral-300">
            Seu navegador suspendeu o contexto WebGL. Recarregue a página ou ative a aceleração gráfica.
          </p>
        </div>
      </div>
    );
  }

  return <div ref={mountRef} className="w-full h-full" />;
};
