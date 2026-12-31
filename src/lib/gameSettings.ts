export type GraphicsQuality = 'low' | 'medium' | 'high';
export type ResolutionScale = '0.75' | '1.0' | 'native';

export interface ControlSettings {
  frets: [string, string, string, string, string]; // Primary KeyboardEvent.code per lane
  strumPrimary: string;
  strumAlt: string;
  starPower: string;
  defaultStrumMode: boolean;
}

export interface VideoSettings {
  quality: GraphicsQuality;
  resolutionScale: ResolutionScale;
  defaultNoteSpeed: number; // 0.7..1.6
  showFps: boolean;
}

export interface AudioSettings {
  outputDeviceId: string; // 'default' or MediaDeviceInfo.deviceId
  outputDeviceLabel: string; // Friendly OS device label
  masterVolume: number; // 0..1
  muted: boolean;
}

export interface GameSettings {
  controls: ControlSettings;
  video: VideoSettings;
  audio: AudioSettings;
}

export const SETTINGS_STORAGE_KEY = 'riffforge:settings:v1';

export const DEFAULT_SETTINGS: GameSettings = {
  controls: {
    frets: ['KeyA', 'KeyS', 'KeyJ', 'KeyK', 'KeyL'],
    strumPrimary: 'Enter',
    strumAlt: 'ArrowUp',
    starPower: 'Space',
    defaultStrumMode: false,
  },
  video: {
    quality: 'high',
    resolutionScale: 'native',
    defaultNoteSpeed: 1.0,
    showFps: false,
  },
  audio: {
    outputDeviceId: 'default',
    outputDeviceLabel: 'Saída padrão do sistema',
    masterVolume: 0.68,
    muted: false,
  },
};

export function formatKeyCode(code: string): string {
  if (!code) return '—';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  const map: Record<string, string> = {
    Space: 'Espaço',
    Enter: 'Enter',
    ArrowUp: 'Seta ↑',
    ArrowDown: 'Seta ↓',
    ArrowLeft: 'Seta ←',
    ArrowRight: 'Seta →',
    ShiftLeft: 'Shift Esq',
    ShiftRight: 'Shift Dir',
    ControlLeft: 'Ctrl Esq',
    ControlRight: 'Ctrl Dir',
    AltLeft: 'Alt Esq',
    AltRight: 'Alt Dir',
    Tab: 'Tab',
    Backslash: '\\',
    Slash: '/',
    Semicolon: ';',
    Quote: "'",
    BracketLeft: '[',
    BracketRight: ']',
    Minus: '-',
    Equal: '=',
    Comma: ',',
    Period: '.',
  };
  return map[code] || code;
}

function isValidCode(v: unknown, fallback: string): string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= 24 ? v : fallback;
}

export function loadGameSettings(): GameSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<GameSettings>;

    const rawFrets = Array.isArray(parsed.controls?.frets) ? parsed.controls!.frets : [];
    const frets: [string, string, string, string, string] = [
      isValidCode(rawFrets[0], DEFAULT_SETTINGS.controls.frets[0]),
      isValidCode(rawFrets[1], DEFAULT_SETTINGS.controls.frets[1]),
      isValidCode(rawFrets[2], DEFAULT_SETTINGS.controls.frets[2]),
      isValidCode(rawFrets[3], DEFAULT_SETTINGS.controls.frets[3]),
      isValidCode(rawFrets[4], DEFAULT_SETTINGS.controls.frets[4]),
    ];

    const quality: GraphicsQuality =
      parsed.video?.quality === 'low' || parsed.video?.quality === 'medium' || parsed.video?.quality === 'high'
        ? parsed.video.quality
        : DEFAULT_SETTINGS.video.quality;

    const resolutionScale: ResolutionScale =
      parsed.video?.resolutionScale === '0.75' ||
      parsed.video?.resolutionScale === '1.0' ||
      parsed.video?.resolutionScale === 'native'
        ? parsed.video.resolutionScale
        : DEFAULT_SETTINGS.video.resolutionScale;

    const speedNum = Number(parsed.video?.defaultNoteSpeed);
    const defaultNoteSpeed =
      Number.isFinite(speedNum) && speedNum >= 0.7 && speedNum <= 1.6
        ? Math.round(speedNum * 10) / 10
        : DEFAULT_SETTINGS.video.defaultNoteSpeed;

    const volNum = Number(parsed.audio?.masterVolume);
    const masterVolume =
      Number.isFinite(volNum) && volNum >= 0 && volNum <= 1
        ? Math.round(volNum * 100) / 100
        : DEFAULT_SETTINGS.audio.masterVolume;

    return {
      controls: {
        frets,
        strumPrimary: isValidCode(parsed.controls?.strumPrimary, DEFAULT_SETTINGS.controls.strumPrimary),
        strumAlt: isValidCode(parsed.controls?.strumAlt, DEFAULT_SETTINGS.controls.strumAlt),
        starPower: isValidCode(parsed.controls?.starPower, DEFAULT_SETTINGS.controls.starPower),
        defaultStrumMode: Boolean(parsed.controls?.defaultStrumMode),
      },
      video: {
        quality,
        resolutionScale,
        defaultNoteSpeed,
        showFps: Boolean(parsed.video?.showFps),
      },
      audio: {
        outputDeviceId:
          typeof parsed.audio?.outputDeviceId === 'string' && parsed.audio.outputDeviceId.trim()
            ? parsed.audio.outputDeviceId
            : 'default',
        outputDeviceLabel:
          typeof parsed.audio?.outputDeviceLabel === 'string' && parsed.audio.outputDeviceLabel.trim()
            ? parsed.audio.outputDeviceLabel.trim().slice(0, 120)
            : 'Saída padrão do sistema',
        masterVolume,
        muted: Boolean(parsed.audio?.muted),
      },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveGameSettings(settings: GameSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota/privacy errors
  }
}
