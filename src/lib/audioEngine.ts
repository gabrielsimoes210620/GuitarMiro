import type { MidiNoteEvent } from '../types/game';

function midiToFreq(pitch: number): number {
  return 440 * Math.pow(2, (pitch - 69) / 12);
}

function makeDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const n = 2048;
  const buffer = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buffer);
  const k = Math.max(1, amount);
  for (let i = 0; i < n; i += 1) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

/**
 * Web Audio precision clock + polyphonic rock MIDI synth + MP3/OGG buffer sync.
 */
export class RockAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private distNode: WaveShaperNode | null = null;
  private cabFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private audioBuffer: AudioBuffer | null = null;
  private bufferSource: AudioBufferSourceNode | null = null;

  private startedAtCtxTime = 0;
  private pausedOffsetMs = 0;
  private isPlaying = false;
  private playbackRate = 1;
  private muted = false;
  private volume = 0.65;
  private outputDeviceId = 'default';
  private sinkRoute: 'context' | 'element' = 'context';
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  private sinkAudioEl: HTMLAudioElement | null = null;
  private sinkChain: Promise<unknown> = Promise.resolve();

  private backingNotes: MidiNoteEvent[] = [];
  private nextBackingIdx = 0;
  private schedulerTimer: number | null = null;
  private lastMetronomeBeat = -1;
  private metronomeBpm = 0;

  supportsOutputSelection(): boolean {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const hasCtxSink = Boolean(AudioCtx && 'setSinkId' in AudioCtx.prototype);
    const hasElSink = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
    return hasCtxSink || hasElSink;
  }

  supportsNativeOutputPicker(): boolean {
    const md = navigator.mediaDevices as (MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> }) | undefined;
    return Boolean(md && typeof md.selectAudioOutput === 'function');
  }

  getOutputDevice(): string {
    return this.outputDeviceId;
  }

  private getErrorDetails(err: unknown): { name: string; message: string } {
    if (err && typeof err === 'object') {
      const e = err as { name?: unknown; message?: unknown };
      return {
        name: typeof e.name === 'string' ? e.name : 'UnknownError',
        message: typeof e.message === 'string' ? e.message : String(err),
      };
    }
    return { name: 'UnknownError', message: String(err) };
  }

  private connectMasterOutput(route: 'context' | 'element') {
    if (!this.ctx || !this.masterGain) return;
    if (this.sinkRoute === route && (route === 'context' || this.sinkAudioEl)) return;

    try {
      this.masterGain.disconnect();
    } catch {
      // Ignore if not connected yet
    }

    if (route === 'element') {
      if (!this.streamDest) {
        this.streamDest = this.ctx.createMediaStreamDestination();
      }
      if (!this.sinkAudioEl) {
        const el = document.createElement('audio');
        el.autoplay = true;
        el.srcObject = this.streamDest.stream;
        el.volume = 1;
        this.sinkAudioEl = el;
      }
      this.masterGain.connect(this.streamDest);
      this.sinkRoute = 'element';
      void this.sinkAudioEl.play().catch(() => {
        // Play will resume on next user gesture
      });
    } else {
      this.masterGain.connect(this.ctx.destination);
      this.sinkRoute = 'context';
      if (this.sinkAudioEl) {
        this.sinkAudioEl.pause();
      }
    }
  }

  private async resumeContextSafely(ctx: AudioContext): Promise<void> {
    if (ctx.state !== 'suspended') return;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise<void>((resolve) => window.setTimeout(resolve, 450)),
      ]);
    } catch {
      // Ignore resume error; setSinkId may still work or throw its own clear error
    }
  }

  private async applySinkId(ctx: AudioContext, deviceId: string): Promise<'context' | 'element'> {
    const targetId = deviceId === 'default' ? '' : deviceId;
    const sinkCtx = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    const canUseCtx = typeof sinkCtx.setSinkId === 'function';
    const canUseEl = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

    if (!canUseCtx && !canUseEl) {
      throw Object.assign(new Error('setSinkId not supported'), { name: 'NotSupportedError' });
    }

    let firstErr: unknown = null;

    if (canUseCtx) {
      try {
        // Keep audio routing on native AudioContext destination first
        this.connectMasterOutput('context');
        await sinkCtx.setSinkId!(targetId);
        return 'context';
      } catch (err) {
        firstErr = err;
        const { name } = this.getErrorDetails(err);
        // If explicitly disconnected, don't retry with fallback element
        if (name === 'NotFoundError' || !canUseEl) {
          throw err;
        }
      }
    }

    if (canUseEl) {
      try {
        this.connectMasterOutput('element');
        const sinkEl = this.sinkAudioEl as HTMLAudioElement & { setSinkId: (id: string) => Promise<void> };
        await sinkEl.setSinkId(targetId);
        await sinkEl.play().catch(() => {
          // Will play on next gesture if needed
        });
        return 'element';
      } catch (elErr) {
        this.connectMasterOutput('context');
        throw firstErr ?? elErr;
      }
    }

    throw firstErr ?? Object.assign(new Error('Failed to route audio output'), { name: 'UnknownError' });
  }

  async setOutputDevice(deviceId: string): Promise<{
    applied: boolean;
    supported: boolean;
    route?: 'context' | 'element';
    errorName?: string;
    errorMessage?: string;
  }> {
    const normalized = deviceId && deviceId.trim() ? deviceId : 'default';
    if (!this.supportsOutputSelection()) {
      return { applied: false, supported: false, errorName: 'NotSupportedError' };
    }

    // Pass skipInitialSink=true so ensureContext never fires a duplicate concurrent setSinkId
    const ctx = this.ensureContext(true);

    const run = this.sinkChain.then(async () => {
      await this.resumeContextSafely(ctx);
      try {
        const route = await this.applySinkId(ctx, normalized);
        this.outputDeviceId = normalized;
        return { applied: true, supported: true, route };
      } catch (err) {
        const { name, message } = this.getErrorDetails(err);
        return {
          applied: false,
          supported: true,
          errorName: name,
          errorMessage: message,
        };
      }
    });

    this.sinkChain = run.catch(() => undefined);
    return run;
  }

  ensureContext(skipInitialSink = false): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;

      this.distNode = this.ctx.createWaveShaper();
      this.distNode.curve = makeDistortionCurve(32);
      this.distNode.oversample = '2x';

      this.cabFilter = this.ctx.createBiquadFilter();
      this.cabFilter.type = 'lowpass';
      this.cabFilter.frequency.value = 3400;
      this.cabFilter.Q.value = 1.1;

      this.distNode.connect(this.cabFilter);
      this.cabFilter.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.sinkRoute = 'context';

      // Noise buffer for snare/hi-hat
      const len = this.ctx.sampleRate * 0.4;
      this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;

      if (!skipInitialSink && this.outputDeviceId && this.outputDeviceId !== 'default') {
        const savedId = this.outputDeviceId;
        this.sinkChain = this.sinkChain
          .then(() => this.applySinkId(this.ctx!, savedId))
          .catch(() => {
            this.outputDeviceId = 'default';
          });
      }
    }
    if (!skipInitialSink && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (this.sinkRoute === 'element' && this.sinkAudioEl && this.sinkAudioEl.paused) {
      void this.sinkAudioEl.play().catch(() => undefined);
    }
    return this.ctx;
  }

  setVolume(val: number) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }

  setBackingNotes(notes: MidiNoteEvent[]) {
    this.backingNotes = [...notes].sort((a, b) => a.startMs - b.startMs);
    this.resetBackingCursor(this.getCurrentTimeMs());
  }

  setMetronomeBpm(bpm: number) {
    this.metronomeBpm = bpm;
    this.lastMetronomeBeat = -1;
  }

  async loadAudioFile(blob: Blob): Promise<number> {
    const ctx = this.ensureContext();
    const arrayBuffer = await blob.arrayBuffer();
    this.audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    return this.audioBuffer.duration;
  }

  clearAudioFile() {
    this.stopBufferSource();
    this.audioBuffer = null;
  }

  hasCustomAudio(): boolean {
    return this.audioBuffer !== null;
  }

  private stopBufferSource() {
    if (this.bufferSource) {
      try {
        this.bufferSource.stop();
      } catch {
        // Ignore already stopped
      }
      this.bufferSource.disconnect();
      this.bufferSource = null;
    }
  }

  private resetBackingCursor(offsetMs: number) {
    let idx = 0;
    while (idx < this.backingNotes.length && this.backingNotes[idx].startMs < offsetMs - 40) {
      idx += 1;
    }
    this.nextBackingIdx = idx;
  }

  start(offsetMs = 0, rate = 1) {
    const ctx = this.ensureContext();
    this.stopBufferSource();
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }

    this.playbackRate = Math.max(0.5, Math.min(1.5, rate));
    this.pausedOffsetMs = offsetMs;
    this.startedAtCtxTime = ctx.currentTime - offsetMs / 1000 / this.playbackRate;
    this.isPlaying = true;
    this.lastMetronomeBeat = -1;
    this.resetBackingCursor(offsetMs);

    if (this.audioBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.audioBuffer;
      src.playbackRate.value = this.playbackRate;
      src.connect(this.masterGain!);
      const leadSec = Math.max(0, -offsetMs / 1000);
      const startOffsetSec = Math.max(0, offsetMs / 1000);
      if (startOffsetSec < this.audioBuffer.duration) {
        src.start(ctx.currentTime + leadSec / this.playbackRate, startOffsetSec);
      }
      this.bufferSource = src;
    }

    // Lookahead scheduler (25ms interval, 120ms horizon)
    this.schedulerTimer = window.setInterval(() => {
      if (!this.isPlaying || !this.ctx) return;
      const nowMs = this.getCurrentTimeMs();
      const horizonMs = nowMs + 130 * this.playbackRate;

      if (!this.audioBuffer) {
        while (this.nextBackingIdx < this.backingNotes.length) {
          const ev = this.backingNotes[this.nextBackingIdx];
          if (ev.startMs > horizonMs) break;
          const delaySec = Math.max(0, (ev.startMs - nowMs) / 1000 / this.playbackRate);
          this.scheduleMidiNote(ev, this.ctx.currentTime + delaySec);
          this.nextBackingIdx += 1;
        }
      }

      if (this.metronomeBpm > 0 && nowMs >= 0) {
        const beatMs = 60000 / this.metronomeBpm;
        const beatIdx = Math.floor(nowMs / beatMs);
        if (beatIdx !== this.lastMetronomeBeat) {
          this.lastMetronomeBeat = beatIdx;
          this.playClick(beatIdx % 4 === 0);
        }
      }
    }, 25);
  }

  pause() {
    if (!this.isPlaying) return;
    this.pausedOffsetMs = this.getCurrentTimeMs();
    this.isPlaying = false;
    this.stopBufferSource();
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  stop() {
    this.pause();
    this.pausedOffsetMs = 0;
  }

  getCurrentTimeMs(): number {
    if (!this.isPlaying || !this.ctx) return this.pausedOffsetMs;
    return (this.ctx.currentTime - this.startedAtCtxTime) * 1000 * this.playbackRate;
  }

  getIsPlaying(): boolean {
    return this.isPlaying;
  }

  private scheduleMidiNote(ev: MidiNoteEvent, when: number) {
    if (!this.ctx || !this.masterGain || !this.distNode) return;
    const vel = Math.max(0.15, Math.min(1, ev.velocity / 127));
    const durSec = Math.max(0.06, Math.min(1.6, ev.durationMs / 1000 / this.playbackRate));

    if (ev.channel === 9) {
      this.scheduleDrum(ev.pitch, when, vel);
      return;
    }

    if (ev.channel === 1 || ev.pitch < 45) {
      // Punchy Rock Bass
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(midiToFreq(ev.pitch), when);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(520, when);

      gain.gain.setValueAtTime(0.001, when);
      gain.gain.linearRampToValueAtTime(0.22 * vel, when + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, when + durSec + 0.08);

      osc.connect(lp);
      lp.connect(gain);
      gain.connect(this.masterGain);
      osc.start(when);
      osc.stop(when + durSec + 0.1);
      return;
    }

    // Overdriven Electric Guitar (dual slightly detuned oscillators + power-chord warmth)
    const freq = midiToFreq(ev.pitch);
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const env = this.ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, when);
    osc2.frequency.setValueAtTime(freq * 1.003, when);

    env.gain.setValueAtTime(0.001, when);
    env.gain.linearRampToValueAtTime(0.11 * vel, when + 0.008);
    env.gain.exponentialRampToValueAtTime(Math.max(0.01, 0.055 * vel), when + 0.09);
    env.gain.exponentialRampToValueAtTime(0.001, when + durSec + 0.12);

    osc1.connect(env);
    osc2.connect(env);
    env.connect(this.distNode);
    osc1.start(when);
    osc2.start(when);
    osc1.stop(when + durSec + 0.15);
    osc2.stop(when + durSec + 0.15);
  }

  private scheduleDrum(pitch: number, when: number, vel: number) {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    if (pitch === 35 || pitch === 36) {
      // Kick
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140, when);
      osc.frequency.exponentialRampToValueAtTime(42, when + 0.11);
      g.gain.setValueAtTime(0.38 * vel, when);
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.18);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(when);
      osc.stop(when + 0.2);
    } else if (pitch === 38 || pitch === 40) {
      // Snare
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1800;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.24 * vel, when);
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.14);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain);
      src.start(when);
      src.stop(when + 0.16);
    } else {
      // Hi-hat / Crash
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = pitch >= 49 ? 5200 : 7200;
      const g = this.ctx.createGain();
      const decay = pitch >= 49 ? 0.32 : 0.06;
      g.gain.setValueAtTime(0.11 * vel, when);
      g.gain.exponentialRampToValueAtTime(0.001, when + decay);
      src.connect(hp);
      hp.connect(g);
      g.connect(this.masterGain);
      src.start(when);
      src.stop(when + decay + 0.02);
    }
  }

  playLaneFeedback(lane: number) {
    if (this.muted || this.audioBuffer) return;
    const ctx = this.ensureContext();
    const pitches = [52, 57, 62, 67, 71];
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(midiToFreq(pitches[lane] || 60), ctx.currentTime);
    g.gain.setValueAtTime(0.06, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);
    osc.connect(g);
    g.connect(this.masterGain!);
    osc.start();
    osc.stop(ctx.currentTime + 0.1);
  }

  playMissSound() {
    if (this.muted) return;
    const ctx = this.ensureContext();
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(105, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(78, ctx.currentTime + 0.1);
    g.gain.setValueAtTime(0.09, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.11);
    osc.connect(g);
    g.connect(this.masterGain!);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  }

  playStarPowerSound() {
    if (this.muted) return;
    const ctx = this.ensureContext();
    const freqs = [220, 330, 440, 660];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t = ctx.currentTime + idx * 0.04;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.09, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(t);
      osc.stop(t + 0.36);
    });
  }

  playClick(accent: boolean) {
    if (this.muted) return;
    const ctx = this.ensureContext();
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1200 : 840, ctx.currentTime);
    g.gain.setValueAtTime(accent ? 0.12 : 0.06, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.04);
    osc.connect(g);
    g.connect(this.masterGain!);
    osc.start();
    osc.stop(ctx.currentTime + 0.045);
  }

  /** Plays a short rock power-chord test riff so users can verify the selected audio output. */
  playTestRiff() {
    const ctx = this.ensureContext();
    const now = ctx.currentTime + 0.02;
    const chordEvents: MidiNoteEvent[] = [
      { pitch: 40, velocity: 112, startMs: 0, durationMs: 220, channel: 0, trackIndex: 0 },
      { pitch: 47, velocity: 105, startMs: 0, durationMs: 220, channel: 0, trackIndex: 0 },
      { pitch: 36, velocity: 110, startMs: 0, durationMs: 120, channel: 9, trackIndex: 0 },
      { pitch: 43, velocity: 112, startMs: 240, durationMs: 200, channel: 0, trackIndex: 0 },
      { pitch: 50, velocity: 105, startMs: 240, durationMs: 200, channel: 0, trackIndex: 0 },
      { pitch: 38, velocity: 100, startMs: 240, durationMs: 120, channel: 9, trackIndex: 0 },
      { pitch: 45, velocity: 120, startMs: 470, durationMs: 480, channel: 0, trackIndex: 0 },
      { pitch: 52, velocity: 112, startMs: 470, durationMs: 480, channel: 0, trackIndex: 0 },
      { pitch: 49, velocity: 90, startMs: 470, durationMs: 320, channel: 9, trackIndex: 0 },
    ];
    for (const ev of chordEvents) {
      this.scheduleMidiNote(ev, now + ev.startMs / 1000);
    }
  }

  dispose() {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

export const sharedAudioEngine = new RockAudioEngine();
