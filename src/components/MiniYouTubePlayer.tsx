import React, { useEffect, useRef, useState } from 'react';
import { Minimize2, Maximize2, Youtube, AlertTriangle } from 'lucide-react';
import { loadYouTubeIframeApi, type YtPlayerInstance } from '../lib/youtubeChartGenerator';
import { AmpScrew } from './AmpUI';

export interface YouTubeSyncState {
  ready: boolean;
  buffering: boolean;
  playing: boolean;
  ended: boolean;
  durationSec?: number;
  error: string;
}

interface MiniYouTubePlayerProps {
  videoId: string;
  title: string;
  shouldPlay: boolean;
  isPaused: boolean;
  resetSignal: number;
  muted: boolean;
  volume: number; // 0..1
  clockMsRef: React.MutableRefObject<number | null>;
  syncSeekTarget?: { seq: number; timeMs: number } | null;
  onSyncStateChange: (state: YouTubeSyncState) => void;
}

/**
 * Diegetic mini studio TV monitor wrapping the official YouTube IFrame Player API.
 * Acts as the authoritative 60fps master clock for YouTube tracks by anchoring to
 * YouTube's getCurrentTime() and smoothly extrapolating between player ticks,
 * eliminating buffering drift and jarring seekTo jumps.
 */
export const MiniYouTubePlayer: React.FC<MiniYouTubePlayerProps> = ({
  videoId,
  title,
  shouldPlay,
  isPaused,
  resetSignal,
  muted,
  volume,
  clockMsRef,
  syncSeekTarget,
  onSyncStateChange,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YtPlayerInstance | null>(null);
  const [ready, setReady] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [embedError, setEmbedError] = useState('');
  const [syncBadge, setSyncBadge] = useState<'WAIT' | 'BUF' | 'SYNC' | 'PAUSE' | 'ERR'>('WAIT');

  // Anchor for smooth 60fps master clock extrapolation
  const anchorRef = useRef({
    ytMs: 0,
    perfMs: 0,
    lastRawYtMs: -1,
    playing: false,
    buffering: false,
    ended: false,
    durationSec: undefined as number | undefined,
  });

  const stateRef = useRef({ shouldPlay, isPaused, muted, volume, onSyncStateChange });
  useEffect(() => {
    stateRef.current = { shouldPlay, isPaused, muted, volume, onSyncStateChange };
  }, [shouldPlay, isPaused, muted, volume, onSyncStateChange]);

  const emitSync = (overrides?: Partial<YouTubeSyncState>, isReady = ready, err = embedError) => {
    const a = anchorRef.current;
    stateRef.current.onSyncStateChange({
      ready: isReady,
      buffering: a.buffering,
      playing: a.playing,
      ended: a.ended,
      durationSec: a.durationSec,
      error: err,
      ...overrides,
    });
  };

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setEmbedError('');
    setSyncBadge('WAIT');
    anchorRef.current = {
      ytMs: 0,
      perfMs: performance.now(),
      lastRawYtMs: -1,
      playing: false,
      buffering: false,
      ended: false,
      durationSec: undefined,
    };
    clockMsRef.current = 0;

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !hostRef.current) return;
        const player = new YT.Player(hostRef.current, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 0,
            controls: 0,
            disablekb: 1,
            fs: 0,
            modestbranding: 1,
            playsinline: 1,
            rel: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: (e) => {
              if (cancelled) return;
              playerRef.current = e.target;
              const s = stateRef.current;
              try {
                e.target.setVolume(Math.round(s.volume * 100));
                if (s.muted) e.target.mute();
                else e.target.unMute();
                const d = e.target.getDuration();
                if (Number.isFinite(d) && d >= 10) {
                  anchorRef.current.durationSec = Math.round(d);
                }
              } catch {
                // Ignore transient metadata read errors
              }
              setReady(true);
              setSyncBadge(s.shouldPlay && !s.isPaused ? 'BUF' : 'WAIT');
              emitSync({ ready: true, buffering: s.shouldPlay && !s.isPaused, playing: false }, true, '');
              if (s.shouldPlay && !s.isPaused) {
                try {
                  e.target.playVideo();
                } catch {
                  // Ignore autoplay constraint errors
                }
              }
            },
            onStateChange: (e) => {
              if (cancelled) return;
              const a = anchorRef.current;
              let rawMs = a.ytMs;
              try {
                const t = e.target.getCurrentTime();
                if (Number.isFinite(t) && t >= 0) rawMs = t * 1000;
                const d = e.target.getDuration();
                if (Number.isFinite(d) && d >= 10) a.durationSec = Math.round(d);
              } catch {
                // Ignore
              }
              const now = performance.now();

              if (e.data === 1) {
                // PLAYING
                a.playing = true;
                a.buffering = false;
                a.ended = false;
                a.ytMs = rawMs;
                a.lastRawYtMs = rawMs;
                a.perfMs = now;
                clockMsRef.current = rawMs;
                setSyncBadge('SYNC');
                emitSync({ playing: true, buffering: false, ended: false }, true, '');
              } else if (e.data === 3) {
                // BUFFERING
                a.playing = false;
                a.buffering = true;
                a.ytMs = rawMs;
                a.perfMs = now;
                clockMsRef.current = rawMs;
                setSyncBadge('BUF');
                emitSync({ playing: false, buffering: true }, true, '');
              } else if (e.data === 2) {
                // PAUSED
                a.playing = false;
                a.buffering = false;
                a.ytMs = rawMs;
                a.perfMs = now;
                clockMsRef.current = rawMs;
                setSyncBadge('PAUSE');
                emitSync({ playing: false, buffering: false }, true, '');
              } else if (e.data === 0) {
                // ENDED
                a.playing = false;
                a.buffering = false;
                a.ended = true;
                const endMs = a.durationSec ? a.durationSec * 1000 : rawMs;
                a.ytMs = endMs;
                clockMsRef.current = endMs;
                setSyncBadge('WAIT');
                emitSync({ playing: false, buffering: false, ended: true }, true, '');
              }
            },
            onError: (e) => {
              if (cancelled) return;
              const msg =
                e.data === 101 || e.data === 150
                  ? 'Este vídeo bloqueia reprodução incorporada fora do YouTube.'
                  : 'Não foi possível reproduzir este vídeo do YouTube.';
              anchorRef.current.playing = false;
              anchorRef.current.buffering = false;
              setEmbedError(msg);
              setSyncBadge('ERR');
              emitSync({ error: msg, playing: false, buffering: false }, false, msg);
            },
          },
        });
        playerRef.current = player;
      })
      .catch(() => {
        if (!cancelled) {
          const msg = 'Falha ao carregar o player oficial do YouTube.';
          setEmbedError(msg);
          setSyncBadge('ERR');
          emitSync({ error: msg, playing: false, buffering: false }, false, msg);
        }
      });

    return () => {
      cancelled = true;
      try {
        playerRef.current?.destroy();
      } catch {
        // Ignore teardown errors
      }
      playerRef.current = null;
      clockMsRef.current = null;
    };
  }, [videoId]);

  // Smooth 60fps master clock loop anchored directly to YouTube getCurrentTime()
  useEffect(() => {
    let rafId = 0;
    const step = () => {
      const a = anchorRef.current;
      const p = playerRef.current;
      const now = performance.now();

      if (p && ready && a.playing && !a.buffering) {
        try {
          const rawSec = p.getCurrentTime();
          if (Number.isFinite(rawSec) && rawSec >= 0) {
            const rawMs = rawSec * 1000;
            const extrapolated = a.ytMs + (now - a.perfMs);

            if (rawMs !== a.lastRawYtMs) {
              // YouTube reported a fresh timestamp tick: re-anchor cleanly
              a.lastRawYtMs = rawMs;
              // Gently blend tiny jitter (<45ms), snap cleanly on larger changes
              if (Math.abs(extrapolated - rawMs) < 45) {
                a.ytMs = extrapolated * 0.35 + rawMs * 0.65;
              } else {
                a.ytMs = rawMs;
              }
              a.perfMs = now;
            } else if (now - a.perfMs > 1200) {
              // Stalled clock safety net
              a.ytMs = rawMs;
              a.perfMs = now;
            }
          }
        } catch {
          // Ignore transient read error
        }
        clockMsRef.current = Math.max(0, a.ytMs + (now - a.perfMs));
      } else {
        clockMsRef.current = Math.max(0, a.ytMs);
      }

      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [ready, clockMsRef]);

  // Sync volume & mute
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !ready) return;
    try {
      p.setVolume(Math.round(volume * 100));
      if (muted) p.mute();
      else p.unMute();
    } catch {
      // Ignore transient error
    }
  }, [volume, muted, ready]);

  // Sync play / pause intent from Arena
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !ready) return;
    try {
      if (shouldPlay && !isPaused) {
        if (!anchorRef.current.playing) {
          anchorRef.current.buffering = true;
          setSyncBadge('BUF');
          emitSync({ buffering: true, playing: false });
        }
        p.playVideo();
      } else {
        p.pauseVideo();
      }
    } catch {
      // Ignore transient error
    }
  }, [shouldPlay, isPaused, ready]);

  // Sync explicit restart signal
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !ready || resetSignal === 0) return;
    anchorRef.current.ytMs = 0;
    anchorRef.current.lastRawYtMs = -1;
    anchorRef.current.perfMs = performance.now();
    anchorRef.current.ended = false;
    anchorRef.current.playing = false;
    clockMsRef.current = 0;
    try {
      p.seekTo(0, true);
      if (stateRef.current.shouldPlay && !stateRef.current.isPaused) {
        anchorRef.current.buffering = true;
        setSyncBadge('BUF');
        p.playVideo();
      } else {
        anchorRef.current.buffering = false;
        setSyncBadge('WAIT');
        p.pauseVideo();
      }
      emitSync({ playing: false, buffering: anchorRef.current.buffering, ended: false });
    } catch {
      // Ignore transient error
    }
  }, [resetSignal, ready]);

  // Sync explicit Party resume seek target
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !ready || !syncSeekTarget || syncSeekTarget.seq === 0) return;
    const targetMs = Math.max(0, syncSeekTarget.timeMs);
    anchorRef.current.ytMs = targetMs;
    anchorRef.current.lastRawYtMs = -1;
    anchorRef.current.perfMs = performance.now();
    anchorRef.current.ended = false;
    clockMsRef.current = targetMs;
    try {
      p.seekTo(targetMs / 1000, true);
      if (stateRef.current.shouldPlay && !stateRef.current.isPaused) {
        anchorRef.current.buffering = true;
        setSyncBadge('BUF');
        p.playVideo();
      }
      emitSync({ playing: false, buffering: anchorRef.current.buffering, ended: false });
    } catch {
      // Ignore transient error
    }
  }, [syncSeekTarget?.seq, ready]);

  const badgeTone =
    syncBadge === 'SYNC'
      ? 'bg-emerald-900/90 text-emerald-200 border-emerald-500/50'
      : syncBadge === 'BUF'
        ? 'bg-amber-900/90 text-amber-200 border-amber-400/50'
        : syncBadge === 'ERR'
          ? 'bg-red-950/90 text-red-200 border-red-500/50'
          : 'bg-black/75 text-neutral-300 border-white/15';

  return (
    <div className="pointer-events-auto absolute bottom-12 sm:bottom-4 left-3 sm:left-4 z-20 w-[196px] sm:w-[248px] amp-tolex border border-[#3d3423] shadow-[0_12px_28px_rgba(0,0,0,0.85)]">
      {/* Brushed brass mini monitor top bezel */}
      <div className="amp-brass-plate px-2.5 py-1 flex items-center justify-between gap-2 border-b border-black/80">
        <div className="flex items-center gap-1.5 min-w-0">
          <Youtube className="w-3.5 h-3.5 text-[#8f1d17] shrink-0" />
          <span className="font-display text-[11px] font-bold uppercase tracking-wider text-neutral-950 truncate">
            {title}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className={`px-1 py-0.5 text-[9px] font-mono-tabular font-bold border leading-none ${badgeTone}`}>
            {syncBadge}
          </span>
          <button
            type="button"
            onClick={() => setMinimized((m) => !m)}
            title={minimized ? 'Mostrar clipe' : 'Minimizar clipe (manter áudio)'}
            className="text-neutral-950 hover:text-[#8f1d17] cursor-pointer"
          >
            {minimized ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
          </button>
          <AmpScrew className="w-2 h-2" />
        </div>
      </div>

      {/* Keep iframe mounted even when minimized so YouTube audio keeps playing uninterrupted */}
      <div
        className={`relative bg-black overflow-hidden transition-all duration-200 ${
          minimized ? 'h-0 opacity-0 pointer-events-none' : 'aspect-video w-full opacity-100'
        }`}
      >
        <div ref={hostRef} className="w-full h-full" />

        {!ready && !embedError && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/90 text-[11px] text-amber-200/80 font-mono-tabular">
            Carregando clipe...
          </div>
        )}

        {embedError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[#120b0b] p-3 text-center">
            <AlertTriangle className="w-5 h-5 text-red-400" />
            <span className="text-[11px] text-red-200 leading-snug">{embedError}</span>
          </div>
        )}
      </div>

      {minimized && (
        <div className="px-2.5 py-1.5 amp-lcd text-[10px] font-mono-tabular text-amber-200/85 flex items-center justify-between">
          <span>Áudio YouTube ativo</span>
          <span className="text-amber-400">{syncBadge}</span>
        </div>
      )}
    </div>
  );
};
