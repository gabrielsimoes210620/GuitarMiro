import type { Difficulty, NoteEvent, SectionMarker, YoutubeAiPlan } from '../types/game';

/**
 * Extracts an 11-character YouTube video ID from common YouTube URL formats.
 */
export function extractYoutubeVideoId(raw: string): string | null {
  const input = raw.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(input)) return input;
  const patterns = [
    /(?:youtube\.com|music\.youtube\.com)\/watch\?(?:.*&)?v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = input.match(re);
    if (m && m[1]) return m[1];
  }
  return null;
}

export interface YoutubeStylePreset {
  id: string;
  label: string;
  genre: string;
  defaultBpm: number;
  defaultDurationSec: number;
  difficultyRating: number;
  laneBias: YoutubeAiPlan['laneBias'];
  hopoSensitivity: number;
  summary: string;
  arc: {
    name: string;
    ratio: number;
    energy: number;
    pattern: YoutubeAiPlan['sections'][number]['pattern'];
    chordAllowance: number;
    starPower: boolean;
  }[];
}

export const YOUTUBE_STYLE_PRESETS: YoutubeStylePreset[] = [
  {
    id: 'Hard Rock',
    label: 'Hard Rock',
    genre: 'Hard Rock',
    defaultBpm: 128,
    defaultDurationSec: 210,
    difficultyRating: 7,
    laneBias: 'balanced',
    hopoSensitivity: 0.56,
    summary: 'Preset local de Hard Rock com riffs marcados, refrões em power chords e solo explosivo.',
    arc: [
      { name: 'Intro', ratio: 0.1, energy: 5, pattern: 'riff', chordAllowance: 0.35, starPower: false },
      { name: 'Verso 1', ratio: 0.16, energy: 6, pattern: 'riff', chordAllowance: 0.3, starPower: false },
      { name: 'Refrão 1', ratio: 0.14, energy: 8, pattern: 'chords', chordAllowance: 0.8, starPower: true },
      { name: 'Verso 2', ratio: 0.15, energy: 6, pattern: 'riff', chordAllowance: 0.35, starPower: false },
      { name: 'Refrão 2', ratio: 0.14, energy: 8, pattern: 'chords', chordAllowance: 0.8, starPower: false },
      { name: 'Solo', ratio: 0.15, energy: 9, pattern: 'solo', chordAllowance: 0.15, starPower: true },
      { name: 'Refrão Final', ratio: 0.1, energy: 9, pattern: 'chords', chordAllowance: 0.85, starPower: false },
      { name: 'Final', ratio: 0.06, energy: 6, pattern: 'breakdown', chordAllowance: 0.65, starPower: false },
    ],
  },
  {
    id: 'Heavy Metal',
    label: 'Heavy Metal',
    genre: 'Heavy Metal',
    defaultBpm: 152,
    defaultDurationSec: 225,
    difficultyRating: 9,
    laneBias: 'wide',
    hopoSensitivity: 0.68,
    summary: 'Preset local de Heavy Metal com galopes rápidos, breakdowns pesados e solo técnico de alta energia.',
    arc: [
      { name: 'Intro', ratio: 0.09, energy: 6, pattern: 'gallop', chordAllowance: 0.45, starPower: false },
      { name: 'Riff Principal', ratio: 0.13, energy: 8, pattern: 'gallop', chordAllowance: 0.65, starPower: false },
      { name: 'Verso', ratio: 0.14, energy: 7, pattern: 'gallop', chordAllowance: 0.5, starPower: false },
      { name: 'Refrão', ratio: 0.12, energy: 9, pattern: 'chords', chordAllowance: 0.85, starPower: true },
      { name: 'Breakdown', ratio: 0.1, energy: 7, pattern: 'breakdown', chordAllowance: 0.75, starPower: false },
      { name: 'Solo Principal', ratio: 0.19, energy: 10, pattern: 'solo', chordAllowance: 0.12, starPower: true },
      { name: 'Refrão Final', ratio: 0.14, energy: 9, pattern: 'chords', chordAllowance: 0.85, starPower: false },
      { name: 'Outro', ratio: 0.09, energy: 7, pattern: 'gallop', chordAllowance: 0.6, starPower: false },
    ],
  },
  {
    id: 'Classic Rock',
    label: 'Classic Rock',
    genre: 'Classic Rock',
    defaultBpm: 118,
    defaultDurationSec: 220,
    difficultyRating: 6,
    laneBias: 'mid',
    hopoSensitivity: 0.5,
    summary: 'Preset local de Classic Rock equilibrado com arpejos, riffs clássicos e solo melódico.',
    arc: [
      { name: 'Intro', ratio: 0.12, energy: 4, pattern: 'arpeggio', chordAllowance: 0.2, starPower: false },
      { name: 'Verso 1', ratio: 0.16, energy: 5, pattern: 'riff', chordAllowance: 0.3, starPower: false },
      { name: 'Refrão', ratio: 0.14, energy: 8, pattern: 'chords', chordAllowance: 0.72, starPower: true },
      { name: 'Verso 2', ratio: 0.15, energy: 6, pattern: 'riff', chordAllowance: 0.35, starPower: false },
      { name: 'Ponte', ratio: 0.11, energy: 5, pattern: 'arpeggio', chordAllowance: 0.25, starPower: false },
      { name: 'Solo', ratio: 0.16, energy: 9, pattern: 'solo', chordAllowance: 0.15, starPower: true },
      { name: 'Refrão Final', ratio: 0.1, energy: 8, pattern: 'chords', chordAllowance: 0.78, starPower: false },
      { name: 'Final', ratio: 0.06, energy: 5, pattern: 'breakdown', chordAllowance: 0.5, starPower: false },
    ],
  },
  {
    id: 'Blues Rock',
    label: 'Blues Rock',
    genre: 'Blues Rock',
    defaultBpm: 96,
    defaultDurationSec: 205,
    difficultyRating: 5,
    laneBias: 'low',
    hopoSensitivity: 0.45,
    summary: 'Preset local de Blues Rock com groove cadenciado, sustains expressivos e frases melódicas.',
    arc: [
      { name: 'Intro Blues', ratio: 0.14, energy: 4, pattern: 'arpeggio', chordAllowance: 0.25, starPower: false },
      { name: 'Verso 1', ratio: 0.18, energy: 5, pattern: 'lead', chordAllowance: 0.2, starPower: false },
      { name: 'Refrão', ratio: 0.14, energy: 7, pattern: 'chords', chordAllowance: 0.6, starPower: true },
      { name: 'Verso 2', ratio: 0.16, energy: 5, pattern: 'lead', chordAllowance: 0.25, starPower: false },
      { name: 'Solo Expressivo', ratio: 0.2, energy: 8, pattern: 'solo', chordAllowance: 0.12, starPower: true },
      { name: 'Final', ratio: 0.18, energy: 6, pattern: 'breakdown', chordAllowance: 0.55, starPower: false },
    ],
  },
  {
    id: 'Punk / Alternativo',
    label: 'Punk / Alternativo',
    genre: 'Punk Rock',
    defaultBpm: 162,
    defaultDurationSec: 175,
    difficultyRating: 7,
    laneBias: 'balanced',
    hopoSensitivity: 0.58,
    summary: 'Preset local de Punk / Alternativo com energia constante, power chords diretos e ritmo acelerado.',
    arc: [
      { name: 'Intro Rápida', ratio: 0.08, energy: 7, pattern: 'chords', chordAllowance: 0.75, starPower: false },
      { name: 'Verso 1', ratio: 0.18, energy: 7, pattern: 'riff', chordAllowance: 0.55, starPower: false },
      { name: 'Refrão 1', ratio: 0.16, energy: 9, pattern: 'chords', chordAllowance: 0.85, starPower: true },
      { name: 'Verso 2', ratio: 0.18, energy: 7, pattern: 'riff', chordAllowance: 0.55, starPower: false },
      { name: 'Ponte', ratio: 0.12, energy: 6, pattern: 'breakdown', chordAllowance: 0.6, starPower: false },
      { name: 'Refrão Final', ratio: 0.18, energy: 9, pattern: 'chords', chordAllowance: 0.88, starPower: true },
      { name: 'Final', ratio: 0.1, energy: 8, pattern: 'gallop', chordAllowance: 0.7, starPower: false },
    ],
  },
  {
    id: 'Pop Rock',
    label: 'Pop Rock',
    genre: 'Pop Rock',
    defaultBpm: 122,
    defaultDurationSec: 195,
    difficultyRating: 5,
    laneBias: 'mid',
    hopoSensitivity: 0.48,
    summary: 'Preset local de Pop Rock acessível, com arpejos suaves nos versos e refrões empolgantes.',
    arc: [
      { name: 'Intro', ratio: 0.11, energy: 4, pattern: 'arpeggio', chordAllowance: 0.15, starPower: false },
      { name: 'Verso 1', ratio: 0.17, energy: 5, pattern: 'arpeggio', chordAllowance: 0.2, starPower: false },
      { name: 'Refrão 1', ratio: 0.15, energy: 8, pattern: 'chords', chordAllowance: 0.7, starPower: true },
      { name: 'Verso 2', ratio: 0.16, energy: 6, pattern: 'riff', chordAllowance: 0.3, starPower: false },
      { name: 'Ponte', ratio: 0.12, energy: 5, pattern: 'breakdown', chordAllowance: 0.4, starPower: false },
      { name: 'Solo Curto', ratio: 0.12, energy: 8, pattern: 'lead', chordAllowance: 0.2, starPower: true },
      { name: 'Refrão Final', ratio: 0.17, energy: 8, pattern: 'chords', chordAllowance: 0.75, starPower: false },
    ],
  },
  {
    id: 'Solo Técnico',
    label: 'Solo Técnico',
    genre: 'Shred / Instrumental',
    defaultBpm: 146,
    defaultDurationSec: 200,
    difficultyRating: 10,
    laneBias: 'wide',
    hopoSensitivity: 0.75,
    summary: 'Preset local técnico com sequências rápidas, HOPOs intensos e alta variedade de trastes.',
    arc: [
      { name: 'Aquecimento', ratio: 0.1, energy: 6, pattern: 'arpeggio', chordAllowance: 0.2, starPower: false },
      { name: 'Tema Principal', ratio: 0.15, energy: 8, pattern: 'lead', chordAllowance: 0.25, starPower: false },
      { name: 'Solo 1', ratio: 0.18, energy: 9, pattern: 'solo', chordAllowance: 0.1, starPower: true },
      { name: 'Ponte Pesada', ratio: 0.12, energy: 7, pattern: 'gallop', chordAllowance: 0.65, starPower: false },
      { name: 'Solo 2 Clímax', ratio: 0.25, energy: 10, pattern: 'solo', chordAllowance: 0.1, starPower: true },
      { name: 'Outro Técnico', ratio: 0.2, energy: 9, pattern: 'lead', chordAllowance: 0.3, starPower: false },
    ],
  },
];

export function inferYoutubePresetFromText(title: string, artist: string): string {
  const text = `${title} ${artist}`.toLowerCase();
  if (/(slipknot|metallica|megadeth|slayer|iron maiden|pantera|lamb of god|avenged|metal|death|thrash|psychosocial|duality|master of puppets)/i.test(text)) {
    return 'Heavy Metal';
  }
  if (/(dragonforce|polyphia|steve vai|satriani|malmsteen|petrucci|dream theater|shred|through the fire|instrumental)/i.test(text)) {
    return 'Solo Técnico';
  }
  if (/(ramones|green day|blink|offspring|rise against|sum 41|punk|rage against|system of a down|nirvana|foo fighters|paramore)/i.test(text)) {
    return 'Punk / Alternativo';
  }
  if (/(blues|hendrix|srv|stevie ray|bb king|clapton|john mayer|zz top|gary moore)/i.test(text)) {
    return 'Blues Rock';
  }
  if (/(ac\/dc|guns n|led zeppelin|queen|pink floyd|deep purple|aerosmith|van halen|bon jovi|foghat|boston|kiss|lynyrd)/i.test(text)) {
    return 'Classic Rock';
  }
  if (/(maroon|coldplay|imagine dragons|one republic|fall out boy|pop rock|linkin park|evanescence)/i.test(text)) {
    return 'Pop Rock';
  }
  return 'Hard Rock';
}

export function buildLocalYoutubePlan(
  styleId: string,
  bpmOverride?: number,
  durationSecOverride?: number,
  firstBeatMsOverride?: number,
): YoutubeAiPlan {
  const preset =
    YOUTUBE_STYLE_PRESETS.find((p) => p.id === styleId) || YOUTUBE_STYLE_PRESETS[0];
  const bpm =
    bpmOverride && bpmOverride >= 40 && bpmOverride <= 320
      ? Math.round(bpmOverride)
      : preset.defaultBpm;
  const durationSec =
    durationSecOverride && durationSecOverride >= 15 && durationSecOverride <= 900
      ? Math.round(durationSecOverride)
      : preset.defaultDurationSec;
  const totalMs = durationSec * 1000;
  const firstBeatMs =
    typeof firstBeatMsOverride === 'number' && Number.isFinite(firstBeatMsOverride)
      ? Math.max(0, Math.min(45000, Math.round(firstBeatMsOverride)))
      : 400;

  let cursorMs = 0;
  const sections = preset.arc.map((part, idx) => {
    const startMs = cursorMs;
    const endMs =
      idx === preset.arc.length - 1
        ? totalMs
        : Math.min(totalMs, Math.round(cursorMs + totalMs * part.ratio));
    cursorMs = endMs;
    return {
      name: part.name,
      startMs,
      endMs,
      energy: part.energy,
      pattern: part.pattern,
      chordAllowance: part.chordAllowance,
      starPower: part.starPower,
    };
  });

  return {
    genre: preset.genre,
    presetId: preset.id,
    bpm,
    durationSec,
    firstBeatMs,
    difficultyRating: preset.difficultyRating,
    summary: preset.summary,
    laneBias: preset.laneBias,
    hopoSensitivity: preset.hopoSensitivity,
    detectedBy: 'local',
    sections,
  };
}

/** Deterministic PRNG keyed by video ID so regenerating feels musical and consistent per song. */
function makeRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i += 1) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface DiffProfile {
  maxLanes: number;
  subdiv: number; // steps per beat: 1=quarter, 2=eighth, 4=sixteenth
  allowChords: boolean;
  allowHopo: boolean;
  densityScale: number;
}

const YT_DIFF_PROFILES: Record<Difficulty, DiffProfile> = {
  easy: { maxLanes: 3, subdiv: 1, allowChords: false, allowHopo: false, densityScale: 0.55 },
  medium: { maxLanes: 4, subdiv: 2, allowChords: true, allowHopo: false, densityScale: 0.72 },
  hard: { maxLanes: 5, subdiv: 2, allowChords: true, allowHopo: true, densityScale: 0.88 },
  expert: { maxLanes: 5, subdiv: 4, allowChords: true, allowHopo: true, densityScale: 0.96 },
};

/**
 * Deterministically converts an AI-planned song structure (BPM, duration, sections)
 * into ergonomic 5-fret Clone Hero / Guitar Hero charts across all 4 difficulties.
 */
export function buildYoutubeChartsFromPlan(
  videoId: string,
  plan: YoutubeAiPlan,
  audioLeadInMs = 0,
): Record<Difficulty, { notes: NoteEvent[]; sections: SectionMarker[] }> {
  const bpm = Math.max(40, Math.min(320, plan.bpm || 120));
  const totalMs = Math.max(15000, Math.min(900000, (plan.durationSec || 180) * 1000));
  const beatMs = 60000 / bpm;
  const firstBeatMs = Math.max(
    0,
    Math.min(Math.max(0, totalMs - 5000), Math.round(plan.firstBeatMs ?? 0)),
  );
  const noteStartFloorMs = firstBeatMs + Math.max(0, audioLeadInMs);

  // Normalize sections to cover 0..totalMs without gaps
  const rawSections = Array.isArray(plan.sections) && plan.sections.length > 0
    ? [...plan.sections].sort((a, b) => a.startMs - b.startMs)
    : [
        { name: 'Intro', startMs: 0, endMs: totalMs * 0.16, energy: 5, pattern: 'arpeggio' as const, chordAllowance: 0.2, starPower: false },
        { name: 'Verso', startMs: totalMs * 0.16, endMs: totalMs * 0.4, energy: 6, pattern: 'riff' as const, chordAllowance: 0.35, starPower: false },
        { name: 'Refrão', startMs: totalMs * 0.4, endMs: totalMs * 0.65, energy: 8, pattern: 'chords' as const, chordAllowance: 0.75, starPower: true },
        { name: 'Solo', startMs: totalMs * 0.65, endMs: totalMs * 0.85, energy: 9, pattern: 'solo' as const, chordAllowance: 0.2, starPower: true },
        { name: 'Outro', startMs: totalMs * 0.85, endMs: totalMs, energy: 6, pattern: 'chords' as const, chordAllowance: 0.6, starPower: false },
      ];

  const normalizedSections = rawSections.map((s, idx) => {
    const startMs = idx === 0 ? 0 : Math.max(0, Math.min(totalMs - 1000, s.startMs));
    const nextStart = idx < rawSections.length - 1 ? Math.max(startMs + 2000, rawSections[idx + 1].startMs) : totalMs;
    const endMs = Math.max(startMs + 2000, Math.min(totalMs, idx === rawSections.length - 1 ? totalMs : nextStart));
    return { ...s, startMs, endMs };
  });

  const buildSingle = (diff: Difficulty): { notes: NoteEvent[]; sections: SectionMarker[] } => {
    const prof = YT_DIFF_PROFILES[diff];
    const rng = makeRng(`${videoId}:${diff}:${bpm}`);
    const notes: NoteEvent[] = [];
    let noteSeq = 1;
    let lastLane = 1;
    let motif = [0, 2, 1, 3, 2, 0, 1, 2];

    for (let sIdx = 0; sIdx < normalizedSections.length; sIdx += 1) {
      const sec = normalizedSections[sIdx];
      const energyNorm = Math.max(0.2, Math.min(1, (sec.energy || 6) / 10));

      // Refresh melodic motif per section for realistic verse/chorus feel
      const motifLen = sec.pattern === 'solo' ? 8 : 4 + Math.floor(rng() * 3);
      motif = Array.from({ length: motifLen }, () => Math.floor(rng() * prof.maxLanes));

      const stepSubdiv =
        sec.pattern === 'solo' || sec.pattern === 'gallop'
          ? prof.subdiv
          : sec.pattern === 'breakdown'
            ? 1
            : Math.min(prof.subdiv, energyNorm > 0.72 ? 2 : prof.subdiv === 4 ? 2 : 1);

      const stepMs = beatMs / stepSubdiv;
      const startTime = Math.max(noteStartFloorMs, sec.startMs + audioLeadInMs);
      const endTime = Math.min(totalMs + audioLeadInMs - 1200, sec.endMs + audioLeadInMs);
      if (startTime >= endTime) continue;

      let stepIdx = 0;
      for (let t = startTime; t < endTime && notes.length < 3600; t += stepMs) {
        const onBeat = stepIdx % stepSubdiv === 0;
        const onBar = stepIdx % (stepSubdiv * 4) === 0;
        const isGal = sec.pattern === 'gallop' && stepSubdiv >= 2 && stepIdx % 4 === 3;

        // Determine if a note falls on this beat step
        const baseProb =
          sec.pattern === 'solo'
            ? 0.9
            : sec.pattern === 'gallop'
              ? 0.82
              : sec.pattern === 'arpeggio'
                ? 0.76
                : sec.pattern === 'breakdown'
                  ? 0.52
                  : 0.68;
        const keepProb = onBar ? 1 : onBeat ? Math.min(1, baseProb + 0.22) : baseProb * prof.densityScale * (0.65 + energyNorm * 0.45);

        if (!isGal && rng() > keepProb) {
          stepIdx += 1;
          continue;
        }

        // Choose lane musically based on section pattern
        let lane: number;
        if (sec.pattern === 'arpeggio') {
          lane = (stepIdx % prof.maxLanes);
        } else if (sec.pattern === 'solo') {
          const jump = rng() > 0.65 ? (rng() > 0.5 ? 2 : -2) : (rng() > 0.5 ? 1 : -1);
          lane = Math.max(0, Math.min(prof.maxLanes - 1, lastLane + jump));
        } else if (sec.pattern === 'riff' || sec.pattern === 'chords') {
          lane = motif[stepIdx % motif.length] % prof.maxLanes;
        } else {
          lane = Math.max(0, Math.min(prof.maxLanes - 1, motif[stepIdx % motif.length]));
        }

        const timeMs = Math.round(t);
        const lanes: (0 | 1 | 2 | 3 | 4)[] = [lane as 0 | 1 | 2 | 3 | 4];

        const shouldChord =
          prof.allowChords &&
          onBeat &&
          (sec.chordAllowance || 0) >= 0.45 &&
          (sec.pattern === 'chords' || sec.pattern === 'breakdown' || onBar) &&
          rng() < (sec.chordAllowance || 0.4) * (diff === 'expert' ? 0.9 : 0.65);

        if (shouldChord) {
          const partner = lane + 2 < prof.maxLanes ? lane + 2 : lane - 2 >= 0 ? lane - 2 : lane === 0 ? 1 : lane - 1;
          if (partner !== lane && partner >= 0 && partner < prof.maxLanes) {
            lanes.push(partner as 0 | 1 | 2 | 3 | 4);
          }
        }

        const isStarPower =
          Boolean(sec.starPower) &&
          stepIdx >= stepSubdiv * 2 &&
          stepIdx < stepSubdiv * 10;

        const isHopo =
          prof.allowHopo &&
          lanes.length === 1 &&
          stepSubdiv >= 2 &&
          !onBeat &&
          lane !== lastLane &&
          (sec.pattern === 'solo' || sec.pattern === 'arpeggio' || sec.pattern === 'lead');

        // Occasional musical sustains on downbeats / low density phrases
        const durationMs =
          (sec.pattern === 'breakdown' || sec.pattern === 'chords') && onBar && stepMs >= 260 && rng() < 0.45
            ? Math.round(Math.min(1800, beatMs * 1.4))
            : 0;

        const uniqueLanes = Array.from(new Set(lanes)).sort((a, b) => a - b);
        for (const l of uniqueLanes) {
          notes.push({
            id: `yt-${diff}-${noteSeq++}`,
            timeMs,
            lane: l,
            durationMs,
            isHopo,
            isStarPower,
          });
        }

        lastLane = lane;
        stepIdx += 1;
      }
    }

    const sections: SectionMarker[] = normalizedSections.map((s) => ({
      name: s.name.slice(0, 48),
      startMs: Math.round(s.startMs + audioLeadInMs),
      endMs: Math.round(s.endMs + audioLeadInMs),
      energy: s.energy,
      pattern: s.pattern,
    }));

    return { notes: notes.slice(0, 3600), sections };
  };

  return {
    easy: buildSingle('easy'),
    medium: buildSingle('medium'),
    hard: buildSingle('hard'),
    expert: buildSingle('expert'),
  };
}

// ----- Official YouTube IFrame Player API loader -----

export interface YtPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  setVolume: (volume: number) => void;
  mute: () => void;
  unMute: () => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement | string,
        opts: {
          videoId: string;
          width?: string | number;
          height?: string | number;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (e: { target: YtPlayerInstance }) => void;
            onStateChange?: (e: { data: number; target: YtPlayerInstance }) => void;
            onError?: (e: { data: number }) => void;
          };
        },
      ) => YtPlayerInstance;
      PlayerState?: {
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
        BUFFERING: number;
        CUED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<NonNullable<Window['YT']>> | null = null;

export function loadYouTubeIframeApi(): Promise<NonNullable<Window['YT']>> {
  if (window.YT && window.YT.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevReady?.();
      if (window.YT) resolve(window.YT);
      else reject(new Error('YouTube IFrame API indisponível.'));
    };

    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        ytApiPromise = null;
        reject(new Error('Falha ao carregar o player oficial do YouTube.'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}
