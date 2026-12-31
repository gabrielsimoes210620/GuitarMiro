import type { MidiNoteEvent, MidiSegmentSummary, MidiTrackInfo, ParsedMidi } from '../types/game';

interface RawTempoEvent {
  tick: number;
  microsecondsPerBeat: number;
}

function readUint16(view: DataView, offset: number): number {
  return view.getUint16(offset, false);
}

function readUint32(view: DataView, offset: number): number {
  return view.getUint32(offset, false);
}

function readVarLen(bytes: Uint8Array, state: { pos: number }): number {
  let value = 0;
  for (let i = 0; i < 4; i += 1) {
    if (state.pos >= bytes.length) break;
    const byte = bytes[state.pos++];
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return value;
}

function decodeAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  const end = Math.min(bytes.length, start + len);
  for (let i = start; i < end; i += 1) {
    const c = bytes[i];
    if (c >= 32 && c <= 126) out += String.fromCharCode(c);
  }
  return out.trim();
}

export function parseMidiArrayBuffer(buffer: ArrayBuffer): ParsedMidi {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  if (bytes.length < 14 || decodeAscii(bytes, 0, 4) !== 'MThd') {
    throw new Error('Arquivo MIDI inválido (cabeçalho MThd não encontrado).');
  }

  const headerLen = readUint32(view, 4);
  const format = readUint16(view, 8);
  const trackCount = readUint16(view, 10);
  const division = readUint16(view, 12);
  const ticksPerBeat = (division & 0x8000) === 0 ? Math.max(1, division) : 480;

  let offset = 8 + headerLen;
  const tempoEvents: RawTempoEvent[] = [{ tick: 0, microsecondsPerBeat: 500000 }];

  interface RawNote {
    pitch: number;
    velocity: number;
    startTick: number;
    endTick: number;
    channel: number;
    trackIndex: number;
  }

  const rawTracks: {
    index: number;
    name: string;
    channel: number;
    isDrum: boolean;
    notes: RawNote[];
  }[] = [];

  for (let t = 0; t < trackCount; t += 1) {
    if (offset + 8 > bytes.length) break;
    const chunkId = decodeAscii(bytes, offset, 4);
    const chunkLen = readUint32(view, offset + 4);
    offset += 8;

    if (chunkId !== 'MTrk') {
      offset += chunkLen;
      continue;
    }

    const trackEnd = Math.min(bytes.length, offset + chunkLen);
    const state = { pos: offset };
    let tick = 0;
    let runningStatus = 0;
    let trackName = `Trilha ${t + 1}`;
    const activeNotes = new Map<string, { pitch: number; velocity: number; startTick: number; channel: number }>();
    const notes: RawNote[] = [];
    const channelCounts = new Map<number, number>();

    while (state.pos < trackEnd) {
      const delta = readVarLen(bytes, state);
      tick += delta;
      if (state.pos >= trackEnd) break;

      let status = bytes[state.pos];
      if (status < 0x80) {
        status = runningStatus;
      } else {
        state.pos += 1;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        const metaType = bytes[state.pos++];
        const metaLen = readVarLen(bytes, state);
        if (metaType === 0x51 && metaLen === 3 && state.pos + 3 <= trackEnd) {
          const mpqn = (bytes[state.pos] << 16) | (bytes[state.pos + 1] << 8) | bytes[state.pos + 2];
          if (mpqn > 0) tempoEvents.push({ tick, microsecondsPerBeat: mpqn });
        } else if (metaType === 0x03 && metaLen > 0) {
          const name = decodeAscii(bytes, state.pos, metaLen);
          if (name) trackName = name;
        }
        state.pos += metaLen;
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        const sysexLen = readVarLen(bytes, state);
        state.pos += sysexLen;
        continue;
      }

      const cmd = status & 0xf0;
      const channel = status & 0x0f;

      if (cmd === 0x90) {
        const pitch = bytes[state.pos++];
        const velocity = bytes[state.pos++];
        const key = `${channel}:${pitch}`;
        if (velocity > 0) {
          const existing = activeNotes.get(key);
          if (existing) {
            notes.push({
              pitch: existing.pitch,
              velocity: existing.velocity,
              startTick: existing.startTick,
              endTick: Math.max(existing.startTick + 1, tick),
              channel: existing.channel,
              trackIndex: t,
            });
          }
          activeNotes.set(key, { pitch, velocity, startTick: tick, channel });
          channelCounts.set(channel, (channelCounts.get(channel) || 0) + 1);
        } else if (activeNotes.has(key)) {
          const start = activeNotes.get(key)!;
          activeNotes.delete(key);
          notes.push({
            pitch: start.pitch,
            velocity: start.velocity,
            startTick: start.startTick,
            endTick: Math.max(start.startTick + 1, tick),
            channel: start.channel,
            trackIndex: t,
          });
        }
      } else if (cmd === 0x80) {
        const pitch = bytes[state.pos++];
        state.pos += 1; // release velocity
        const key = `${channel}:${pitch}`;
        if (activeNotes.has(key)) {
          const start = activeNotes.get(key)!;
          activeNotes.delete(key);
          notes.push({
            pitch: start.pitch,
            velocity: start.velocity,
            startTick: start.startTick,
            endTick: Math.max(start.startTick + 1, tick),
            channel: start.channel,
            trackIndex: t,
          });
        }
      } else if (cmd === 0xc0 || cmd === 0xd0) {
        state.pos += 1;
      } else if (cmd === 0xa0 || cmd === 0xb0 || cmd === 0xe0) {
        state.pos += 2;
      }
    }

    // Close dangling notes
    for (const start of activeNotes.values()) {
      notes.push({
        pitch: start.pitch,
        velocity: start.velocity,
        startTick: start.startTick,
        endTick: start.startTick + Math.round(ticksPerBeat / 2),
        channel: start.channel,
        trackIndex: t,
      });
    }

    if (notes.length > 0) {
      let mainChannel = 0;
      let maxCount = 0;
      for (const [ch, cnt] of channelCounts.entries()) {
        if (cnt > maxCount) {
          maxCount = cnt;
          mainChannel = ch;
        }
      }
      rawTracks.push({
        index: t,
        name: trackName,
        channel: mainChannel,
        isDrum: mainChannel === 9 || /drum|bater|perc/i.test(trackName),
        notes,
      });
    }

    offset = trackEnd;
  }

  tempoEvents.sort((a, b) => a.tick - b.tick);
  // Deduplicate same-tick tempo events keeping the latest
  const dedupTempos: RawTempoEvent[] = [];
  for (const ev of tempoEvents) {
    if (dedupTempos.length > 0 && dedupTempos[dedupTempos.length - 1].tick === ev.tick) {
      dedupTempos[dedupTempos.length - 1] = ev;
    } else {
      dedupTempos.push(ev);
    }
  }

  const tempoSegments: { startTick: number; startMs: number; msPerTick: number; bpm: number }[] = [];
  let accMs = 0;
  for (let i = 0; i < dedupTempos.length; i += 1) {
    const cur = dedupTempos[i];
    if (i > 0) {
      const prev = tempoSegments[i - 1];
      accMs += (cur.tick - prev.startTick) * prev.msPerTick;
    }
    const msPerTick = cur.microsecondsPerBeat / 1000 / ticksPerBeat;
    const bpm = 60000000 / cur.microsecondsPerBeat;
    tempoSegments.push({ startTick: cur.tick, startMs: accMs, msPerTick, bpm });
  }

  const tickToMs = (tick: number): number => {
    let seg = tempoSegments[0];
    for (let i = 1; i < tempoSegments.length; i += 1) {
      if (tempoSegments[i].startTick <= tick) seg = tempoSegments[i];
      else break;
    }
    return seg.startMs + (tick - seg.startTick) * seg.msPerTick;
  };

  const tracks: MidiTrackInfo[] = [];
  const allNotes: MidiNoteEvent[] = [];
  let maxEndMs = 5000;

  for (const rt of rawTracks) {
    let minPitch = 127;
    let maxPitch = 0;
    const converted: MidiNoteEvent[] = rt.notes
      .map((n) => {
        const startMs = tickToMs(n.startTick);
        const endMs = tickToMs(n.endTick);
        if (n.pitch < minPitch) minPitch = n.pitch;
        if (n.pitch > maxPitch) maxPitch = n.pitch;
        if (endMs > maxEndMs) maxEndMs = endMs;
        return {
          pitch: n.pitch,
          velocity: n.velocity,
          startMs: Math.round(startMs),
          durationMs: Math.max(40, Math.round(endMs - startMs)),
          channel: n.channel,
          trackIndex: n.trackIndex,
        };
      })
      .sort((a, b) => a.startMs - b.startMs || a.pitch - b.pitch);

    tracks.push({
      index: rt.index,
      name: rt.name,
      noteCount: converted.length,
      minPitch,
      maxPitch,
      channel: rt.channel,
      isDrum: rt.isDrum,
      notes: converted,
    });
    allNotes.push(...converted);
  }

  allNotes.sort((a, b) => a.startMs - b.startMs || a.pitch - b.pitch);
  const initialBpm = Math.round(tempoSegments[0]?.bpm || 120);

  if (tracks.length === 0) {
    throw new Error('Nenhuma nota MIDI encontrada neste arquivo.');
  }

  return {
    format,
    ticksPerBeat,
    bpm: Math.max(40, Math.min(320, initialBpm)),
    durationSec: Math.max(5, Math.ceil((maxEndMs + 1500) / 1000)),
    tracks,
    allNotes,
  };
}

export function summarizeMidiForAi(notes: MidiNoteEvent[], durationSec: number): MidiSegmentSummary[] {
  const durationMs = Math.max(5000, durationSec * 1000);
  const targetSegments = Math.min(36, Math.max(6, Math.ceil(durationSec / 6)));
  const segLenMs = durationMs / targetSegments;
  const summaries: MidiSegmentSummary[] = [];

  for (let i = 0; i < targetSegments; i += 1) {
    const startMs = Math.round(i * segLenMs);
    const endMs = Math.round((i + 1) * segLenMs);
    const bucket = notes.filter((n) => n.startMs >= startMs && n.startMs < endMs);
    if (bucket.length === 0) {
      summaries.push({
        startMs,
        endMs,
        noteCount: 0,
        avgPitch: 60,
        minPitch: 60,
        maxPitch: 60,
        chordRatio: 0,
        densityPerSec: 0,
      });
      continue;
    }

    let sumPitch = 0;
    let minPitch = 127;
    let maxPitch = 0;
    const clusters = new Map<number, number>();

    for (const n of bucket) {
      sumPitch += n.pitch;
      if (n.pitch < minPitch) minPitch = n.pitch;
      if (n.pitch > maxPitch) maxPitch = n.pitch;
      const slot = Math.round(n.startMs / 40);
      clusters.set(slot, (clusters.get(slot) || 0) + 1);
    }

    let chordSlots = 0;
    for (const c of clusters.values()) {
      if (c >= 2) chordSlots += 1;
    }

    summaries.push({
      startMs,
      endMs,
      noteCount: bucket.length,
      avgPitch: Math.round(sumPitch / bucket.length),
      minPitch,
      maxPitch,
      chordRatio: clusters.size > 0 ? chordSlots / clusters.size : 0,
      densityPerSec: bucket.length / (segLenMs / 1000),
    });
  }

  return summaries;
}
