import type { ChartAiPlan, Difficulty, MidiNoteEvent, NoteEvent, SectionMarker } from '../types/game';

interface DifficultyRules {
  maxLanes: number;
  minGapMs: number;
  allowChords: boolean;
  maxChordSize: number;
  allowHopo: boolean;
  skipFactor: number;
}

const DIFF_RULES: Record<Difficulty, DifficultyRules> = {
  easy: {
    maxLanes: 3,
    minGapMs: 420,
    allowChords: false,
    maxChordSize: 1,
    allowHopo: false,
    skipFactor: 0.48,
  },
  medium: {
    maxLanes: 4,
    minGapMs: 250,
    allowChords: true,
    maxChordSize: 2,
    allowHopo: false,
    skipFactor: 0.72,
  },
  hard: {
    maxLanes: 5,
    minGapMs: 145,
    allowChords: true,
    maxChordSize: 2,
    allowHopo: true,
    skipFactor: 0.9,
  },
  expert: {
    maxLanes: 5,
    minGapMs: 85,
    allowChords: true,
    maxChordSize: 3,
    allowHopo: true,
    skipFactor: 1.0,
  },
};

function findSectionForTime(timeMs: number, plan?: ChartAiPlan): ChartAiPlan['sections'][number] | undefined {
  if (!plan || !plan.sections.length) return undefined;
  return plan.sections.find((s) => timeMs >= s.startMs && timeMs <= s.endMs) || plan.sections[plan.sections.length - 1];
}

function mapPitchToLane(
  pitch: number,
  minPitch: number,
  maxPitch: number,
  maxLanes: number,
  prevLane: number | null,
  prevPitch: number | null,
  laneBias: string,
): 0 | 1 | 2 | 3 | 4 {
  const span = Math.max(12, maxPitch - minPitch);
  let norm = (pitch - minPitch) / span;
  if (laneBias === 'low') norm *= 0.85;
  else if (laneBias === 'high') norm = Math.min(1, norm * 1.15 + 0.08);
  else if (laneBias === 'wide') norm = Math.max(0, Math.min(1, (norm - 0.5) * 1.25 + 0.5));

  let lane = Math.round(norm * (maxLanes - 1));

  // Preserve melodic movement for repeated intervals
  if (prevLane !== null && prevPitch !== null && pitch !== prevPitch && lane === prevLane) {
    if (pitch > prevPitch && lane < maxLanes - 1) lane += 1;
    else if (pitch < prevPitch && lane > 0) lane -= 1;
  }

  return Math.max(0, Math.min(maxLanes - 1, lane)) as 0 | 1 | 2 | 3 | 4;
}

export function generateChartFromMidi(
  sourceNotes: MidiNoteEvent[],
  difficulty: Difficulty,
  bpm: number,
  plan?: ChartAiPlan,
  audioLeadInMs = 1500,
): { notes: NoteEvent[]; sections: SectionMarker[] } {
  const rules = DIFF_RULES[difficulty];
  const sorted = [...sourceNotes].sort((a, b) => a.startMs - b.startMs || a.pitch - b.pitch);
  if (sorted.length === 0) {
    return { notes: [], sections: [] };
  }

  let minPitch = 127;
  let maxPitch = 0;
  for (const n of sorted) {
    if (n.pitch < minPitch) minPitch = n.pitch;
    if (n.pitch > maxPitch) maxPitch = n.pitch;
  }

  // Group simultaneous MIDI events into time clusters (within 35ms)
  const clusters: { timeMs: number; notes: MidiNoteEvent[] }[] = [];
  for (const n of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(n.startMs - last.timeMs) <= 35) {
      last.notes.push(n);
    } else {
      clusters.push({ timeMs: n.startMs, notes: [n] });
    }
  }

  const beatMs = 60000 / Math.max(40, bpm);
  const hopoThresholdMs = beatMs * (plan?.hopoSensitivity ?? 0.56);
  const laneBias = plan?.laneBias || 'balanced';
  const resultNotes: NoteEvent[] = [];
  let lastTimeMs = -9999;
  let prevLane: number | null = null;
  let prevPitch: number | null = null;
  let noteSeq = 1;
  let keptCount = 0;

  for (let i = 0; i < clusters.length; i += 1) {
    const cluster = clusters[i];
    const sec = findSectionForTime(cluster.timeMs, plan);
    const minGap = sec && sec.pattern === 'solo' && difficulty === 'expert' ? Math.max(70, rules.minGapMs * 0.85) : rules.minGapMs;

    if (cluster.timeMs - lastTimeMs < minGap) continue;

    // Gentle density thinning on lower difficulties while preserving strong beats
    const energyBoost = sec ? sec.energy / 10 : 0.7;
    if (rules.skipFactor < 1) {
      const beatPhase = (cluster.timeMs % beatMs) / beatMs;
      const onBeat = beatPhase < 0.14 || beatPhase > 0.86;
      const keepThreshold = onBeat ? 1.0 : rules.skipFactor * (0.75 + energyBoost * 0.35);
      if (!onBeat && ((i * 37) % 100) / 100 > keepThreshold) continue;
    }

    const sortedCluster = [...cluster.notes].sort((a, b) => a.pitch - b.pitch);
    const leadNote = sortedCluster[sortedCluster.length - 1];
    const primaryLane = mapPitchToLane(
      leadNote.pitch,
      minPitch,
      maxPitch,
      rules.maxLanes,
      prevLane,
      prevPitch,
      laneBias,
    );

    const chordAllowedByPlan = sec ? sec.chordAllowance : 0.4;
    const isChord =
      rules.allowChords &&
      sortedCluster.length >= 2 &&
      chordAllowedByPlan >= 0.25 &&
      (difficulty === 'expert' || (cluster.timeMs - lastTimeMs >= beatMs * 0.65));

    const lanesToAdd: (0 | 1 | 2 | 3 | 4)[] = [primaryLane];
    if (isChord) {
      const secondLane = mapPitchToLane(
        sortedCluster[0].pitch,
        minPitch,
        maxPitch,
        rules.maxLanes,
        primaryLane,
        leadNote.pitch,
        laneBias,
      );
      if (secondLane !== primaryLane) lanesToAdd.push(secondLane);
      else if (primaryLane >= 2) lanesToAdd.push((primaryLane - 2) as 0 | 1 | 2 | 3 | 4);
      else lanesToAdd.push(Math.min(rules.maxLanes - 1, primaryLane + 2) as 0 | 1 | 2 | 3 | 4);

      if (rules.maxChordSize >= 3 && sortedCluster.length >= 3 && chordAllowedByPlan >= 0.7 && difficulty === 'expert') {
        const midLane = Math.max(0, Math.min(4, Math.round((lanesToAdd[0] + lanesToAdd[1]) / 2))) as 0 | 1 | 2 | 3 | 4;
        if (!lanesToAdd.includes(midLane)) lanesToAdd.push(midLane);
      }
    }

    const uniqueLanes = Array.from(new Set(lanesToAdd)).sort((a, b) => a - b);
    const nextCluster = clusters.slice(i + 1).find((c) => c.timeMs - cluster.timeMs >= minGap);
    const maxAllowedSustain = nextCluster ? Math.max(0, nextCluster.timeMs - cluster.timeMs - 65) : 1600;
    const rawDuration = leadNote.durationMs;
    const durationMs = rawDuration >= beatMs * 0.75 ? Math.min(rawDuration, maxAllowedSustain, 2400) : 0;

    const isHopo =
      rules.allowHopo &&
      uniqueLanes.length === 1 &&
      prevLane !== null &&
      uniqueLanes[0] !== prevLane &&
      cluster.timeMs - lastTimeMs > 0 &&
      cluster.timeMs - lastTimeMs <= hopoThresholdMs;

    const isStarPower = Boolean(sec?.starPower) || (keptCount > 12 && Math.floor(keptCount / 28) % 2 === 1 && keptCount % 28 < 8);

    const timeMs = Math.round(cluster.timeMs + audioLeadInMs);
    for (const lane of uniqueLanes) {
      resultNotes.push({
        id: `n-${difficulty}-${noteSeq++}`,
        timeMs,
        lane,
        durationMs: Math.round(durationMs >= 160 ? durationMs : 0),
        isHopo,
        isStarPower,
        midiPitch: leadNote.pitch,
      });
    }

    lastTimeMs = cluster.timeMs;
    prevLane = primaryLane;
    prevPitch = leadNote.pitch;
    keptCount += 1;
  }

  // Enforce total note cap (<= 3800) to respect Firestore blueprint bounds
  const cappedNotes = resultNotes.slice(0, 3800);

  const sections: SectionMarker[] = plan?.sections?.length
    ? plan.sections.map((s) => ({
        name: s.name.slice(0, 48),
        startMs: Math.round(s.startMs + audioLeadInMs),
        endMs: Math.round(s.endMs + audioLeadInMs),
        energy: s.energy,
        pattern: s.pattern,
      }))
    : [
        { name: 'Intro', startMs: 0, endMs: Math.round((sorted[sorted.length - 1].startMs + audioLeadInMs) * 0.25) },
        { name: 'Riff Principal', startMs: Math.round((sorted[sorted.length - 1].startMs + audioLeadInMs) * 0.25), endMs: Math.round((sorted[sorted.length - 1].startMs + audioLeadInMs) * 0.65) },
        { name: 'Solo', startMs: Math.round((sorted[sorted.length - 1].startMs + audioLeadInMs) * 0.65), endMs: Math.round(sorted[sorted.length - 1].startMs + audioLeadInMs + 1500) },
      ];

  return { notes: cappedNotes, sections };
}

export function generateAllDifficulties(
  sourceNotes: MidiNoteEvent[],
  bpm: number,
  plan?: ChartAiPlan,
  audioLeadInMs = 1500,
): Record<Difficulty, { notes: NoteEvent[]; sections: SectionMarker[] }> {
  return {
    easy: generateChartFromMidi(sourceNotes, 'easy', bpm, plan, audioLeadInMs),
    medium: generateChartFromMidi(sourceNotes, 'medium', bpm, plan, audioLeadInMs),
    hard: generateChartFromMidi(sourceNotes, 'hard', bpm, plan, audioLeadInMs),
    expert: generateChartFromMidi(sourceNotes, 'expert', bpm, plan, audioLeadInMs),
  };
}
