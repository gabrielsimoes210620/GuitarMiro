import type {
  Difficulty,
  MidiNoteEvent,
  NoteEvent,
  SectionMarker,
} from '../types/game';

export interface CloneHeroIniMeta {
  name?: string;
  artist?: string;
  genre?: string;
  charter?: string;
  delayMs?: number;
  songLengthMs?: number;
}

export interface ParsedCloneHeroChart {
  title: string;
  artist: string;
  genre: string;
  charter: string;
  bpm: number;
  durationSec: number;
  offsetMs: number;
  resolution: number;
  musicStream?: string;
  charts: Record<Difficulty, { notes: NoteEvent[]; sections: SectionMarker[] }>;
  availableDifficulties: Difficulty[];
  noteCounts: Record<Difficulty, number>;
}

export interface CloneHeroFileBundle {
  chartFile: File | null;
  iniFile: File | null;
  audioFile: File | null;
  extraAudioFiles: File[];
}

const SECTION_TO_DIFF: Record<string, Difficulty> = {
  EasySingle: 'easy',
  MediumSingle: 'medium',
  HardSingle: 'hard',
  ExpertSingle: 'expert',
};

const AUDIO_EXT_RE = /\.(ogg|mp3|wav|opus|m4a|flac)$/i;

/**
 * Decodes text buffers tolerating UTF-8 BOM and Latin-1 / Windows-1252 Clone Hero files.
 */
export async function readTextFlexible(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return utf8.replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(buf).replace(/^\uFEFF/, '');
  }
}

/**
 * Auto-detects .chart, song.ini, and primary audio track from a multi-file selection or folder drop.
 */
export function selectCloneHeroFiles(input: FileList | File[]): CloneHeroFileBundle {
  const files = Array.from(input);
  let chartFile: File | null = null;
  let iniFile: File | null = null;
  const audioCandidates: File[] = [];

  for (const f of files) {
    const lower = f.name.toLowerCase();
    if (!chartFile && lower.endsWith('.chart')) {
      chartFile = f;
    } else if (!iniFile && (lower === 'song.ini' || lower.endsWith('.ini'))) {
      iniFile = f;
    } else if (AUDIO_EXT_RE.test(lower)) {
      audioCandidates.push(f);
    }
  }

  // Prioritize full mix (song.*), then guitar stem (guitar.*), then first remaining audio file
  const rankAudio = (f: File): number => {
    const base = f.name.toLowerCase().replace(AUDIO_EXT_RE, '');
    if (base === 'song' || base === 'audio' || base === 'mix') return 0;
    if (base === 'guitar') return 1;
    if (base === 'rhythm' || base === 'backing') return 2;
    if (base === 'preview') return 99;
    return 10;
  };

  audioCandidates.sort((a, b) => rankAudio(a) - rankAudio(b));
  const nonPreview = audioCandidates.filter((f) => rankAudio(f) < 90);
  const audioFile = nonPreview[0] || audioCandidates[0] || null;

  return {
    chartFile,
    iniFile,
    audioFile,
    extraAudioFiles: audioCandidates.filter((f) => f !== audioFile),
  };
}

/**
 * Parses a standard Clone Hero / Guitar Hero song.ini file.
 */
export function parseSongIni(rawText: string): CloneHeroIniMeta {
  const meta: CloneHeroIniMeta = {};
  const lines = rawText.replace(/\r\n?/g, '\n').split('\n');

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('#') || trimmed.startsWith('[')) {
      continue;
    }
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim().toLowerCase();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!val) continue;

    if (key === 'name') meta.name = val;
    else if (key === 'artist') meta.artist = val;
    else if (key === 'genre') meta.genre = val;
    else if (key === 'charter' || key === 'frets') meta.charter = val;
    else if (key === 'delay') {
      const n = Number(val);
      if (Number.isFinite(n)) meta.delayMs = Math.round(n);
    } else if (key === 'song_length') {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) meta.songLengthMs = Math.round(n);
    }
  }

  return meta;
}

interface TempoPoint {
  tick: number;
  bpm: number;
  timeMs: number;
}

function stripQuotes(v: string): string {
  return v.trim().replace(/^"(.*)"$/, '$1').trim();
}

function buildTempoMap(rawTempos: Array<{ tick: number; bpm: number }>, resolution: number): TempoPoint[] {
  const sorted = [...rawTempos]
    .filter((t) => Number.isFinite(t.tick) && t.tick >= 0 && Number.isFinite(t.bpm) && t.bpm >= 20 && t.bpm <= 500)
    .sort((a, b) => a.tick - b.tick);

  if (sorted.length === 0 || sorted[0].tick > 0) {
    sorted.unshift({ tick: 0, bpm: sorted[0]?.bpm || 120 });
  }

  // Keep only the latest tempo change per identical tick
  const deduped: Array<{ tick: number; bpm: number }> = [];
  for (const t of sorted) {
    const last = deduped[deduped.length - 1];
    if (last && last.tick === t.tick) {
      last.bpm = t.bpm;
    } else {
      deduped.push({ tick: t.tick, bpm: t.bpm });
    }
  }

  const map: TempoPoint[] = [];
  let accumMs = 0;
  for (let i = 0; i < deduped.length; i += 1) {
    const cur = deduped[i];
    if (i > 0) {
      const prev = deduped[i - 1];
      const deltaTicks = cur.tick - prev.tick;
      accumMs += (deltaTicks / resolution) * (60000 / prev.bpm);
    }
    map.push({ tick: cur.tick, bpm: cur.bpm, timeMs: accumMs });
  }
  return map;
}

function tickToMs(tick: number, tempoMap: TempoPoint[], resolution: number): number {
  let idx = 0;
  for (let i = tempoMap.length - 1; i >= 0; i -= 1) {
    if (tempoMap[i].tick <= tick) {
      idx = i;
      break;
    }
  }
  const base = tempoMap[idx];
  return base.timeMs + ((tick - base.tick) / resolution) * (60000 / base.bpm);
}

/**
 * Parses a standard Clone Hero / Feedback .chart file with full SyncTrack tempo integration,
 * Events section markers, Star Power phrases, forced HOPO/taps, chords, and sustains.
 */
export function parseCloneHeroChart(chartText: string, iniMeta?: CloneHeroIniMeta): ParsedCloneHeroChart {
  const lines = chartText.replace(/\r\n?/g, '\n').split('\n');
  let currentSection = '';

  const songProps: Record<string, string> = {};
  const rawTempos: Array<{ tick: number; bpm: number }> = [];
  const rawEvents: Array<{ tick: number; label: string }> = [];

  const rawNotes: Record<Difficulty, Array<{ tick: number; lane: number; length: number }>> = {
    easy: [],
    medium: [],
    hard: [],
    expert: [],
  };
  const rawForcedHopo: Record<Difficulty, Set<number>> = {
    easy: new Set(),
    medium: new Set(),
    hard: new Set(),
    expert: new Set(),
  };
  const rawTaps: Record<Difficulty, Set<number>> = {
    easy: new Set(),
    medium: new Set(),
    hard: new Set(),
    expert: new Set(),
  };
  const rawStarPower: Record<Difficulty, Array<{ startTick: number; endTick: number }>> = {
    easy: [],
    medium: [],
    hard: [],
    expert: [],
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === '{' || line === '}') continue;

    const secMatch = /^\[([A-Za-z0-9_]+)\]$/.exec(line);
    if (secMatch) {
      currentSection = secMatch[1];
      continue;
    }

    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const lhs = line.slice(0, eqIdx).trim();
    const rhs = line.slice(eqIdx + 1).trim();

    if (currentSection === 'Song') {
      songProps[lhs] = stripQuotes(rhs);
      continue;
    }

    const tick = Number(lhs);
    if (!Number.isFinite(tick) || tick < 0) continue;

    if (currentSection === 'SyncTrack') {
      const m = /^B\s+(\d+)$/.exec(rhs);
      if (m) {
        rawTempos.push({ tick, bpm: Number(m[1]) / 1000 });
      }
      continue;
    }

    if (currentSection === 'Events') {
      const m = /^E\s+"?section\s+([^"]+)"?$/i.exec(rhs);
      if (m) {
        rawEvents.push({ tick, label: m[1].trim() });
      }
      continue;
    }

    const diff = SECTION_TO_DIFF[currentSection];
    if (!diff) continue;

    const noteMatch = /^N\s+(\d+)\s+(\d+)$/.exec(rhs);
    if (noteMatch) {
      const code = Number(noteMatch[1]);
      const length = Number(noteMatch[2]);
      if (code >= 0 && code <= 4) {
        rawNotes[diff].push({ tick, lane: code, length });
      } else if (code === 5) {
        rawForcedHopo[diff].add(tick);
      } else if (code === 6) {
        rawTaps[diff].add(tick);
      }
      continue;
    }

    const spMatch = /^S\s+2\s+(\d+)$/.exec(rhs);
    if (spMatch) {
      const len = Number(spMatch[1]);
      rawStarPower[diff].push({ startTick: tick, endTick: tick + Math.max(1, len) });
    }
  }

  const parsedRes = Number(songProps.Resolution);
  const resolution = Number.isFinite(parsedRes) && parsedRes >= 48 && parsedRes <= 1920 ? parsedRes : 192;
  const tempoMap = buildTempoMap(rawTempos, resolution);

  // Compute dominant BPM (first tempo or weighted average)
  const primaryBpm = Math.max(40, Math.min(320, Math.round(tempoMap[0]?.bpm || 120)));

  // Offset: song.ini delay (ms) takes precedence when provided, else [Song].Offset (seconds)
  const chartOffsetSec = Number(songProps.Offset);
  const offsetMs =
    typeof iniMeta?.delayMs === 'number'
      ? iniMeta.delayMs
      : Number.isFinite(chartOffsetSec)
        ? Math.round(chartOffsetSec * 1000)
        : 0;

  const hopoThresholdTicks = Math.floor(resolution / 3) + 1;
  const builtCharts: Record<Difficulty, { notes: NoteEvent[]; sections: SectionMarker[] }> = {
    easy: { notes: [], sections: [] },
    medium: { notes: [], sections: [] },
    hard: { notes: [], sections: [] },
    expert: { notes: [], sections: [] },
  };
  const noteCounts: Record<Difficulty, number> = {
    easy: 0,
    medium: 0,
    hard: 0,
    expert: 0,
  };
  const availableDifficulties: Difficulty[] = [];
  let maxTimeMs = 0;

  for (const diff of ['easy', 'medium', 'hard', 'expert'] as Difficulty[]) {
    const entries = rawNotes[diff];
    if (entries.length === 0) continue;

    // Sort by tick then lane and deduplicate identical (tick, lane)
    entries.sort((a, b) => (a.tick === b.tick ? a.lane - b.lane : a.tick - b.tick));
    const unique: Array<{ tick: number; lane: number; length: number }> = [];
    for (const item of entries) {
      const prev = unique[unique.length - 1];
      if (!prev || prev.tick !== item.tick || prev.lane !== item.lane) {
        unique.push(item);
      }
    }

    // Group by tick to detect chords accurately for HOPO logic
    const tickCounts = new Map<number, number>();
    const tickFirstLane = new Map<number, number>();
    for (const item of unique) {
      tickCounts.set(item.tick, (tickCounts.get(item.tick) || 0) + 1);
      if (!tickFirstLane.has(item.tick)) tickFirstLane.set(item.tick, item.lane);
    }

    const spPhrases = rawStarPower[diff];
    const isStarPowerTick = (t: number) =>
      spPhrases.some((p) => t >= p.startTick && t < p.endTick);

    let prevTick = -999999;
    let prevSingleLane = -1;
    let lastTickSeen = -1;

    const notes: NoteEvent[] = unique.map((item, idx) => {
      const countAtTick = tickCounts.get(item.tick) || 1;
      const isChord = countAtTick > 1;
      const startMs = Math.max(0, Math.round(tickToMs(item.tick, tempoMap, resolution) + offsetMs));
      const endMs =
        item.length > Math.floor(resolution / 4)
          ? Math.max(startMs, Math.round(tickToMs(item.tick + item.length, tempoMap, resolution) + offsetMs))
          : startMs;
      const durationMs = Math.min(8000, Math.max(0, endMs - startMs));

      if (endMs > maxTimeMs) maxTimeMs = endMs;

      const delta = item.tick - prevTick;
      const naturalHopo =
        !isChord &&
        prevTick >= 0 &&
        delta > 0 &&
        delta <= hopoThresholdTicks &&
        item.lane !== prevSingleLane;

      const forcedFlip = rawForcedHopo[diff].has(item.tick);
      const isTap = rawTaps[diff].has(item.tick);
      const isHopo = isTap || (forcedFlip ? !naturalHopo : naturalHopo);

      if (item.tick !== lastTickSeen) {
        prevTick = item.tick;
        prevSingleLane = isChord ? -1 : item.lane;
        lastTickSeen = item.tick;
      }

      return {
        id: `ch-${diff[0]}-${idx}`,
        timeMs: startMs,
        lane: item.lane as 0 | 1 | 2 | 3 | 4,
        durationMs,
        isHopo,
        isStarPower: isStarPowerTick(item.tick),
      };
    });

    builtCharts[diff].notes = notes;
    noteCounts[diff] = notes.length;
    availableDifficulties.push(diff);
  }

  if (availableDifficulties.length === 0) {
    throw new Error('Este arquivo .chart não contém notas de guitarra suportadas (Easy/Medium/Hard/ExpertSingle).');
  }

  // Fallback: clone highest available difficulty if any lower tier is missing so UI selectors stay valid
  const fallbackDiff = availableDifficulties[availableDifficulties.length - 1];
  const durationSec = Math.max(
    10,
    Math.min(
      900,
      Math.ceil(
        Math.max(
          iniMeta?.songLengthMs || 0,
          maxTimeMs + 2500,
        ) / 1000,
      ),
    ),
  );

  // Build section markers from [Events]
  const sortedEvents = [...rawEvents].sort((a, b) => a.tick - b.tick);
  const sections: SectionMarker[] = [];
  for (let i = 0; i < sortedEvents.length; i += 1) {
    const startMs = Math.max(0, Math.round(tickToMs(sortedEvents[i].tick, tempoMap, resolution) + offsetMs));
    const endMs =
      i + 1 < sortedEvents.length
        ? Math.max(startMs + 500, Math.round(tickToMs(sortedEvents[i + 1].tick, tempoMap, resolution) + offsetMs))
        : durationSec * 1000;
    sections.push({
      name: sortedEvents[i].label.replace(/_/g, ' ').slice(0, 48),
      startMs,
      endMs,
    });
  }

  for (const diff of availableDifficulties) {
    builtCharts[diff].sections = sections.slice(0, 64);
  }

  // Keep empty missing difficulties out of availableDifficulties, but fill chart fallback for safety
  for (const diff of ['easy', 'medium', 'hard', 'expert'] as Difficulty[]) {
    if (builtCharts[diff].notes.length === 0) {
      builtCharts[diff] = {
        notes: builtCharts[fallbackDiff].notes.map((n, i) => ({ ...n, id: `ch-fb-${diff[0]}-${i}` })),
        sections: builtCharts[fallbackDiff].sections,
      };
    }
  }

  return {
    title: (iniMeta?.name || songProps.Name || 'Faixa Clone Hero').slice(0, 120),
    artist: (iniMeta?.artist || songProps.Artist || 'Comunidade Clone Hero').slice(0, 100),
    genre: (iniMeta?.genre || songProps.Genre || 'Rock').slice(0, 40),
    charter: (iniMeta?.charter || songProps.Charter || '').slice(0, 64),
    bpm: primaryBpm,
    durationSec,
    offsetMs,
    resolution,
    musicStream: songProps.MusicStream || undefined,
    charts: builtCharts,
    availableDifficulties,
    noteCounts,
  };
}

/**
 * Generates a playable synthesized guitar/bass/drums backing MIDI sequence directly from
 * any chart's notes and BPM. Used for YouTube "Som do Jogo" mode (routed through setSinkId!)
 * and for Clone Hero charts imported without an attached audio file.
 */
export function synthesizeBackingFromNotes(
  notes: NoteEvent[],
  bpm: number,
  durationSec: number,
): MidiNoteEvent[] {
  const safeBpm = Math.max(50, Math.min(280, bpm || 120));
  const beatMs = 60000 / safeBpm;
  const totalMs = Math.max(5000, durationSec * 1000);
  const backing: MidiNoteEvent[] = [];

  // Power-chord pentatonic rock pitches mapped to lanes 0..4 (E3, G3, A3, B3, D4)
  const lanePitches = [52, 55, 57, 59, 62];
  const bassPitches = [40, 43, 45, 47, 50];

  // Drum groove + bass anchor across the song duration
  const stepMs = beatMs / 2;
  const totalSteps = Math.floor(totalMs / stepMs);
  for (let s = 0; s < totalSteps; s += 1) {
    const t = Math.round(s * stepMs);
    const beatInBar = s % 8;
    if (beatInBar === 0 || beatInBar === 4) {
      backing.push({ pitch: 36, velocity: 108, startMs: t, durationMs: 110, channel: 9, trackIndex: 2 });
    }
    if (beatInBar === 2 || beatInBar === 6) {
      backing.push({ pitch: 38, velocity: 100, startMs: t, durationMs: 100, channel: 9, trackIndex: 2 });
    }
    backing.push({
      pitch: beatInBar === 0 && s % 32 === 0 ? 49 : 42,
      velocity: beatInBar % 2 === 0 ? 78 : 54,
      startMs: t,
      durationMs: 65,
      channel: 9,
      trackIndex: 2,
    });
  }

  // Synthesize distorted guitar + bass directly aligned to every chart note
  let lastBassTime = -999;
  for (let i = 0; i < notes.length; i += 1) {
    const n = notes[i];
    const pitch = lanePitches[n.lane] ?? 55;
    const dur = Math.max(110, Math.min(900, (n.durationMs || 0) + 120));
    backing.push({
      pitch,
      velocity: n.isStarPower ? 116 : 98,
      startMs: Math.round(n.timeMs),
      durationMs: Math.round(dur),
      channel: 0,
      trackIndex: 0,
    });

    // Add fifth harmonic on non-HOPO accents for fuller rock tone
    if (!n.isHopo) {
      backing.push({
        pitch: pitch + 7,
        velocity: 82,
        startMs: Math.round(n.timeMs),
        durationMs: Math.round(Math.min(dur, 380)),
        channel: 0,
        trackIndex: 0,
      });
    }

    if (n.timeMs - lastBassTime >= beatMs * 0.9) {
      lastBassTime = n.timeMs;
      backing.push({
        pitch: bassPitches[n.lane] ?? 40,
        velocity: 96,
        startMs: Math.round(n.timeMs),
        durationMs: Math.round(beatMs * 0.8),
        channel: 1,
        trackIndex: 1,
      });
    }
  }

  backing.sort((a, b) => a.startMs - b.startMs);
  return backing;
}
