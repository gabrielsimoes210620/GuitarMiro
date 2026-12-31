import type { ChartAiPlan, Difficulty, NoteEvent, SectionMarker } from '../types/game';

export interface AnalyzedAudioResult {
  bpm: number;
  firstBeatMs: number;
  durationSec: number;
  peakCount: number;
  energySegments: { startMs: number; endMs: number; energy: number; dominantBand: 'low' | 'mid' | 'high' }[];
  onsets: { timeMs: number; strength: number; band: 'low' | 'mid' | 'high'; energy: number }[];
  sections: SectionMarker[];
}

/**
 * Pure client-side Web Audio analyzer (100% unlimited, zero API calls).
 * Computes sub-band onset flux (low/mid/high), estimates BPM via autocorrelation,
 * and groups sections from the real RMS energy curve.
 */
export async function analyzeAudioFile(file: File): Promise<AnalyzedAudioResult> {
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);

    const sampleRate = audioBuffer.sampleRate;
    const durationSec = Math.max(5, Math.min(900, Math.round(audioBuffer.duration)));
    const totalSamples = audioBuffer.length;

    // Mix down to mono Float32Array
    const mono = new Float32Array(totalSamples);
    const chCount = Math.max(1, audioBuffer.numberOfChannels);
    for (let ch = 0; ch < chCount; ch += 1) {
      const data = audioBuffer.getChannelData(ch);
      for (let i = 0; i < totalSamples; i += 1) {
        mono[i] += data[i] / chCount;
      }
    }

    // Simple 3-band separation using lightweight single-pole IIR filters
    const frameSize = 1024;
    const hopSize = 512; // ~11.6ms at 44.1kHz
    const frameCount = Math.max(1, Math.floor((totalSamples - frameSize) / hopSize));
    const frameDurSec = hopSize / sampleRate;

    const alphaLow = Math.min(0.99, (2 * Math.PI * 220) / (sampleRate + 2 * Math.PI * 220));
    const alphaMid = Math.min(0.99, (2 * Math.PI * 1800) / (sampleRate + 2 * Math.PI * 1800));

    let lpLow = 0;
    let lpMid = 0;

    const lowFlux = new Float32Array(frameCount);
    const midFlux = new Float32Array(frameCount);
    const highFlux = new Float32Array(frameCount);
    const totalEnergy = new Float32Array(frameCount);

    let prevLow = 0;
    let prevMid = 0;
    let prevHigh = 0;

    for (let f = 0; f < frameCount; f += 1) {
      const start = f * hopSize;
      let sumLow = 0;
      let sumMid = 0;
      let sumHigh = 0;
      let sumAll = 0;

      for (let i = 0; i < frameSize; i += 2) {
        const s = mono[start + i] || 0;
        lpLow += alphaLow * (s - lpLow);
        lpMid += alphaMid * (s - lpMid);

        const bandLow = lpLow;
        const bandMid = lpMid - lpLow;
        const bandHigh = s - lpMid;

        sumLow += bandLow * bandLow;
        sumMid += bandMid * bandMid;
        sumHigh += bandHigh * bandHigh;
        sumAll += s * s;
      }

      const norm = frameSize / 2;
      const eLow = Math.sqrt(sumLow / norm);
      const eMid = Math.sqrt(sumMid / norm);
      const eHigh = Math.sqrt(sumHigh / norm);
      const eAll = Math.sqrt(sumAll / norm);

      lowFlux[f] = Math.max(0, eLow - prevLow);
      midFlux[f] = Math.max(0, eMid - prevMid);
      highFlux[f] = Math.max(0, eHigh - prevHigh);
      totalEnergy[f] = eAll;

      prevLow = eLow;
      prevMid = eMid;
      prevHigh = eHigh;
    }

    // Combined weighted onset novelty function (emphasize rock guitars/drums)
    const novelty = new Float32Array(frameCount);
    let maxNov = 0.0001;
    for (let f = 0; f < frameCount; f += 1) {
      const v = lowFlux[f] * 1.15 + midFlux[f] * 1.35 + highFlux[f] * 0.9;
      novelty[f] = v;
      if (v > maxNov) maxNov = v;
    }
    for (let f = 0; f < frameCount; f += 1) novelty[f] /= maxNov;

    // Estimate BPM via autocorrelation on novelty curve (72..192 BPM) with harmonic reinforcement
    const minLag = Math.max(1, Math.floor(60 / 192 / frameDurSec));
    const maxLag = Math.min(Math.floor(frameCount / 3), Math.ceil(60 / 72 / frameDurSec));
    const maxScan = Math.min(frameCount, Math.floor(90 / frameDurSec)); // inspect up to 90s for rock intros
    const lagScores = new Float32Array(maxLag + 2);

    for (let lag = minLag; lag <= maxLag; lag += 1) {
      let acc = 0;
      const limit = maxScan - lag;
      for (let i = 0; i < limit; i += 2) {
        acc += novelty[i] * novelty[i + lag];
      }
      lagScores[lag] = acc;
    }

    let bestLag = Math.round(60 / 120 / frameDurSec);
    let bestScore = -1;
    for (let lag = minLag; lag <= maxLag; lag += 1) {
      const halfLag = Math.round(lag / 2);
      const dblLag = Math.round(lag * 2);
      const harmonic =
        lagScores[lag] +
        (halfLag >= minLag ? lagScores[halfLag] * 0.32 : 0) +
        (dblLag <= maxLag ? lagScores[dblLag] * 0.25 : 0);
      const candidateBpm = 60 / (lag * frameDurSec);
      // Gentle musical prior favoring 85-165 BPM rock/metal range
      const prior = 1 - Math.abs(candidateBpm - 128) / 310;
      const score = harmonic * prior;
      if (score > bestScore) {
        bestScore = score;
        bestLag = lag;
      }
    }

    let estimatedBpm = Math.round(60 / (bestLag * frameDurSec));
    while (estimatedBpm < 75) estimatedBpm *= 2;
    while (estimatedBpm > 192) estimatedBpm = Math.round(estimatedBpm / 2);
    estimatedBpm = Math.max(60, Math.min(220, estimatedBpm));

    // Adaptive peak picking for real rhythmic onsets
    const winRadius = 18;
    const minGapFrames = Math.max(4, Math.floor(0.085 / frameDurSec)); // ~85ms min gap
    const onsets: AnalyzedAudioResult['onsets'] = [];
    let lastPeak = -minGapFrames;

    // Peak energy reference
    let maxEnergy = 0.0001;
    for (let f = 0; f < frameCount; f += 1) {
      if (totalEnergy[f] > maxEnergy) maxEnergy = totalEnergy[f];
    }

    for (let f = 2; f < frameCount - 2; f += 1) {
      const val = novelty[f];
      if (val < 0.09) continue;
      if (val <= novelty[f - 1] || val < novelty[f + 1]) continue;
      if (f - lastPeak < minGapFrames) continue;

      const s0 = Math.max(0, f - winRadius);
      const s1 = Math.min(frameCount - 1, f + winRadius);
      let mean = 0;
      for (let k = s0; k <= s1; k += 1) mean += novelty[k];
      mean /= s1 - s0 + 1;

      if (val < mean * 1.48 + 0.03) continue;

      const lf = lowFlux[f] * 1.1;
      const mf = midFlux[f] * 1.3;
      const hf = highFlux[f];
      const band: 'low' | 'mid' | 'high' = lf >= mf && lf >= hf ? 'low' : hf >= mf ? 'high' : 'mid';
      const timeMs = Math.round(f * frameDurSec * 1000);
      const energy = Math.min(1, totalEnergy[f] / maxEnergy);

      onsets.push({ timeMs, strength: Math.min(1, val), band, energy });
      lastPeak = f;
    }

    // Build macro energy segments & musical sections (~8-12 chunks across track)
    const segCount = Math.max(4, Math.min(12, Math.round(durationSec / 22)));
    const segLenMs = (durationSec * 1000) / segCount;
    const energySegments: AnalyzedAudioResult['energySegments'] = [];
    const sections: SectionMarker[] = [];

    for (let s = 0; s < segCount; s += 1) {
      const startMs = Math.round(s * segLenMs);
      const endMs = Math.round((s + 1) * segLenMs);
      const f0 = Math.floor((startMs / 1000) / frameDurSec);
      const f1 = Math.min(frameCount - 1, Math.ceil((endMs / 1000) / frameDurSec));
      let eSum = 0;
      let lSum = 0;
      let mSum = 0;
      let hSum = 0;
      const n = Math.max(1, f1 - f0);
      for (let k = f0; k < f1; k += 1) {
        eSum += totalEnergy[k];
        lSum += lowFlux[k];
        mSum += midFlux[k];
        hSum += highFlux[k];
      }
      const normEnergy = Math.max(1, Math.min(10, Math.round(((eSum / n) / maxEnergy) * 10)));
      const dominantBand: 'low' | 'mid' | 'high' = lSum >= mSum && lSum >= hSum ? 'low' : hSum >= mSum ? 'high' : 'mid';
      energySegments.push({ startMs, endMs, energy: normEnergy, dominantBand });

      const name =
        s === 0
          ? 'Intro'
          : s === segCount - 1
            ? 'Final'
            : normEnergy >= 8
              ? s >= Math.floor(segCount * 0.6)
                ? 'Solo'
                : 'Refrão'
              : normEnergy >= 6
                ? 'Riff Principal'
                : s % 2 === 1
                  ? 'Verso'
                  : 'Ponte';

      sections.push({
        name,
        startMs,
        endMs,
        energy: normEnergy,
        pattern: normEnergy >= 8 ? 'chords' : normEnergy >= 6 ? 'riff' : 'arpeggio',
      });
    }

    // Detect first real musical attack (skips leading silence/fade-in)
    const firstStrong = onsets.find((o) => o.strength >= 0.24 && o.energy >= 0.16) || onsets[0];
    const firstBeatMs = firstStrong ? firstStrong.timeMs : 0;

    return {
      bpm: estimatedBpm,
      firstBeatMs,
      durationSec,
      peakCount: onsets.length,
      energySegments,
      onsets,
      sections,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

interface AudioDiffRules {
  maxLanes: number;
  minGapMs: number;
  minStrength: number;
  allowChords: boolean;
  allowHopo: boolean;
}

const AUDIO_DIFF_RULES: Record<Difficulty, AudioDiffRules> = {
  easy: { maxLanes: 3, minGapMs: 420, minStrength: 0.36, allowChords: false, allowHopo: false },
  medium: { maxLanes: 4, minGapMs: 255, minStrength: 0.25, allowChords: true, allowHopo: false },
  hard: { maxLanes: 5, minGapMs: 155, minStrength: 0.17, allowChords: true, allowHopo: true },
  expert: { maxLanes: 5, minGapMs: 95, minStrength: 0.12, allowChords: true, allowHopo: true },
};

/**
 * Generates 4 playable difficulty charts directly from real detected Web Audio onsets.
 */
export function buildChartsFromAnalyzedAudio(
  analyzed: AnalyzedAudioResult,
  bpmOverride?: number,
  audioLeadInMs = 0,
  aiPlan?: ChartAiPlan,
): Record<Difficulty, { notes: NoteEvent[]; sections: SectionMarker[] }> {
  const bpm = bpmOverride && bpmOverride >= 40 && bpmOverride <= 320 ? bpmOverride : analyzed.bpm;
  const beatMs = 60000 / Math.max(40, bpm);

  const buildSingle = (diff: Difficulty): { notes: NoteEvent[]; sections: SectionMarker[] } => {
    const rules = AUDIO_DIFF_RULES[diff];
    const notes: NoteEvent[] = [];
    let lastTimeMs = -9999;
    let lastLane = 0;
    let seq = 1;
    let kept = 0;

    for (const onset of analyzed.onsets) {
      if (onset.strength < rules.minStrength) continue;
      if (onset.timeMs - lastTimeMs < rules.minGapMs) continue;

      const secIdx = analyzed.sections.findIndex((s) => onset.timeMs >= s.startMs && onset.timeMs <= s.endMs);
      const sec = secIdx >= 0 ? analyzed.sections[secIdx] : undefined;
      const aiSec = aiPlan?.sections?.find((s) => onset.timeMs >= s.startMs && onset.timeMs <= s.endMs);

      // Map frequency band to ergonomic guitar lane
      let lane: number;
      if (onset.band === 'low') {
        lane = kept % 2 === 0 ? 0 : 1;
      } else if (onset.band === 'mid') {
        lane = Math.min(rules.maxLanes - 1, 1 + (kept % 3));
      } else {
        lane = Math.min(rules.maxLanes - 1, Math.max(2, rules.maxLanes - 1 - (kept % 2)));
      }

      if (lane === lastLane && onset.strength > 0.45 && rules.maxLanes >= 3) {
        lane = (lane + 1) % rules.maxLanes;
      }

      const lanes: (0 | 1 | 2 | 3 | 4)[] = [lane as 0 | 1 | 2 | 3 | 4];
      const isPowerChord =
        rules.allowChords &&
        onset.strength >= 0.56 &&
        onset.energy >= 0.55 &&
        onset.timeMs - lastTimeMs >= beatMs * 0.6;

      if (isPowerChord) {
        const partner = lane + 2 < rules.maxLanes ? lane + 2 : Math.max(0, lane - 2);
        if (partner !== lane) lanes.push(partner as 0 | 1 | 2 | 3 | 4);
      }

      const isHopo =
        rules.allowHopo &&
        lanes.length === 1 &&
        onset.timeMs - lastTimeMs <= beatMs * 0.55 &&
        lane !== lastLane;

      const isStarPower = aiSec
        ? Boolean(aiSec.starPower) && kept % 12 < 6
        : Boolean(sec && (sec.energy || 5) >= 8 && kept % 20 >= 4 && kept % 20 < 10);

      const timeMs = Math.round(onset.timeMs + audioLeadInMs);
      const uniqueLanes = Array.from(new Set(lanes)).sort((a, b) => a - b);

      for (const l of uniqueLanes) {
        notes.push({
          id: `aud-${diff}-${seq++}`,
          timeMs,
          lane: l,
          durationMs: 0,
          isHopo,
          isStarPower,
        });
      }

      lastTimeMs = onset.timeMs;
      lastLane = lane;
      kept += 1;
      if (notes.length >= 3600) break;
    }

    const baseSections = aiPlan?.sections?.length
      ? aiPlan.sections.map((s) => ({
          name: s.name.slice(0, 48),
          startMs: Math.round(s.startMs + audioLeadInMs),
          endMs: Math.round(s.endMs + audioLeadInMs),
          energy: s.energy,
          pattern: s.pattern,
        }))
      : analyzed.sections.map((s) => ({
          name: s.name,
          startMs: Math.round(s.startMs + audioLeadInMs),
          endMs: Math.round(s.endMs + audioLeadInMs),
          energy: s.energy,
          pattern: s.pattern,
        }));

    return { notes, sections: baseSections };
  };

  return {
    easy: buildSingle('easy'),
    medium: buildSingle('medium'),
    hard: buildSingle('hard'),
    expert: buildSingle('expert'),
  };
}
