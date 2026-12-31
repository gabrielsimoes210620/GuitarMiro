import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { User } from 'firebase/auth';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Download,
  Save,
  Shuffle,
  Trash2,
  Cloud,
  HardDrive,
  Play,
  Pause,
} from 'lucide-react';
import type {
  CharacterAppearance,
  CharacterPreset,
  MocapPoseId,
} from '../types/game';
import {
  BODY_OPTIONS,
  CLOTH_SWATCHES,
  EYEWEAR_OPTIONS,
  FACE_OPTIONS,
  GEAR_OPTIONS,
  GUITAR_FINISH_OPTIONS,
  GUITAR_SHAPE_OPTIONS,
  GUITAR_SWATCHES,
  HAIR_OPTIONS,
  HAIR_SWATCHES,
  HEADWEAR_OPTIONS,
  METAL_OPTIONS,
  OUTFIT_OPTIONS,
  SKIN_SWATCHES,
  STARTER_ARCHETYPES,
  deleteCharacterPreset,
  extractAppearance,
  listSavedCharacters,
  randomizeCharacterAppearance,
  saveCharacterPreset,
  setActiveCharacterId,
} from '../lib/characterStore';
import {
  deleteCharacterSnapshot,
  listCharacterSnapshots,
  saveCharacterSnapshot,
  type CharacterSnapshotRecord,
} from '../lib/localMediaStore';
import { MOCAP_POSES, MocapPoseController } from '../lib/mocapAnimations';
import { buildRockstarModel, type BuiltRockstar } from '../lib/rockstarBuilder';
import { createVolumetricBeamMaterial } from '../lib/stageShaders';
import { createContactShadowTexture } from '../lib/stageTextures';
import { AmpScrew } from './AmpUI';

interface CharacterStudioViewProps {
  user: User | null;
  activeCharacter: CharacterPreset;
  onActiveCharacterChange: (preset: CharacterPreset) => void;
}

type StudioTab = 'body' | 'hair' | 'outfit' | 'accessories' | 'guitar' | 'mocap' | 'gallery';
type CameraPresetId = 'full' | 'torso' | 'guitar' | 'hero' | 'orbit';

const CAMERA_PRESETS: { id: CameraPresetId; label: string; pos: [number, number, number]; target: [number, number, number] }[] = [
  { id: 'full', label: 'Corpo Inteiro', pos: [0.35, 1.5, 4.35], target: [0, 0.98, 0] },
  { id: 'torso', label: 'Meio Corpo', pos: [0.15, 1.52, 2.35], target: [0, 1.28, 0] },
  { id: 'guitar', label: 'Close Guitarra', pos: [1.05, 1.12, 2.05], target: [-0.08, 0.94, 0.14] },
  { id: 'hero', label: 'Ângulo Hero', pos: [-1.75, 0.88, 3.15], target: [0, 1.12, 0] },
  { id: 'orbit', label: 'Giro 360º', pos: [0, 1.48, 4.0], target: [0, 0.98, 0] },
];

const STUDIO_TABS: { id: StudioTab; label: string }[] = [
  { id: 'body', label: 'Corpo' },
  { id: 'hair', label: 'Cabelo' },
  { id: 'outfit', label: 'Roupa' },
  { id: 'accessories', label: 'Acessórios' },
  { id: 'guitar', label: 'Guitarra' },
  { id: 'mocap', label: 'Mocap & Câmera' },
  { id: 'gallery', label: 'Galeria' },
];

function SwatchRow({
  label,
  swatches,
  value,
  onChange,
}: {
  label: string;
  swatches: string[];
  value: string;
  onChange: (hex: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] uppercase tracking-wider text-neutral-400 font-semibold">{label}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {swatches.map((hex) => {
          const active = value.toLowerCase() === hex.toLowerCase();
          return (
            <button
              key={hex}
              type="button"
              onClick={() => onChange(hex)}
              title={hex}
              className={`w-6 h-6 border-2 cursor-pointer transition-transform ${
                active ? 'border-amber-400 scale-110' : 'border-black/80 hover:border-neutral-400'
              }`}
              style={{ backgroundColor: hex }}
            />
          );
        })}
        <label
          title="Cor personalizada"
          className="w-6 h-6 border border-white/25 bg-[#0e0f14] flex items-center justify-center text-[10px] text-neutral-300 cursor-pointer hover:border-amber-400 relative overflow-hidden"
        >
          +
          <input
            type="color"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="absolute inset-0 opacity-0 cursor-pointer"
          />
        </label>
      </div>
    </div>
  );
}

function OptionStrip<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] uppercase tracking-wider text-neutral-400 font-semibold">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {options.map((opt) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChange(opt.id)}
              className={`px-2.5 py-1 text-[11px] font-semibold border cursor-pointer transition-colors ${
                active
                  ? 'bg-amber-500 text-neutral-950 border-amber-300'
                  : 'bg-[#0c0d11] text-neutral-300 border-white/15 hover:border-amber-500/50 hover:text-amber-100'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface SnapshotWithUrl extends CharacterSnapshotRecord {
  objectUrl: string;
}

export const CharacterStudioView: React.FC<CharacterStudioViewProps> = ({
  user,
  activeCharacter,
  onActiveCharacterChange,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  const [editingId, setEditingId] = useState<string>(activeCharacter.id);
  const [name, setName] = useState<string>(activeCharacter.name);
  const [appearance, setAppearance] = useState<CharacterAppearance>(() => extractAppearance(activeCharacter));
  const [savedList, setSavedList] = useState<CharacterPreset[]>([]);
  const [activeTab, setActiveTab] = useState<StudioTab>('body');
  const [dockOpen, setDockOpen] = useState(true);

  const [pose, setPose] = useState<MocapPoseId>('riff');
  const [bpm, setBpm] = useState(128);
  const [animPlaying, setAnimPlaying] = useState(true);
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('full');

  const [saving, setSaving] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [toast, setToast] = useState('');
  const [snapshots, setSnapshots] = useState<SnapshotWithUrl[]>([]);
  const [previewSnap, setPreviewSnap] = useState<SnapshotWithUrl | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? '' : cur));
    }, 3200);
  }, []);

  // Refs shared with the live WebGL loop
  const liveStateRef = useRef({
    pose,
    bpm,
    animPlaying,
    cameraPreset,
  });
  liveStateRef.current = { pose, bpm, animPlaying, cameraPreset };

  const sceneHandlesRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    modelHost: THREE.Group;
    built: BuiltRockstar | null;
    mocap: MocapPoseController;
    camGoalPos: THREE.Vector3 | null;
    camGoalTarget: THREE.Vector3 | null;
    isSoftwareGl: boolean;
    shadowsEnabled: boolean;
  } | null>(null);

  // Sync saved characters list from cloud (or localStorage fallback)
  const refreshSavedList = useCallback(async () => {
    try {
      const list = await listSavedCharacters(user);
      setSavedList(list);
    } catch {
      // Keep current list on transient error
    }
  }, [user]);

  useEffect(() => {
    void refreshSavedList();
  }, [refreshSavedList]);

  // Load local PNG snapshots from IndexedDB
  const refreshSnapshots = useCallback(async () => {
    try {
      const records = await listCharacterSnapshots(40);
      setSnapshots((prev) => {
        for (const p of prev) URL.revokeObjectURL(p.objectUrl);
        return records.map((r) => ({
          ...r,
          objectUrl: URL.createObjectURL(r.blob),
        }));
      });
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    void refreshSnapshots();
    return () => {
      setSnapshots((prev) => {
        for (const p of prev) URL.revokeObjectURL(p.objectUrl);
        return [];
      });
    };
  }, [refreshSnapshots]);

  // Keyboard shortcut: H to toggle dock visibility (for clean screenshots)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'h' || e.key === 'H') {
        setDockOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Build isolated Three.js studio scene once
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
        preserveDrawingBuffer: false,
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const w = container.clientWidth || 1280;
    const h = container.clientHeight || 720;
    const shadowsEnabled = !isSoftwareGl;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = shadowsEnabled;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(w, h);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglFailed(true);
    };
    const onContextRestored = () => setWebglFailed(false);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x140e09);
    scene.fog = new THREE.FogExp2(0x140e09, 0.036);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 80);
    camera.position.set(0.35, 1.5, 4.35);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.98, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 1.55;
    controls.maxDistance = 6.8;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minPolarAngle = 0.25;
    controls.update();

    // Soft warm-backlit concert studio rig matching stylized matte vinyl rocker reference
    const hemi = new THREE.HemisphereLight(0xffe6c4, 0x2a180c, 0.78);
    scene.add(hemi);

    const keyLight = new THREE.SpotLight(0xfff1dc, 34, 24, 0.62, 0.58, 1.15);
    keyLight.position.set(2.4, 4.6, 4.4);
    keyLight.target.position.set(0, 1.08, 0);
    if (shadowsEnabled) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.bias = -0.0004;
      keyLight.shadow.normalBias = 0.025;
    }
    scene.add(keyLight, keyLight.target);

    // Gentle cool opposite fill so shadow planes stay rich and readable (zero harsh pitch-black crush)
    const fillLight = new THREE.DirectionalLight(0xc7d8f0, 0.62);
    fillLight.position.set(-3.8, 1.9, 3.2);
    scene.add(fillLight);

    // Natural warm golden stage backlight wrap around hair & shoulders
    const backAmber = new THREE.DirectionalLight(0xffcb74, 2.8);
    backAmber.position.set(-1.6, 3.2, -3.8);
    scene.add(backAmber);

    const backSoft = new THREE.DirectionalLight(0xffdca3, 1.8);
    backSoft.position.set(2.2, 2.4, -3.5);
    scene.add(backSoft);

    // Subtle floor bounce lighting up guitar binding & jaw plane
    const upBounce = new THREE.PointLight(0xffb85c, 2.2, 7.5, 1.6);
    upBounce.position.set(0, 0.35, 1.9);
    scene.add(upBounce);

    // Stage floor + elevated circular pedestal
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshStandardMaterial({ color: 0x0f1117, roughness: 0.76, metalness: 0.35 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.22;
    floor.receiveShadow = true;
    scene.add(floor);

    const pedestalMat = new THREE.MeshStandardMaterial({
      color: 0x1b1d24,
      roughness: 0.34,
      metalness: 0.72,
      envMapIntensity: 1.25,
    });
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.48, 1.62, 0.22, 48), pedestalMat);
    pedestal.position.y = -0.11;
    pedestal.receiveShadow = true;
    scene.add(pedestal);

    const brassTrimMat = new THREE.MeshStandardMaterial({
      color: 0xe5b95c,
      emissive: 0x92400e,
      emissiveIntensity: 0.32,
      metalness: 0.92,
      roughness: 0.22,
    });
    const trimRing = new THREE.Mesh(new THREE.TorusGeometry(1.49, 0.025, 12, 64), brassTrimMat);
    trimRing.rotation.x = Math.PI / 2;
    trimRing.position.y = 0.002;
    scene.add(trimRing);

    const contactShadowTex = createContactShadowTexture();
    const shadowDisc = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 1.9),
      new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.78,
      }),
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.006;
    scene.add(shadowDisc);

    // Stage props: flanking vintage mini amp stacks
    const ampBoxMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.85, metalness: 0.1 });
    const grilleMat = new THREE.MeshStandardMaterial({ color: 0x2c2822, roughness: 0.9, metalness: 0.2 });
    for (const side of [-1, 1]) {
      const stack = new THREE.Group();
      const cab = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.45, 0.62), ampBoxMat);
      cab.position.y = 0.725;
      cab.castShadow = shadowsEnabled;
      cab.receiveShadow = true;
      stack.add(cab);
      const grille = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 1.25), grilleMat);
      grille.position.set(0, 0.725, 0.315);
      stack.add(grille);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.34, 0.52), ampBoxMat);
      head.position.y = 1.63;
      head.castShadow = shadowsEnabled;
      stack.add(head);
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.12), brassTrimMat);
      plate.position.set(0, 1.63, 0.265);
      stack.add(plate);
      stack.position.set(side * 2.55, -0.22, -1.75);
      stack.rotation.y = side * -0.4;
      scene.add(stack);
    }

    // Back truss bar + volumetric concert beams
    const trussMat = new THREE.MeshStandardMaterial({ color: 0x353b46, metalness: 0.9, roughness: 0.28 });
    const trussBar = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.22, 0.22), trussMat);
    trussBar.position.set(0, 4.35, -3.4);
    scene.add(trussBar);
    for (const sx of [-4.5, 4.5]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.24, 4.7, 0.24), trussMat);
      col.position.set(sx, 2.08, -3.4);
      scene.add(col);
    }

    // Soft warm golden-amber backlit stage wall matching sculpted reference mood
    const backWallCanvas = document.createElement('canvas');
    backWallCanvas.width = 512;
    backWallCanvas.height = 512;
    const bCtx = backWallCanvas.getContext('2d');
    if (bCtx) {
      const grad = bCtx.createRadialGradient(256, 250, 20, 256, 260, 320);
      grad.addColorStop(0, '#ffe8b0');
      grad.addColorStop(0.55, '#f4b552');
      grad.addColorStop(1, '#5a3210');
      bCtx.fillStyle = grad;
      bCtx.fillRect(0, 0, 512, 512);

      // Subtle architectural stage panel grid
      bCtx.strokeStyle = 'rgba(72, 36, 8, 0.34)';
      bCtx.lineWidth = 4;
      for (let g = 0; g <= 512; g += 128) {
        bCtx.beginPath();
        bCtx.moveTo(g, 0);
        bCtx.lineTo(g, 512);
        bCtx.stroke();
        bCtx.beginPath();
        bCtx.moveTo(0, g);
        bCtx.lineTo(512, g);
        bCtx.stroke();
      }
    }
    const backWallTex = new THREE.CanvasTexture(backWallCanvas);
    backWallTex.colorSpace = THREE.SRGBColorSpace;
    const backWallGeo = new THREE.PlaneGeometry(8.8, 4.9);
    const backWallMat = new THREE.MeshBasicMaterial({
      map: backWallTex,
      transparent: true,
      opacity: 0.78,
    });
    const backWall = new THREE.Mesh(backWallGeo, backWallMat);
    backWall.position.set(0, 2.2, -3.55);
    scene.add(backWall);

    const beamGeo = new THREE.ConeGeometry(1.85, 8.5, 20, 1, true);
    beamGeo.translate(0, -4.25, 0);
    const beams: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];
    for (let i = 0; i < 4; i += 1) {
      const bMat = createVolumetricBeamMaterial(i % 2 === 0 ? 0xf59e0b : 0x7dd3fc);
      const mesh = new THREE.Mesh(beamGeo, bMat);
      mesh.position.set(-2.7 + i * 1.8, 4.25, -3.4);
      scene.add(mesh);
      beams.push({ mesh, mat: bMat });
    }

    const modelHost = new THREE.Group();
    scene.add(modelHost);

    const handles = {
      renderer,
      scene,
      camera,
      controls,
      modelHost,
      built: null as BuiltRockstar | null,
      mocap: new MocapPoseController(),
      camGoalPos: null as THREE.Vector3 | null,
      camGoalTarget: null as THREE.Vector3 | null,
      isSoftwareGl,
      shadowsEnabled,
    };
    sceneHandlesRef.current = handles;

    const cancelCamGoal = () => {
      handles.camGoalPos = null;
      handles.camGoalTarget = null;
      if (liveStateRef.current.cameraPreset === 'orbit') {
        setCameraPreset('full');
      }
    };
    controls.addEventListener('start', cancelCamGoal);

    const resize = () => {
      const nw = container.clientWidth || 1280;
      const nh = container.clientHeight || 720;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    };
    window.addEventListener('resize', resize);

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;
    let animElapsed = 0;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) frameId = window.setTimeout(poll, 5);
        else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const delta = Math.min(0.05, clock.getDelta());
      const t = clock.getElapsedTime();
      const ls = liveStateRef.current;

      if (ls.animPlaying) animElapsed += delta;

      if (handles.built) {
        handles.mocap.update(handles.built.bones, ls.pose, animElapsed, ls.bpm, delta);
      }

      // Spotlight cone gentle sweep
      for (let i = 0; i < beams.length; i += 1) {
        const { mesh, mat } = beams[i];
        mesh.rotation.z = Math.sin(t * 0.45 + i * 1.4) * 0.24;
        mesh.rotation.x = 0.34 + Math.cos(t * 0.32 + i) * 0.08;
        mat.uniforms.uTime.value = t + i;
        mat.uniforms.uIntensity.value = ls.pose === 'starpower' ? 0.26 : 0.16;
        mat.uniforms.uColor.value.setHex(
          ls.pose === 'starpower' ? (i % 2 === 0 ? 0x38bdf8 : 0xfde68a) : i % 2 === 0 ? 0xf59e0b : 0x7dd3fc,
        );
      }

      if (ls.cameraPreset === 'orbit') {
        const radius = 3.95;
        const angle = t * 0.55;
        camera.position.set(Math.sin(angle) * radius, 1.48, Math.cos(angle) * radius);
        controls.target.set(0, 1.0, 0);
      } else if (handles.camGoalPos && handles.camGoalTarget) {
        camera.position.lerp(handles.camGoalPos, 1 - Math.exp(-6.5 * delta));
        controls.target.lerp(handles.camGoalTarget, 1 - Math.exp(-6.5 * delta));
        if (camera.position.distanceTo(handles.camGoalPos) < 0.025) {
          handles.camGoalPos = null;
          handles.camGoalTarget = null;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      window.removeEventListener('resize', resize);
      controls.removeEventListener('start', cancelCamGoal);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      if (handles.built) {
        modelHost.remove(handles.built.bones.root);
        handles.built.dispose();
        handles.built = null;
      }
      backWallTex.dispose();
      backWallGeo.dispose();
      backWallMat.dispose();
      contactShadowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      sceneHandlesRef.current = null;
    };
  }, []);

  // Swap only the rockstar mesh when appearance changes (zero WebGL teardown)
  useEffect(() => {
    const h = sceneHandlesRef.current;
    if (!h) return;
    if (h.built) {
      h.modelHost.remove(h.built.bones.root);
      h.built.dispose();
    }
    const next = buildRockstarModel(appearance);
    if (!h.isSoftwareGl) {
      next.bones.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = h.shadowsEnabled;
          obj.receiveShadow = true;
        }
      });
    }
    h.modelHost.add(next.bones.root);
    h.built = next;
  }, [appearance]);

  const applyCameraPreset = useCallback((id: CameraPresetId) => {
    setCameraPreset(id);
    const h = sceneHandlesRef.current;
    if (!h || id === 'orbit') return;
    const preset = CAMERA_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    h.camGoalPos = new THREE.Vector3(...preset.pos);
    h.camGoalTarget = new THREE.Vector3(...preset.target);
  }, []);

  const updateAppearance = <K extends keyof CharacterAppearance>(key: K, value: CharacterAppearance[K]) => {
    setAppearance((prev) => ({ ...prev, [key]: value }));
  };

  const handleSelectPreset = (preset: CharacterPreset) => {
    setEditingId(preset.id);
    setName(preset.name);
    setAppearance(extractAppearance(preset));
    setActiveCharacterId(preset.id);
    onActiveCharacterChange(preset);
    showToast(`Equipado: ${preset.name}`);
  };

  const handleRandomize = () => {
    setAppearance(randomizeCharacterAppearance());
    sceneHandlesRef.current?.mocap.triggerStrum(1.2);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await saveCharacterPreset(
        {
          id: editingId,
          name: name.trim() || 'Meu Guitarrista',
          isActive: true,
          ...appearance,
        },
        user,
      );
      setEditingId(saved.id);
      setName(saved.name);
      onActiveCharacterChange(saved);
      await refreshSavedList();
      showToast(
        saved.storageMode === 'cloud'
          ? `Personagem "${saved.name}" salvo na conta Google e equipado!`
          : `Personagem "${saved.name}" salvo localmente e equipado!`,
      );
    } catch {
      showToast('Salvo localmente (não foi possível sincronizar na nuvem).');
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePreset = async (preset: CharacterPreset) => {
    if (preset.ownerUid === 'builtin') return;
    try {
      await deleteCharacterPreset(preset.id, user);
      await refreshSavedList();
      if (editingId === preset.id) {
        const fallback = STARTER_ARCHETYPES[0];
        setEditingId(fallback.id);
        setName(fallback.name);
        setAppearance(extractAppearance(fallback));
        onActiveCharacterChange(fallback);
      }
      showToast(`"${preset.name}" removido.`);
    } catch {
      showToast('Erro ao remover personagem.');
    }
  };

  const handleCaptureSnapshot = async () => {
    const h = sceneHandlesRef.current;
    if (!h || capturing) return;
    setCapturing(true);
    try {
      h.renderer.render(h.scene, h.camera);
      const blob = await new Promise<Blob | null>((resolve) =>
        h.renderer.domElement.toBlob(resolve, 'image/png'),
      );
      if (!blob) throw new Error('Falha ao gerar imagem.');
      await saveCharacterSnapshot({
        id: `snap-${Date.now().toString(36)}`,
        characterId: editingId,
        characterName: name.trim() || 'Guitarrista',
        poseLabel: MOCAP_POSES.find((m) => m.id === pose)?.label || pose,
        cameraLabel: CAMERA_PRESETS.find((c) => c.id === cameraPreset)?.label || cameraPreset,
        blob,
        createdAtMs: Date.now(),
      });
      await refreshSnapshots();
      showToast('Foto mocap salva na Galeria local!');
    } catch {
      showToast('Não foi possível capturar a imagem.');
    } finally {
      setCapturing(false);
    }
  };

  const handleDownloadSnap = (snap: SnapshotWithUrl) => {
    const a = document.createElement('a');
    a.href = snap.objectUrl;
    a.download = `riffforge-${snap.characterName.replace(/\s+/g, '-').toLowerCase()}-${snap.poseLabel.toLowerCase()}.png`;
    a.click();
  };

  const handleDeleteSnap = async (snap: SnapshotWithUrl) => {
    try {
      await deleteCharacterSnapshot(snap.id);
      if (previewSnap?.id === snap.id) setPreviewSnap(null);
      await refreshSnapshots();
    } catch {
      showToast('Erro ao apagar foto.');
    }
  };

  const currentStorageLabel = useMemo(() => {
    return user ? 'Nuvem (Conta Google)' : 'Local (navegador)';
  }, [user]);

  return (
    <div className="relative w-full h-screen bg-[#0b0c12] overflow-hidden select-none">
      {/* Isolated Full-Viewport WebGL Stage (NO backdrop-blur anywhere over canvas) */}
      {webglFailed ? (
        <div className="w-full h-full flex items-center justify-center p-6">
          <div className="amp-tolex border border-amber-500/40 p-6 max-w-md text-center">
            <h3 className="font-display text-2xl text-amber-400">Estúdio 3D indisponível</h3>
            <p className="mt-2 text-sm text-neutral-300">
              O navegador suspendeu o contexto WebGL. Recarregue a página ou ative a aceleração gráfica.
            </p>
          </div>
        </div>
      ) : (
        <div ref={mountRef} className="w-full h-full" />
      )}

      {/* Top-Left Compact Amp Header (offset below ConsoleBackStamp) */}
      <div className="absolute top-14 left-4 z-10 amp-tolex border border-[#3d3423] shadow-[0_10px_28px_rgba(0,0,0,0.8)] w-[278px] max-w-[90vw]">
        <div className="amp-brass-plate px-3 py-1 flex items-center justify-between border-b border-black/80">
          <AmpScrew className="w-2 h-2" />
          <span className="font-display text-xs font-bold uppercase tracking-widest text-neutral-950">
            Estúdio de Personagem 3D
          </span>
          <AmpScrew className="w-2 h-2" />
        </div>

        <div className="p-2.5 space-y-2">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nome do guitarrista"
              className="flex-1 min-w-0 px-2.5 py-1 bg-[#090a0d] border border-white/15 focus:border-amber-400 outline-none text-xs text-white font-semibold"
            />
            <button
              type="button"
              onClick={handleRandomize}
              title="Gerar visual aleatório"
              className="p-1.5 bg-[#15171d] border border-white/15 hover:border-amber-400 text-amber-300 cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => void handleCaptureSnapshot()}
              disabled={capturing || webglFailed}
              className="flex items-center justify-center gap-1.5 py-1.5 px-2 bg-[#161820] hover:bg-[#222631] border border-amber-500/50 text-amber-200 text-[11px] font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50"
            >
              <Camera className="w-3.5 h-3.5" />
              {capturing ? 'Capturando...' : 'Capturar Foto'}
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="flex items-center justify-center gap-1.5 py-1.5 px-2 bg-amber-500 hover:bg-amber-400 text-neutral-950 text-[11px] font-bold uppercase tracking-wider border border-black/40 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Salvando...' : 'Salvar e Equipar'}
            </button>
          </div>

          <div className="flex items-center justify-between text-[10px] text-neutral-400 pt-1 border-t border-white/10">
            <span className="flex items-center gap-1">
              {user ? <Cloud className="w-3 h-3 text-amber-400" /> : <HardDrive className="w-3 h-3 text-neutral-400" />}
              {currentStorageLabel}
            </span>
            <span className="font-mono-tabular text-neutral-500">H = ocultar painel</span>
          </div>

          {/* Quick archetypes & saved selector */}
          <div className="pt-1 border-t border-white/10 space-y-1">
            <div className="text-[10px] uppercase tracking-wider text-neutral-400 font-semibold">
              Modelos Base
            </div>
            <div className="flex flex-wrap gap-1">
              {STARTER_ARCHETYPES.map((arch) => (
                <button
                  key={arch.id}
                  type="button"
                  onClick={() => handleSelectPreset(arch)}
                  className={`px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                    editingId === arch.id
                      ? 'border-amber-400 text-amber-200 bg-amber-500/15'
                      : 'border-white/10 text-neutral-300 bg-[#0b0c10] hover:border-white/30'
                  }`}
                >
                  {arch.name}
                </button>
              ))}
            </div>

            {savedList.length > 0 && (
              <div className="pt-1 space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-amber-400/90 font-semibold">
                  Seus Personagens ({savedList.length})
                </div>
                <div className="max-h-24 overflow-y-auto space-y-1 pr-1">
                  {savedList.map((preset) => (
                    <div
                      key={preset.id}
                      className={`flex items-center justify-between gap-1 px-2 py-1 text-[11px] border ${
                        editingId === preset.id
                          ? 'bg-amber-500/15 border-amber-400/60 text-amber-200'
                          : 'bg-[#0b0c10] border-white/10 text-neutral-300'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectPreset(preset)}
                        className="flex-1 text-left truncate cursor-pointer flex items-center gap-1.5"
                      >
                        {preset.storageMode === 'cloud' ? (
                          <Cloud className="w-3 h-3 text-amber-400 shrink-0" />
                        ) : (
                          <HardDrive className="w-3 h-3 text-neutral-500 shrink-0" />
                        )}
                        <span className="truncate">{preset.name}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeletePreset(preset)}
                        title="Excluir personagem"
                        className="text-neutral-500 hover:text-red-400 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Transient Studio Toast */}
      {toast && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 amp-lcd border border-amber-500/60 px-4 py-1.5 text-xs text-amber-200 shadow-[0_8px_24px_rgba(0,0,0,0.8)]">
          {toast}
        </div>
      )}

      {/* Single Collapsible Bottom Vintage Amp Dock */}
      <div className="absolute bottom-12 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center w-[96vw] max-w-[1040px]">
        <button
          type="button"
          onClick={() => setDockOpen((o) => !o)}
          className="flex items-center gap-1.5 px-4 py-1 amp-brass-plate text-neutral-950 font-display text-xs font-bold uppercase tracking-wider border border-black/80 cursor-pointer"
        >
          {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          {dockOpen ? 'Ocultar controles' : 'Mostrar controles'}
        </button>

        {dockOpen && (
          <div className="w-full mt-1 amp-tolex border border-[#3d3423] shadow-[0_12px_36px_rgba(0,0,0,0.9)]">
            {/* Tab Strip */}
            <div className="flex flex-wrap items-center gap-1 px-2.5 pt-2 pb-1.5 border-b border-white/10 bg-[#0b0c10]/85">
              {STUDIO_TABS.map((t) => {
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`px-3 py-1 font-display text-xs font-bold uppercase tracking-wider border cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#8f1d17] text-[#fff6dc] border-amber-400/70'
                        : 'bg-[#12141a] text-neutral-300 border-white/10 hover:border-amber-500/40 hover:text-amber-100'
                    }`}
                  >
                    {t.id === 'gallery' ? `${t.label} (${snapshots.length})` : t.label}
                  </button>
                );
              })}

              <div className="ml-auto hidden sm:flex items-center gap-1.5">
                {MOCAP_POSES.slice(0, 4).map((mp) => (
                  <button
                    key={mp.id}
                    type="button"
                    onClick={() => {
                      setPose(mp.id);
                      sceneHandlesRef.current?.mocap.triggerStrum(1.0);
                    }}
                    className={`px-2 py-0.5 text-[10px] font-semibold border cursor-pointer ${
                      pose === mp.id
                        ? 'border-amber-400 text-amber-300 bg-amber-500/15'
                        : 'border-white/10 text-neutral-400 hover:text-white'
                    }`}
                  >
                    {mp.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Tab Content */}
            <div className="p-3 min-h-[112px] max-h-[210px] overflow-y-auto">
              {activeTab === 'body' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <OptionStrip
                    label="Porte Físico"
                    options={BODY_OPTIONS}
                    value={appearance.bodyType}
                    onChange={(v) => updateAppearance('bodyType', v)}
                  />
                  <OptionStrip
                    label="Pintura / Rosto"
                    options={FACE_OPTIONS}
                    value={appearance.faceStyle}
                    onChange={(v) => updateAppearance('faceStyle', v)}
                  />
                  <SwatchRow
                    label="Tom de Pele"
                    swatches={SKIN_SWATCHES}
                    value={appearance.skinTone}
                    onChange={(v) => updateAppearance('skinTone', v)}
                  />
                </div>
              )}

              {activeTab === 'hair' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <OptionStrip
                    label="Estilo de Cabelo"
                    options={HAIR_OPTIONS}
                    value={appearance.hairStyle}
                    onChange={(v) => updateAppearance('hairStyle', v)}
                  />
                  <SwatchRow
                    label="Cor Base"
                    swatches={HAIR_SWATCHES}
                    value={appearance.hairColor}
                    onChange={(v) => updateAppearance('hairColor', v)}
                  />
                  <SwatchRow
                    label="Mechas / Destaque"
                    swatches={HAIR_SWATCHES}
                    value={appearance.hairHighlight}
                    onChange={(v) => updateAppearance('hairHighlight', v)}
                  />
                </div>
              )}

              {activeTab === 'outfit' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <OptionStrip
                    label="Figurino de Palco"
                    options={OUTFIT_OPTIONS}
                    value={appearance.outfitStyle}
                    onChange={(v) => updateAppearance('outfitStyle', v)}
                  />
                  <div className="space-y-2">
                    <SwatchRow
                      label="Cor Principal"
                      swatches={CLOTH_SWATCHES}
                      value={appearance.outfitPrimary}
                      onChange={(v) => updateAppearance('outfitPrimary', v)}
                    />
                    <SwatchRow
                      label="Cor Secundária"
                      swatches={CLOTH_SWATCHES}
                      value={appearance.outfitSecondary}
                      onChange={(v) => updateAppearance('outfitSecondary', v)}
                    />
                  </div>
                  <div className="space-y-2">
                    <SwatchRow
                      label="Calça"
                      swatches={CLOTH_SWATCHES}
                      value={appearance.pantsColor}
                      onChange={(v) => updateAppearance('pantsColor', v)}
                    />
                    <SwatchRow
                      label="Botas"
                      swatches={['#111113', '#1f1d22', '#29211d', '#5c2d16', '#7f1d1d', '#e4e4e7']}
                      value={appearance.bootColor}
                      onChange={(v) => updateAppearance('bootColor', v)}
                    />
                  </div>
                </div>
              )}

              {activeTab === 'accessories' && (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <OptionStrip
                    label="Óculos"
                    options={EYEWEAR_OPTIONS}
                    value={appearance.eyewear}
                    onChange={(v) => updateAppearance('eyewear', v)}
                  />
                  <OptionStrip
                    label="Chapéu / Cabeça"
                    options={HEADWEAR_OPTIONS}
                    value={appearance.headwear}
                    onChange={(v) => updateAppearance('headwear', v)}
                  />
                  <OptionStrip
                    label="Equipamento"
                    options={GEAR_OPTIONS}
                    value={appearance.gearStyle}
                    onChange={(v) => updateAppearance('gearStyle', v)}
                  />
                  <OptionStrip
                    label="Acabamento Metálico"
                    options={METAL_OPTIONS.map((m) => ({ id: m.id, label: m.label }))}
                    value={appearance.metalTone}
                    onChange={(v) => updateAppearance('metalTone', v)}
                  />
                </div>
              )}

              {activeTab === 'guitar' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <OptionStrip
                      label="Modelo da Guitarra"
                      options={GUITAR_SHAPE_OPTIONS}
                      value={appearance.guitarShape}
                      onChange={(v) => updateAppearance('guitarShape', v)}
                    />
                    <OptionStrip
                      label="Acabamento"
                      options={GUITAR_FINISH_OPTIONS}
                      value={appearance.guitarFinish}
                      onChange={(v) => updateAppearance('guitarFinish', v)}
                    />
                  </div>
                  <div className="space-y-2">
                    <SwatchRow
                      label="Cor do Corpo"
                      swatches={GUITAR_SWATCHES}
                      value={appearance.guitarBodyColor}
                      onChange={(v) => updateAppearance('guitarBodyColor', v)}
                    />
                    <SwatchRow
                      label="Detalhes / Escudo"
                      swatches={GUITAR_SWATCHES}
                      value={appearance.guitarAccentColor}
                      onChange={(v) => updateAppearance('guitarAccentColor', v)}
                    />
                  </div>
                  <SwatchRow
                    label="Cor da Correia"
                    swatches={CLOTH_SWATCHES}
                    value={appearance.strapColor}
                    onChange={(v) => updateAppearance('strapColor', v)}
                  />
                </div>
              )}

              {activeTab === 'mocap' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2 space-y-2.5">
                    <OptionStrip
                      label="Animação Mocap 3D"
                      options={MOCAP_POSES.map((m) => ({ id: m.id, label: m.label }))}
                      value={pose}
                      onChange={(p) => {
                        setPose(p);
                        sceneHandlesRef.current?.mocap.triggerStrum(1.2);
                      }}
                    />
                    <div className="flex flex-wrap items-center gap-4 pt-1">
                      <button
                        type="button"
                        onClick={() => setAnimPlaying((v) => !v)}
                        className="flex items-center gap-1.5 px-3 py-1 bg-[#0b0c10] border border-amber-500/50 text-amber-200 text-xs font-semibold cursor-pointer"
                      >
                        {animPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        {animPlaying ? 'Congelar pose' : 'Animar'}
                      </button>

                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-neutral-400">Ritmo</span>
                        <input
                          type="range"
                          min={60}
                          max={200}
                          step={2}
                          value={bpm}
                          onChange={(e) => setBpm(Number(e.target.value))}
                          className="w-28 accent-amber-500"
                        />
                        <span className="font-mono-tabular text-amber-300 w-16">{bpm} BPM</span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <OptionStrip
                      label="Câmera de Palco"
                      options={CAMERA_PRESETS.map((c) => ({ id: c.id, label: c.label }))}
                      value={cameraPreset}
                      onChange={applyCameraPreset}
                    />
                  </div>
                </div>
              )}

              {activeTab === 'gallery' && (
                <div>
                  {snapshots.length === 0 ? (
                    <div className="py-6 text-center text-xs text-neutral-400">
                      Nenhuma foto capturada ainda. Use o botão <strong className="text-amber-300">Capturar Foto</strong> para salvar cenas mocap do seu guitarrista localmente.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                      {snapshots.map((snap) => (
                        <div
                          key={snap.id}
                          className="bg-[#090a0d] border border-white/15 overflow-hidden flex flex-col"
                        >
                          <button
                            type="button"
                            onClick={() => setPreviewSnap(snap)}
                            className="aspect-video w-full overflow-hidden cursor-pointer bg-black"
                          >
                            <img
                              src={snap.objectUrl}
                              alt={`${snap.characterName} - ${snap.poseLabel}`}
                              className="w-full h-full object-cover"
                            />
                          </button>
                          <div className="px-2 py-1 flex items-center justify-between gap-1 text-[10px]">
                            <div className="min-w-0">
                              <div className="text-neutral-200 font-semibold truncate">{snap.characterName}</div>
                              <div className="text-amber-400/90 truncate">{snap.poseLabel}</div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleDownloadSnap(snap)}
                                title="Baixar PNG"
                                className="p-1 text-neutral-300 hover:text-amber-300 cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteSnap(snap)}
                                title="Excluir foto"
                                className="p-1 text-neutral-400 hover:text-red-400 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Snapshot Fullscreen Preview Modal */}
      {previewSnap && (
        <div
          onClick={() => setPreviewSnap(null)}
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="amp-tolex border border-amber-500/50 max-w-4xl w-full shadow-[0_16px_48px_rgba(0,0,0,0.9)]"
          >
            <div className="amp-brass-plate px-4 py-1.5 flex items-center justify-between border-b border-black/80">
              <span className="font-display text-sm font-bold uppercase tracking-wider text-neutral-950">
                {previewSnap.characterName} · {previewSnap.poseLabel}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownloadSnap(previewSnap)}
                  className="px-2.5 py-0.5 bg-neutral-950 text-amber-300 text-xs font-bold uppercase cursor-pointer flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  Baixar PNG
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewSnap(null)}
                  className="px-2.5 py-0.5 bg-[#8f1d17] text-white text-xs font-bold uppercase cursor-pointer"
                >
                  Fechar
                </button>
              </div>
            </div>
            <img
              src={previewSnap.objectUrl}
              alt={previewSnap.characterName}
              className="w-full max-h-[75vh] object-contain bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
};
