import type {
  Difficulty,
  MidiNoteEvent,
  NoteEvent,
  SectionMarker,
  SongChartData,
  SongMeta,
} from '../types/game';
import { COVER_HEAVY_URL, COVER_TUBE_URL } from '../types/game';
import { generateChartFromMidi } from './chartGenerator';

interface RiffPattern {
  title: string;
  id: string;
  artist: string;
  genre: string;
  bpm: number;
  bars: number;
  coverUrl: string;
  riffPitches: number[];
  soloPitches: number[];
  bassRoot: number;
}

const BUILTIN_PATTERNS: RiffPattern[] = [
  {
    id: 'builtin-iron-horizon',
    title: 'Iron Horizon',
    artist: 'RiffForge Originals',
    genre: 'Hard Rock',
    bpm: 128,
    bars: 24,
    coverUrl: COVER_HEAVY_URL,
    riffPitches: [52, 52, 55, 57, 52, 52, 59, 57, 55, 52, 55, 57, 59, 60, 59, 55],
    soloPitches: [64, 67, 69, 71, 74, 71, 69, 67, 72, 74, 76, 74, 71, 69, 67, 64],
    bassRoot: 40,
  },
  {
    id: 'builtin-valvula-em-brasa',
    title: 'Válvula em Brasa',
    artist: 'Estúdio Paulista',
    genre: 'Classic Rock',
    bpm: 114,
    bars: 20,
    coverUrl: COVER_TUBE_URL,
    riffPitches: [57, 60, 62, 60, 57, 55, 57, 62, 64, 62, 60, 57, 55, 57, 60, 64],
    soloPitches: [69, 72, 74, 76, 79, 76, 74, 72, 69, 72, 74, 76, 74, 72, 69, 67],
    bassRoot: 45,
  },
  {
    id: 'builtin-tempestade-de-aco',
    title: 'Tempestade de Aço',
    artist: 'Mesa Negra',
    genre: 'Heavy Metal',
    bpm: 152,
    bars: 28,
    coverUrl: COVER_HEAVY_URL,
    riffPitches: [48, 48, 48, 51, 48, 48, 53, 55, 48, 48, 51, 53, 55, 58, 55, 53],
    soloPitches: [67, 70, 72, 75, 79, 75, 72, 70, 74, 77, 79, 82, 79, 77, 75, 72],
    bassRoot: 36,
  },
  {
    id: 'builtin-meia-noite-no-amp',
    title: 'Meia-Noite no Amplificador',
    artist: 'Sexta Corda',
    genre: 'Blues Rock',
    bpm: 98,
    bars: 18,
    coverUrl: COVER_TUBE_URL,
    riffPitches: [50, 53, 55, 56, 55, 53, 50, 48, 50, 55, 57, 55, 53, 50, 53, 55],
    soloPitches: [62, 65, 67, 68, 69, 67, 65, 62, 65, 67, 69, 72, 69, 67, 65, 62],
    bassRoot: 38,
  },
  {
    id: 'builtin-motor-de-trovao',
    title: 'Motor de Trovão',
    artist: 'Corpo Fechado',
    genre: 'Thrash Metal',
    bpm: 176,
    bars: 30,
    coverUrl: COVER_HEAVY_URL,
    riffPitches: [40, 40, 40, 41, 40, 40, 43, 40, 40, 40, 45, 43, 41, 40, 47, 45],
    soloPitches: [64, 67, 70, 72, 75, 76, 75, 72, 70, 72, 76, 79, 76, 74, 71, 67],
    bassRoot: 28,
  },
  {
    id: 'builtin-furia-no-subsolo',
    title: 'Fúria no Subsolo',
    artist: 'Rua Sem Saída',
    genre: 'Punk Rock',
    bpm: 164,
    bars: 26,
    coverUrl: COVER_TUBE_URL,
    riffPitches: [55, 55, 55, 60, 60, 60, 57, 57, 53, 53, 53, 55, 57, 55, 53, 52],
    soloPitches: [67, 69, 72, 74, 72, 69, 67, 65, 69, 72, 76, 74, 72, 69, 67, 64],
    bassRoot: 43,
  },
  {
    id: 'builtin-deserto-de-chumbo',
    title: 'Deserto de Chumbo',
    artist: 'Fuzz do Cerrado',
    genre: 'Stoner Rock',
    bpm: 92,
    bars: 18,
    coverUrl: COVER_TUBE_URL,
    riffPitches: [46, 46, 49, 46, 51, 49, 46, 44, 46, 49, 53, 51, 49, 46, 49, 51],
    soloPitches: [58, 61, 63, 65, 63, 61, 58, 56, 61, 63, 66, 65, 63, 61, 58, 56],
    bassRoot: 34,
  },
  {
    id: 'builtin-chuva-de-microfonia',
    title: 'Chuva de Microfonia',
    artist: 'Garagem 94',
    genre: 'Grunge',
    bpm: 118,
    bars: 22,
    coverUrl: COVER_TUBE_URL,
    riffPitches: [52, 55, 52, 50, 48, 50, 52, 55, 57, 55, 52, 50, 48, 47, 50, 52],
    soloPitches: [64, 67, 65, 64, 60, 62, 64, 67, 69, 71, 69, 67, 64, 62, 60, 64],
    bassRoot: 40,
  },
  {
    id: 'builtin-coroa-do-sol-negro',
    title: 'Coroa do Sol Negro',
    artist: 'Alvorada Férrea',
    genre: 'Power Metal',
    bpm: 168,
    bars: 30,
    coverUrl: COVER_HEAVY_URL,
    riffPitches: [50, 53, 57, 58, 57, 53, 50, 55, 57, 60, 62, 60, 57, 55, 53, 50],
    soloPitches: [69, 72, 74, 77, 79, 81, 79, 77, 74, 77, 79, 82, 81, 77, 74, 72],
    bassRoot: 38,
  },
  {
    id: 'builtin-velocidade-maxima',
    title: 'Velocidade Máxima',
    artist: 'RiffForge Originals',
    genre: 'Shred Instrumental',
    bpm: 156,
    bars: 28,
    coverUrl: COVER_HEAVY_URL,
    riffPitches: [57, 59, 60, 62, 64, 62, 60, 59, 55, 57, 59, 60, 62, 60, 59, 57],
    soloPitches: [69, 71, 72, 74, 76, 77, 79, 81, 79, 77, 76, 74, 72, 71, 69, 67],
    bassRoot: 45,
  },
];

function synthesizeTrackData(p: RiffPattern): {
  meta: SongMeta;
  backingNotes: MidiNoteEvent[];
  charts: Record<Difficulty, SongChartData>;
} {
  const beatMs = 60000 / p.bpm;
  const barMs = beatMs * 4;
  const leadInMs = 1500;
  const backingNotes: MidiNoteEvent[] = [];
  const leadMidi: MidiNoteEvent[] = [];

  for (let bar = 0; bar < p.bars; bar += 1) {
    const barStart = leadInMs + bar * barMs;
    const isIntro = bar < 4;
    const isChorus = (bar >= 8 && bar < 12) || (bar >= 18 && bar < 22);
    const isSolo = bar >= 12 && bar < 18;
    const chordShift = bar % 4 === 2 ? 5 : bar % 4 === 3 ? 7 : 0;

    // Drums: Kick (36), Snare (38), Hi-Hat (42) / Crash (49)
    for (let step = 0; step < 8; step += 1) {
      const t = barStart + step * (beatMs / 2);
      if (step === 0 || step === 4 || (isChorus && step === 6)) {
        backingNotes.push({ pitch: 36, velocity: 118, startMs: t, durationMs: 120, channel: 9, trackIndex: 2 });
      }
      if (step === 2 || step === 6) {
        backingNotes.push({ pitch: 38, velocity: 110, startMs: t, durationMs: 110, channel: 9, trackIndex: 2 });
      }
      backingNotes.push({
        pitch: step === 0 && (bar % 4 === 0) ? 49 : 42,
        velocity: step % 2 === 0 ? 92 : 68,
        startMs: t,
        durationMs: 70,
        channel: 9,
        trackIndex: 2,
      });
    }

    // Bass groove
    for (let b = 0; b < 4; b += 1) {
      backingNotes.push({
        pitch: p.bassRoot + chordShift,
        velocity: 105,
        startMs: barStart + b * beatMs,
        durationMs: beatMs * 0.85,
        channel: 1,
        trackIndex: 1,
      });
    }

    // Guitar lead / riff
    const pattern = isSolo ? p.soloPitches : p.riffPitches;
    const stepsPerBar = isSolo ? 8 : isIntro ? 4 : isChorus ? 6 : 4;
    for (let s = 0; s < stepsPerBar; s += 1) {
      const stepTime = barStart + s * (barMs / stepsPerBar);
      const rawPitch = pattern[(bar * stepsPerBar + s) % pattern.length] + chordShift;
      const dur = isSolo ? (barMs / stepsPerBar) * 0.72 : (barMs / stepsPerBar) * 0.88;
      const ev: MidiNoteEvent = {
        pitch: rawPitch,
        velocity: isChorus || isSolo ? 116 : 98,
        startMs: Math.round(stepTime),
        durationMs: Math.round(dur),
        channel: 0,
        trackIndex: 0,
      };
      leadMidi.push(ev);
      backingNotes.push(ev);

      // Power chord fifth in chorus / heavy bars
      if (isChorus && s % 2 === 0) {
        const fifth: MidiNoteEvent = {
          pitch: rawPitch + 7,
          velocity: 108,
          startMs: Math.round(stepTime),
          durationMs: Math.round(dur),
          channel: 0,
          trackIndex: 0,
        };
        leadMidi.push(fifth);
        backingNotes.push(fifth);
      }
    }
  }

  const totalDurationSec = Math.ceil((leadInMs + p.bars * barMs + 1800) / 1000);
  const totalMs = totalDurationSec * 1000;

  const sections: SectionMarker[] = [
    { name: 'Intro', startMs: 0, endMs: Math.round(leadInMs + 4 * barMs), energy: 4, pattern: 'riff' },
    { name: 'Verso', startMs: Math.round(leadInMs + 4 * barMs), endMs: Math.round(leadInMs + 8 * barMs), energy: 6, pattern: 'riff' },
    { name: 'Refrão', startMs: Math.round(leadInMs + 8 * barMs), endMs: Math.round(leadInMs + 12 * barMs), energy: 8, pattern: 'chords' },
    { name: 'Solo de Guitarra', startMs: Math.round(leadInMs + 12 * barMs), endMs: Math.round(leadInMs + 18 * barMs), energy: 10, pattern: 'solo' },
    { name: 'Final Épico', startMs: Math.round(leadInMs + 18 * barMs), endMs: totalMs, energy: 9, pattern: 'chords' },
  ];

  const plan = {
    genre: p.genre,
    difficultyRating: p.bpm >= 145 ? 8 : p.bpm >= 125 ? 6 : 4,
    summary: `Arranjo original ${p.genre}`,
    laneBias: 'balanced' as const,
    hopoSensitivity: 0.58,
    sections: sections.map((s) => ({
      name: s.name,
      startMs: Math.max(0, s.startMs - leadInMs),
      endMs: Math.max(0, s.endMs - leadInMs),
      energy: s.energy || 6,
      pattern: (s.pattern || 'riff') as 'riff' | 'chords' | 'lead' | 'arpeggio' | 'gallop' | 'breakdown' | 'solo',
      chordAllowance: s.pattern === 'chords' ? 0.85 : s.pattern === 'solo' ? 0.1 : 0.4,
      starPower: s.name === 'Refrão' || s.name === 'Solo de Guitarra',
    })),
  };

  const shiftedLead = leadMidi.map((n) => ({ ...n, startMs: n.startMs - leadInMs }));
  const buildDiff = (diff: Difficulty): SongChartData => {
    const gen = generateChartFromMidi(shiftedLead, diff, p.bpm, plan, leadInMs);
    return {
      songId: p.id,
      difficulty: diff,
      audioSyncOffsetMs: 0,
      notes: gen.notes as NoteEvent[],
      sections: gen.sections,
      backingNotes,
    };
  };

  return {
    meta: {
      id: p.id,
      title: p.title,
      artist: p.artist,
      genre: p.genre,
      bpm: p.bpm,
      durationSec: totalDurationSec,
      difficulties: ['easy', 'medium', 'hard', 'expert'],
      source: 'official',
      ownerUid: 'riffforge-official',
      ownerName: 'RiffForge',
      playCount: 0,
      searchTitle: `${p.title} ${p.artist} ${p.genre}`.toLowerCase(),
      coverUrl: p.coverUrl,
      isBuiltIn: true,
    },
    backingNotes,
    charts: {
      easy: buildDiff('easy'),
      medium: buildDiff('medium'),
      hard: buildDiff('hard'),
      expert: buildDiff('expert'),
    },
  };
}

let cachedBuiltIns: ReturnType<typeof synthesizeTrackData>[] | null = null;

function getCache() {
  if (!cachedBuiltIns) {
    cachedBuiltIns = BUILTIN_PATTERNS.map(synthesizeTrackData);
  }
  return cachedBuiltIns;
}

export function getBuiltInSongs(): SongMeta[] {
  return getCache().map((c) => c.meta);
}

export function getBuiltInChart(songId: string, difficulty: Difficulty): SongChartData | null {
  const found = getCache().find((c) => c.meta.id === songId);
  if (!found) return null;
  return found.charts[difficulty];
}

export function getBuiltInBackingNotes(songId: string): MidiNoteEvent[] {
  const normalized = songId.startsWith('official-') ? songId.replace(/^official-/, 'builtin-') : songId;
  const found = getCache().find((c) => c.meta.id === normalized);
  return found ? found.backingNotes : [];
}
