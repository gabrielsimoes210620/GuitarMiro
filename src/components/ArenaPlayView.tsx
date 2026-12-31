import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  ArrowLeft,
  Volume2,
  VolumeX,
  ChevronDown,
  ChevronUp,
  Zap,
  Star,
  Headphones,
  Youtube,
} from 'lucide-react';
import type {
  CharacterAppearance,
  Difficulty,
  DuelRoomState,
  LiveHudSnapshot,
  RunResult,
  SongChartData,
  SongMeta,
} from '../types/game';
import { DIFFICULTY_LABELS, FRET_CONFIG } from '../types/game';
import { StageHighway3D, type StagePartyMember } from './StageHighway3D';
import { AmpPanel, AmpScrew, VuMeterGauge } from './AmpUI';
import { MiniYouTubePlayer, type YouTubeSyncState } from './MiniYouTubePlayer';
import { sharedAudioEngine } from '../lib/audioEngine';
import { synthesizeBackingFromNotes } from '../lib/cloneHeroParser';
import { formatKeyCode, type AudioSettings, type GameSettings } from '../lib/gameSettings';
import { updateChartAudioSyncOffset } from '../lib/songRepository';
import { STARTER_ARCHETYPES, extractAppearance } from '../lib/characterStore';

interface ArenaPlayViewProps {
  song: SongMeta;
  difficulty: Difficulty;
  chart: SongChartData;
  duelRoom: DuelRoomState | null;
  clientId: string;
  settings: GameSettings;
  activeCharacter?: CharacterAppearance;
  onAudioSettingsChange: (patch: Partial<AudioSettings>) => void;
  onExit: () => void;
  onRunFinished: (result: RunResult) => void;
  onDuelScoreUpdate?: (snap: LiveHudSnapshot) => void;
  onDuelFinish?: (snap: LiveHudSnapshot) => void;
  onDuelPause?: (elapsedMs: number) => void;
  onDuelResume?: () => void;
  onReturnToDuelLobby?: () => void;
}

export const ArenaPlayView: React.FC<ArenaPlayViewProps> = ({
  song,
  difficulty,
  chart,
  duelRoom,
  clientId,
  settings,
  activeCharacter,
  onAudioSettingsChange,
  onExit,
  onRunFinished,
  onDuelScoreUpdate,
  onDuelFinish,
  onDuelPause,
  onDuelResume,
  onReturnToDuelLobby,
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [localMenuOpen, setLocalMenuOpen] = useState(false);
  const [resumeCountdownSec, setResumeCountdownSec] = useState<number | null>(null);
  const [ytSeekTarget, setYtSeekTarget] = useState<{ seq: number; timeMs: number } | null>(null);
  const ytSeekSeqRef = useRef(0);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [dockOpen, setDockOpen] = useState(false);
  const [liveFps, setLiveFps] = useState(60);

  const [audioOffsetMs, setAudioOffsetMs] = useState(chart.audioSyncOffsetMs || 0);
  const [savingOffset, setSavingOffset] = useState(false);
  const [offsetSavedMsg, setOffsetSavedMsg] = useState('');
  const [noteSpeed, setNoteSpeed] = useState(settings.video.defaultNoteSpeed);
  const [strumMode, setStrumMode] = useState(settings.controls.defaultStrumMode);
  const [muted, setMuted] = useState(settings.audio.muted);
  const [volume, setVolume] = useState(settings.audio.masterVolume);
  const [result, setResult] = useState<RunResult | null>(null);

  const isYoutubeTrack = Boolean(song.youtubeVideoId);
  const isDuelHost = Boolean(duelRoom && duelRoom.hostClientId === clientId);
  const hostPaused = Boolean(duelRoom?.paused);
  const [ytAudioSource, setYtAudioSource] = useState<'youtube' | 'game'>('youtube');
  const ytClockMsRef = useRef<number | null>(null);
  const [ytSync, setYtSync] = useState<YouTubeSyncState>({
    ready: false,
    buffering: false,
    playing: false,
    ended: false,
    durationSec: undefined,
    error: '',
  });

  const [hud, setHud] = useState<LiveHudSnapshot>({
    score: 0,
    combo: 0,
    maxCombo: 0,
    multiplier: 1,
    rockMeter: 58,
    starPower: 35,
    starPowerActive: false,
    accuracy: 100,
    progress: 0,
    currentTimeMs: 0,
    durationMs: song.durationSec * 1000,
    sectionName: '',
    lastJudgement: null,
    perfect: 0,
    great: 0,
    good: 0,
    miss: 0,
    failed: false,
    finished: false,
  });

  const externalLaneRef = useRef<((lane: number, down: boolean) => void) | null>(null);
  const externalStarPowerRef = useRef<(() => void) | null>(null);
  const lastDuelPushRef = useRef(0);

  const startPlaybackNow = useCallback(() => {
    sharedAudioEngine.setVolume(volume);
    sharedAudioEngine.setMuted(muted);
    sharedAudioEngine.setMetronomeBpm(0);
    if (!isYoutubeTrack) {
      sharedAudioEngine.start(0, 1);
    }
    setIsPlaying(true);
    setIsPaused(false);
    setCountdownSec(null);
  }, [volume, muted, isYoutubeTrack]);

  useEffect(() => {
    setResult(null);
    sharedAudioEngine.stop();

    if (duelRoom && duelRoom.startTimestamp) {
      const serverDelta = duelRoom.serverNow - Date.now();
      const interval = window.setInterval(() => {
        const remaining = duelRoom.startTimestamp! - (Date.now() + serverDelta);
        if (remaining <= 0) {
          window.clearInterval(interval);
          startPlaybackNow();
        } else {
          setCountdownSec(Math.ceil(remaining / 1000));
        }
      }, 80);
      return () => {
        window.clearInterval(interval);
        sharedAudioEngine.stop();
      };
    }

    let count = 3;
    setCountdownSec(count);
    const t = window.setInterval(() => {
      count -= 1;
      if (count <= 0) {
        window.clearInterval(t);
        startPlaybackNow();
      } else {
        setCountdownSec(count);
      }
    }, 650);

    return () => {
      window.clearInterval(t);
      sharedAudioEngine.stop();
    };
  }, [resetSignal, duelRoom?.startTimestamp, startPlaybackNow]);

  const getCurrentElapsedMs = useCallback(() => {
    if (isYoutubeTrack) {
      return Math.max(0, Math.round(ytClockMsRef.current || 0));
    }
    return Math.max(0, Math.round(sharedAudioEngine.getCurrentTimeMs()));
  }, [isYoutubeTrack]);

  // Synchronized Party / Duel pause & resume reactions
  const prevDuelPausedRef = useRef(false);
  useEffect(() => {
    if (!duelRoom) {
      prevDuelPausedRef.current = false;
      setResumeCountdownSec(null);
      return;
    }

    if (duelRoom.paused) {
      prevDuelPausedRef.current = true;
      setResumeCountdownSec(null);
      setIsPaused(true);
      if (!isYoutubeTrack || ytAudioSource === 'game') {
        sharedAudioEngine.pause();
      }
      return;
    }

    // Resuming from host pause with synchronized countdown timestamp
    if (duelRoom.resumeTimestamp && prevDuelPausedRef.current) {
      prevDuelPausedRef.current = false;
      const targetElapsedMs = Math.max(0, duelRoom.pausedElapsedMs || 0);
      const serverDelta = duelRoom.serverNow - Date.now();
      const timer = window.setInterval(() => {
        const remaining = duelRoom.resumeTimestamp! - (Date.now() + serverDelta);
        if (remaining <= 0) {
          window.clearInterval(timer);
          setResumeCountdownSec(null);
          if (isYoutubeTrack) {
            ytSeekSeqRef.current += 1;
            setYtSeekTarget({ seq: ytSeekSeqRef.current, timeMs: targetElapsedMs });
            ytClockMsRef.current = targetElapsedMs;
          } else {
            sharedAudioEngine.setVolume(volume);
            sharedAudioEngine.setMuted(muted);
            sharedAudioEngine.start(targetElapsedMs, 1);
          }
          setIsPaused(false);
        } else {
          setResumeCountdownSec(Math.ceil(remaining / 1000));
        }
      }, 60);
      return () => window.clearInterval(timer);
    }

    if (!duelRoom.paused && prevDuelPausedRef.current && !duelRoom.resumeTimestamp) {
      prevDuelPausedRef.current = false;
      setResumeCountdownSec(null);
      setIsPaused(false);
    }
  }, [duelRoom?.paused, duelRoom?.resumeTimestamp, duelRoom?.pausedElapsedMs, isYoutubeTrack, ytAudioSource, volume, muted]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || !isPlaying || result) return;
      e.preventDefault();
      if (!duelRoom) {
        setIsPaused((prev) => {
          const next = !prev;
          if (!isYoutubeTrack || ytAudioSource === 'game') {
            if (next) sharedAudioEngine.pause();
            else sharedAudioEngine.start(sharedAudioEngine.getCurrentTimeMs(), 1);
          }
          return next;
        });
      } else if (isDuelHost) {
        if (hostPaused) {
          onDuelResume?.();
        } else {
          onDuelPause?.(getCurrentElapsedMs());
        }
      } else {
        // Non-host opens local Volume/Mute/Exit menu WITHOUT pausing the Party
        setLocalMenuOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPlaying, result, duelRoom, isDuelHost, hostPaused, isYoutubeTrack, ytAudioSource, onDuelPause, onDuelResume, getCurrentElapsedMs]);

  const handleVolumeChange = useCallback(
    (v: number) => {
      const clamped = Math.max(0, Math.min(1, v));
      setVolume(clamped);
      const nextMuted = clamped === 0;
      setMuted(nextMuted);
      sharedAudioEngine.setVolume(clamped);
      sharedAudioEngine.setMuted(nextMuted);
      onAudioSettingsChange({ masterVolume: clamped, muted: nextMuted });
    },
    [onAudioSettingsChange],
  );

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      sharedAudioEngine.setMuted(next);
      onAudioSettingsChange({ muted: next });
      return next;
    });
  }, [onAudioSettingsChange]);

  const handleRestart = () => {
    sharedAudioEngine.stop();
    if (isYoutubeTrack) ytClockMsRef.current = 0;
    setIsPlaying(false);
    setIsPaused(false);
    setLocalMenuOpen(false);
    setResult(null);
    setResetSignal((s) => s + 1);
  };

  const handleResume = () => {
    if (duelRoom) {
      if (isDuelHost && hostPaused) {
        onDuelResume?.();
      } else {
        setLocalMenuOpen(false);
      }
      return;
    }
    if (!isYoutubeTrack) {
      sharedAudioEngine.start(sharedAudioEngine.getCurrentTimeMs(), 1);
    }
    setIsPaused(false);
  };

  const handleSaveOffset = async () => {
    setSavingOffset(true);
    setOffsetSavedMsg('');
    try {
      await updateChartAudioSyncOffset(song.id, difficulty, audioOffsetMs);
      setOffsetSavedMsg('Offset salvo!');
      window.setTimeout(() => setOffsetSavedMsg(''), 2000);
    } catch {
      setOffsetSavedMsg('Erro ao salvar');
    } finally {
      setSavingOffset(false);
    }
  };

  const effectiveDurationSec = isYoutubeTrack && ytSync.durationSec ? ytSync.durationSec : song.durationSec;
  const waitingForYtSync = isYoutubeTrack && isPlaying && !isPaused && !hostPaused && resumeCountdownSec === null && !result && !ytSync.playing && !ytSync.error;
  const effectiveStagePlaying = isYoutubeTrack ? isPlaying && (ytSync.playing || ytSync.ended || ytSync.buffering) : isPlaying;
  const effectiveStagePaused = isYoutubeTrack
    ? isPaused || hostPaused || resumeCountdownSec !== null || (isPlaying && !ytSync.playing && !ytSync.ended)
    : isPaused || hostPaused || resumeCountdownSec !== null;

  const ytSynthBacking = useMemo(() => {
    if (!isYoutubeTrack) return [];
    return synthesizeBackingFromNotes(chart.notes, song.bpm, effectiveDurationSec);
  }, [isYoutubeTrack, chart.notes, song.bpm, effectiveDurationSec]);

  // Keep Web Audio volume/mute synced without interrupting playback
  useEffect(() => {
    if (!isYoutubeTrack || ytAudioSource !== 'game') return;
    sharedAudioEngine.setVolume(volume);
    sharedAudioEngine.setMuted(muted);
  }, [isYoutubeTrack, ytAudioSource, volume, muted]);

  // Synchronize Web Audio synthesized backing to YouTube master clock when user switches to "Som do Jogo"
  useEffect(() => {
    if (!isYoutubeTrack) return;
    if (ytAudioSource !== 'game') {
      sharedAudioEngine.stop();
      return;
    }
    sharedAudioEngine.clearAudioFile();
    sharedAudioEngine.setBackingNotes(ytSynthBacking);

    if (isPlaying && !isPaused && !result && ytSync.playing && !ytSync.buffering) {
      sharedAudioEngine.start(ytClockMsRef.current || 0, 1);
      const driftTimer = window.setInterval(() => {
        const ytMs = ytClockMsRef.current;
        if (ytMs === null || !sharedAudioEngine.getIsPlaying()) return;
        const drift = Math.abs(sharedAudioEngine.getCurrentTimeMs() - ytMs);
        if (drift > 220) {
          sharedAudioEngine.start(ytMs, 1);
        }
      }, 600);
      return () => {
        window.clearInterval(driftTimer);
        sharedAudioEngine.pause();
      };
    }

    sharedAudioEngine.pause();
    return undefined;
  }, [isYoutubeTrack, ytAudioSource, ytSynthBacking, isPlaying, isPaused, result, ytSync.playing, ytSync.buffering]);

  const handleHudUpdate = useCallback(
    (snap: LiveHudSnapshot) => {
      setHud(snap);
      if (duelRoom && onDuelScoreUpdate && isPlaying && !snap.finished) {
        const now = performance.now();
        if (now - lastDuelPushRef.current >= 220) {
          lastDuelPushRef.current = now;
          onDuelScoreUpdate(snap);
        }
      }
    },
    [duelRoom, onDuelScoreUpdate, isPlaying],
  );

  const handleFinish = useCallback(
    (snap: LiveHudSnapshot) => {
      sharedAudioEngine.stop();
      setIsPlaying(false);
      const totalNotes = Math.max(1, chart.notes.length);
      const stars =
        snap.accuracy >= 95 ? 5 : snap.accuracy >= 88 ? 4 : snap.accuracy >= 75 ? 3 : snap.accuracy >= 55 ? 2 : 1;
      const run: RunResult = {
        songId: song.id,
        songTitle: song.title,
        difficulty,
        score: snap.score,
        accuracy: Number(snap.accuracy.toFixed(1)),
        maxCombo: snap.maxCombo,
        perfect: snap.perfect,
        great: snap.great,
        good: snap.good,
        miss: snap.miss,
        totalNotes,
        stars,
        passed: snap.rockMeter > 0,
      };
      setResult(run);
      onRunFinished(run);
      if (duelRoom && onDuelFinish) onDuelFinish(snap);
    },
    [chart.notes.length, difficulty, duelRoom, onDuelFinish, onRunFinished, song.id, song.title],
  );

  const isPartyRoom = Boolean(duelRoom && duelRoom.mode !== 'duel' && (duelRoom.maxPlayers || 4) > 2);
  const rankedDuelPlayers = useMemo(() => {
    if (!duelRoom) return [];
    return duelRoom.players
      .map((p) => ({
        clientId: p.clientId,
        displayName: p.displayName,
        score: p.clientId === clientId ? hud.score : p.score,
        finished: p.clientId === clientId ? hud.finished : p.finished,
        isMe: p.clientId === clientId,
      }))
      .sort((a, b) => b.score - a.score);
  }, [duelRoom, clientId, hud.score, hud.finished]);

  const stagePartyCharacters = useMemo<StagePartyMember[]>(() => {
    if (!duelRoom) return [];
    return duelRoom.players.slice(0, 4).map((p, idx) => {
      const isMe = p.clientId === clientId;
      const fallback = extractAppearance(STARTER_ARCHETYPES[idx % STARTER_ARCHETYPES.length]);
      return {
        clientId: p.clientId,
        appearance: isMe && activeCharacter ? activeCharacter : p.character || fallback,
        combo: isMe ? hud.combo : p.combo,
        starPowerActive: isMe ? hud.starPowerActive : p.starPowerActive,
        finished: isMe ? hud.finished : p.finished,
      };
    });
  }, [duelRoom, clientId, activeCharacter, hud.combo, hud.starPowerActive, hud.finished]);

  const judgementColor =
    hud.lastJudgement?.label === 'PERFEITO'
      ? 'text-amber-300 drop-shadow-[0_0_12px_rgba(251,191,36,0.75)]'
      : hud.lastJudgement?.label === 'BOM'
        ? 'text-emerald-400'
        : hud.lastJudgement?.label === 'OK'
          ? 'text-sky-300'
          : 'text-red-500';

  return (
    <div className="relative w-full h-screen bg-[#090a0d] overflow-hidden select-none">
      {/* 3D Rock Stage & Highway Viewport */}
      <StageHighway3D
        notes={chart.notes}
        sections={chart.sections}
        bpm={song.bpm}
        durationSec={effectiveDurationSec}
        audioOffsetMs={audioOffsetMs}
        noteSpeed={noteSpeed}
        strumMode={strumMode}
        isPlaying={effectiveStagePlaying}
        isPaused={effectiveStagePaused}
        resetSignal={resetSignal}
        onHudUpdate={handleHudUpdate}
        onFinish={handleFinish}
        externalLaneRef={externalLaneRef}
        externalStarPowerRef={externalStarPowerRef}
        externalTimeMsRef={isYoutubeTrack ? ytClockMsRef : undefined}
        controls={settings.controls}
        videoSettings={settings.video}
        onFpsUpdate={settings.video.showFps ? setLiveFps : undefined}
        playerCharacter={activeCharacter}
        partyCharacters={duelRoom ? stagePartyCharacters : undefined}
      />

      {/* Optional FPS LCD Badge */}
      {settings.video.showFps && (
        <div className="pointer-events-none fixed bottom-4 right-4 z-20 amp-lcd border border-[#3d3320] px-2.5 py-1 text-[11px] font-mono-tabular text-amber-300">
          {liveFps} FPS
        </div>
      )}

      {/* Top-Left: Song Chassis + Analog Rock VU Meter (no backdrop-blur) */}
      <div className="pointer-events-none absolute top-4 left-4 flex flex-col gap-3 z-10">
        <div className="amp-tolex border border-[#3d3423] shadow-[0_8px_24px_rgba(0,0,0,0.75)] pointer-events-auto max-w-[260px]">
          <div className="amp-brass-plate px-3 py-1 flex items-center justify-between gap-2 border-b border-black/80">
            <button
              onClick={() => {
                sharedAudioEngine.stop();
                onExit();
              }}
              className="text-neutral-950 hover:text-neutral-700 cursor-pointer shrink-0"
              title="Voltar"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <span className="font-display text-sm font-bold text-neutral-950 uppercase tracking-wide truncate">
              {song.title}
            </span>
            <AmpScrew className="w-2 h-2" />
          </div>
          <div className="px-3 py-2">
            <div className="text-[11px] text-neutral-300 truncate">
              {song.artist}
              <span aria-hidden="true" className="mx-1.5 text-neutral-600">·</span>
              {DIFFICULTY_LABELS[difficulty]}
            </div>
            {hud.sectionName && (
              <div className="text-[11px] font-medium text-amber-400 mt-0.5 truncate">{hud.sectionName}</div>
            )}
            <div className="mt-2 h-1.5 w-full bg-black/80 border border-white/10 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-amber-600 to-amber-300 transition-[width] duration-150"
                style={{ width: `${hud.progress * 100}%` }}
              />
            </div>

            {isYoutubeTrack && (
              <div className="mt-2.5 pt-2 border-t border-white/10 space-y-1.5">
                <div className="grid grid-cols-2 gap-1 p-0.5 bg-black/65 border border-[#3d3320]">
                  <button
                    type="button"
                    onClick={() => setYtAudioSource('youtube')}
                    className={`flex items-center justify-center gap-1 py-1 text-[10px] font-bold uppercase tracking-wider cursor-pointer transition-colors ${
                      ytAudioSource === 'youtube'
                        ? 'bg-[#8f1d17] text-[#fff3d2]'
                        : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    <Youtube className="w-3 h-3" />
                    YouTube
                  </button>
                  <button
                    type="button"
                    onClick={() => setYtAudioSource('game')}
                    className={`flex items-center justify-center gap-1 py-1 text-[10px] font-bold uppercase tracking-wider cursor-pointer transition-colors ${
                      ytAudioSource === 'game'
                        ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950'
                        : 'text-neutral-400 hover:text-amber-200'
                    }`}
                  >
                    <Headphones className="w-3 h-3" />
                    Som do Jogo
                  </button>
                </div>
                <div className="text-[10px] text-neutral-400 truncate flex items-center gap-1">
                  <Headphones className="w-3 h-3 text-amber-400/80 shrink-0" />
                  <span className="truncate">
                    {ytAudioSource === 'game'
                      ? settings.audio.outputDeviceLabel || 'Saída selecionada'
                      : 'Padrão do sistema (YouTube)'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Classic Analog Rock Meter VU */}
        <div className="hidden sm:block">
          <VuMeterGauge
            label="ROCK"
            value={hud.rockMeter}
            variant="rock"
            readoutText={hud.rockMeter >= 75 ? 'LOTADO' : hud.rockMeter < 30 ? 'PERIGO' : 'ESTÁVEL'}
          />
        </div>
      </div>

      {/* Mini Official YouTube Video Monitor (Bottom-Left) */}
      {song.youtubeVideoId && (
        <MiniYouTubePlayer
          videoId={song.youtubeVideoId}
          title={song.title}
          shouldPlay={isPlaying}
          isPaused={isPaused || hostPaused || resumeCountdownSec !== null}
          resetSignal={resetSignal}
          muted={muted || ytAudioSource === 'game'}
          volume={volume}
          clockMsRef={ytClockMsRef}
          syncSeekTarget={ytSeekTarget}
          onSyncStateChange={setYtSync}
        />
      )}

      {/* Live Party / Duel Scoreboard (Top-Center when in multiplayer) */}
      {duelRoom && rankedDuelPlayers.length > 0 && (
        <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-10 amp-tolex border border-[#3d3423] shadow-[0_8px_24px_rgba(0,0,0,0.8)] min-w-[230px] max-w-[340px]">
          <div className="amp-brass-plate px-4 py-0.5 text-center border-b border-black/80 font-display text-xs font-bold uppercase text-neutral-950 tracking-widest">
            {isPartyRoom ? `Party ao Vivo (${rankedDuelPlayers.length})` : 'Duelo ao Vivo'}
          </div>
          {rankedDuelPlayers.length <= 2 ? (
            <div className="px-4 py-2 flex items-center justify-center gap-5 font-mono-tabular">
              {rankedDuelPlayers.map((p, idx) => (
                <React.Fragment key={p.clientId}>
                  {idx > 0 && <span className="text-[11px] text-neutral-500">vs</span>}
                  <div className={idx === 0 ? 'text-right' : 'text-left'}>
                    <div className={`text-[10px] truncate max-w-[100px] ${p.isMe ? 'text-amber-400 font-bold' : 'text-neutral-400'}`}>
                      {idx + 1}º {p.isMe ? 'Você' : p.displayName}
                    </div>
                    <div className={`text-base font-semibold ${p.isMe ? 'text-white' : 'text-neutral-200'}`}>
                      {p.score.toLocaleString('pt-BR')}
                    </div>
                  </div>
                </React.Fragment>
              ))}
            </div>
          ) : (
            <div className="px-3 py-1.5 space-y-0.5 font-mono-tabular">
              {rankedDuelPlayers.map((p, idx) => (
                <div
                  key={p.clientId}
                  className={`flex items-center justify-between gap-4 text-[11px] px-1.5 py-0.5 ${
                    p.isMe ? 'bg-amber-500/15 text-amber-200' : 'text-neutral-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`font-bold w-4 ${idx === 0 ? 'text-amber-300' : 'text-neutral-500'}`}>
                      {idx + 1}º
                    </span>
                    <span className="truncate max-w-[130px]">{p.isMe ? 'Você' : p.displayName}</span>
                    {p.finished && <span className="text-[9px] text-emerald-400 uppercase">FIM</span>}
                  </div>
                  <span className="font-semibold text-white">{p.score.toLocaleString('pt-BR')}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Top-Right: Amp LCD Score Display + Analog Star Power VU Meter */}
      <div className="pointer-events-none absolute top-4 right-4 flex flex-col items-end gap-3 z-10">
        <div className="amp-tolex border border-[#3d3423] shadow-[0_8px_24px_rgba(0,0,0,0.75)] w-[184px]">
          <div className="amp-brass-plate px-3 py-1 flex items-center justify-between border-b border-black/80">
            <AmpScrew className="w-2 h-2" />
            <span className="font-display text-xs font-bold text-neutral-950 uppercase tracking-widest">
              Placar
            </span>
            <AmpScrew className="w-2 h-2" />
          </div>
          <div className="p-2.5">
            <div className="amp-lcd px-3 py-2 text-right">
              <div className="font-display text-3xl font-bold text-amber-300 leading-none tabular-nums">
                {hud.score.toLocaleString('pt-BR')}
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono-tabular">
                <span className="text-amber-400 font-bold">{hud.multiplier}x</span>
                <span className="text-neutral-200">{hud.combo} seq</span>
                <span className="text-neutral-400">{hud.accuracy.toFixed(1)}%</span>
              </div>
            </div>
          </div>
        </div>

        {/* Classic Analog Star Power VU */}
        <div className="hidden sm:block">
          <VuMeterGauge
            label="STAR POWER"
            value={hud.starPower}
            variant="star"
            active={hud.starPowerActive}
            readoutText={
              hud.starPowerActive
                ? 'ATIVO!'
                : hud.starPower >= 50
                  ? 'ESPAÇO'
                  : `${Math.round(hud.starPower)}%`
            }
          />
        </div>
      </div>

      {/* Transient Judgement Banner */}
      {hud.lastJudgement && isPlaying && !isPaused && !result && (
        <div
          key={hud.lastJudgement.seq}
          className={`pointer-events-none absolute top-[18%] left-1/2 -translate-x-1/2 font-display text-4xl font-bold tracking-wider z-10 ${judgementColor}`}
        >
          {hud.lastJudgement.label}
        </div>
      )}

      {/* Countdown Overlay styled as Amp Head */}
      {(countdownSec !== null || resumeCountdownSec !== null) && !result && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center z-20 bg-[#090a0d]/45">
          {resumeCountdownSec !== null && (
            <div className="mb-2 px-4 py-1 amp-brass-plate text-neutral-950 font-display text-xs font-bold uppercase tracking-widest border border-black/80">
              Retomando para todos...
            </div>
          )}
          <div className="font-display text-[7rem] leading-none font-bold text-amber-400 drop-shadow-[0_0_28px_rgba(245,158,11,0.55)]">
            {resumeCountdownSec !== null ? resumeCountdownSec : countdownSec}
          </div>
          {countdownSec !== null && (
            <div className="mt-3 px-4 py-1.5 amp-tolex border border-[#3d3423] text-xs text-neutral-200">
              Teclas:{' '}
              <span className="font-mono-tabular text-amber-300 font-semibold">
                {settings.controls.frets.map(formatKeyCode).join(' · ')}
              </span>{' '}
              ·{' '}
              <span className="font-mono-tabular text-sky-300 font-semibold">
                {formatKeyCode(settings.controls.starPower)}
              </span>{' '}
              Star Power
            </div>
          )}
        </div>
      )}

      {/* Diegetic YouTube Buffer Sync Gate */}
      {waitingForYtSync && (
        <div className="pointer-events-none absolute top-[28%] left-1/2 -translate-x-1/2 z-20 amp-tolex border border-amber-500/60 px-5 py-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.8)]">
          <div className="font-display text-sm uppercase tracking-widest text-amber-300 font-bold text-center">
            Sincronizando clipe...
          </div>
          <div className="text-[11px] text-neutral-300 text-center mt-0.5">
            A pista inicia assim que o áudio do YouTube começar.
          </div>
        </div>
      )}

      {/* Collapsible Bottom Control Dock (Amp Footswitch Strip) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center max-w-[95vw]">
        <button
          onClick={() => setDockOpen((o) => !o)}
          className="flex items-center gap-1.5 px-3.5 py-1 amp-brass-plate text-neutral-950 font-display text-xs font-bold uppercase tracking-wider border border-black/80 cursor-pointer"
        >
          {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          {dockOpen ? 'Ocultar pedalboard' : 'Controles e ajustes'}
        </button>

        {dockOpen && (
          <div className="mt-1 amp-tolex border border-[#3d3423] shadow-[0_8px_28px_rgba(0,0,0,0.85)] px-4 py-2.5 flex flex-wrap items-center justify-center gap-4 text-xs">
            {!duelRoom ? (
              <>
                <button
                  onClick={() => {
                    if (isPaused) handleResume();
                    else if (isPlaying) {
                      sharedAudioEngine.pause();
                      setIsPaused(true);
                    }
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 bg-[#090a0d] border border-white/15 text-white cursor-pointer"
                >
                  {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  {isPaused ? 'Retomar' : 'Pausar'}
                </button>
                <button
                  onClick={handleRestart}
                  className="flex items-center gap-1 px-2.5 py-1 bg-[#090a0d] border border-white/15 text-neutral-200 hover:text-white cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reiniciar
                </button>
              </>
            ) : isDuelHost ? (
              <button
                onClick={() => {
                  if (hostPaused) onDuelResume?.();
                  else onDuelPause?.(getCurrentElapsedMs());
                }}
                className="flex items-center gap-1 px-2.5 py-1 bg-[#090a0d] border border-amber-500/45 text-amber-200 cursor-pointer"
              >
                {hostPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                {hostPaused ? 'Retomar Todos' : 'Pausar Party'}
              </button>
            ) : null}

            <div className="flex items-center gap-2">
              <span className="text-neutral-400">Vel.</span>
              <input
                type="range"
                min={0.7}
                max={1.6}
                step={0.1}
                value={noteSpeed}
                onChange={(e) => setNoteSpeed(Number(e.target.value))}
                className="w-20 accent-amber-500"
              />
              <span className="font-mono-tabular text-amber-300 w-8">{noteSpeed.toFixed(1)}x</span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-neutral-400">Offset</span>
              <input
                type="number"
                step={10}
                value={audioOffsetMs}
                onChange={(e) => setAudioOffsetMs(Number(e.target.value) || 0)}
                className="w-16 px-1.5 py-0.5 bg-[#090a0d] border border-white/15 text-white font-mono-tabular text-right"
              />
              <span className="text-neutral-500">ms</span>
              {!song.isBuiltIn && !song.id.startsWith('ai-local-') && (
                <button
                  type="button"
                  onClick={() => void handleSaveOffset()}
                  disabled={savingOffset}
                  className="px-2 py-0.5 text-[10px] border border-amber-500/45 text-amber-300 hover:border-amber-400 cursor-pointer disabled:opacity-50"
                >
                  {offsetSavedMsg || (savingOffset ? 'Salvando...' : 'Salvar')}
                </button>
              )}
            </div>

            <button
              onClick={() => setStrumMode((s) => !s)}
              className={`px-2.5 py-1 border cursor-pointer ${
                strumMode ? 'border-amber-500 text-amber-300 bg-amber-500/10' : 'border-white/15 text-neutral-300'
              }`}
            >
              {strumMode ? `Palhetada (${formatKeyCode(settings.controls.strumPrimary)})` : 'Tap Direto'}
            </button>

            <button
              onClick={() => externalStarPowerRef.current?.()}
              className="flex items-center gap-1 px-2.5 py-1 border border-sky-400/50 text-sky-300 hover:bg-sky-500/10 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              Star Power
            </button>

            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  sharedAudioEngine.setMuted(next);
                  onAudioSettingsChange({ muted: next });
                }}
                className="text-neutral-300 hover:text-white cursor-pointer"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  sharedAudioEngine.setVolume(v);
                  onAudioSettingsChange({ masterVolume: v, muted: v === 0 });
                }}
                className="w-16 accent-amber-500"
              />
            </div>

            <div className="flex items-center gap-1.5 w-full justify-center pt-1.5 border-t border-white/10 md:hidden">
              {FRET_CONFIG.map((f) => (
                <button
                  key={f.lane}
                  onPointerDown={() => externalLaneRef.current?.(f.lane, true)}
                  onPointerUp={() => externalLaneRef.current?.(f.lane, false)}
                  onPointerLeave={() => externalLaneRef.current?.(f.lane, false)}
                  style={{ borderColor: f.hex, color: f.hex }}
                  className="w-12 h-11 bg-[#090a0d] border-2 font-display text-lg font-bold active:opacity-70"
                >
                  {formatKeyCode(settings.controls.frets[f.lane]).slice(0, 2)}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Classic Tube Amp Head Pause / Volume Menu Modal */}
      {((isPaused && resumeCountdownSec === null) || hostPaused || localMenuOpen) && !result && (
        <div className={`absolute inset-0 flex items-center justify-center z-30 p-4 ${hostPaused || !duelRoom ? 'bg-[#090a0d]/82' : 'bg-[#090a0d]/45'}`}>
          <AmpPanel
            title={
              hostPaused
                ? 'Pausado pelo Host'
                : duelRoom
                  ? 'Menu de Áudio'
                  : 'Show Pausado'
            }
            subtitle={
              hostPaused
                ? `${duelRoom?.pausedBy ? `Pausado por ${duelRoom.pausedBy} · ` : ''}${song.title}`
                : song.title
            }
            showKnobs
            pilotColor={hostPaused ? 'ruby' : 'amber'}
            className="w-full max-w-md"
          >
            <div className="amp-grille p-6 text-center space-y-5">
              {/* Live Master Volume & Mute Control */}
              <div className="bg-[#090a0d]/85 border border-[#3d3320] px-4 py-3 text-left space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-display uppercase tracking-wider text-amber-300 font-bold">
                    Volume Master
                  </span>
                  <span className="font-mono-tabular text-neutral-200 font-semibold">
                    {muted ? 'MUDO' : `${Math.round(volume * 100)}%`}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    title={muted ? 'Ativar som' : 'Silenciar'}
                    className="p-1.5 bg-[#15171c] border border-white/15 hover:border-amber-400 text-amber-300 cursor-pointer shrink-0"
                  >
                    {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={muted ? 0 : volume}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    className="flex-1 accent-amber-500 cursor-pointer"
                  />
                </div>
                {!duelRoom ? null : !hostPaused && (
                  <p className="text-[11px] text-neutral-400 pt-0.5">
                    A partida continua em tempo real enquanto você ajusta seu áudio.
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-2.5 max-w-xs mx-auto">
                {!duelRoom ? (
                  <>
                    <button
                      onClick={handleResume}
                      className="py-2.5 bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-sm cursor-pointer border border-black/40"
                    >
                      Continuar
                    </button>
                    <button
                      onClick={handleRestart}
                      className="py-2.5 bg-[#15171c] border border-white/15 hover:border-amber-500/50 text-white text-sm cursor-pointer"
                    >
                      Reiniciar música
                    </button>
                    <button
                      onClick={() => {
                        sharedAudioEngine.stop();
                        onExit();
                      }}
                      className="py-2.5 text-neutral-300 hover:text-white text-sm cursor-pointer"
                    >
                      Voltar à biblioteca
                    </button>
                  </>
                ) : hostPaused ? (
                  <>
                    {isDuelHost ? (
                      <button
                        onClick={() => onDuelResume?.()}
                        className="py-2.5 bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-sm cursor-pointer border border-black/40"
                      >
                        Retomar para Todos
                      </button>
                    ) : (
                      <div className="py-2 px-3 bg-[#0c0d11] border border-amber-500/35 text-xs text-amber-200">
                        Aguardando o Host retomar a partida...
                      </div>
                    )}
                    <button
                      onClick={() => {
                        sharedAudioEngine.stop();
                        onExit();
                      }}
                      className="py-2.5 text-neutral-300 hover:text-white text-sm cursor-pointer"
                    >
                      Sair da sala
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() => setLocalMenuOpen(false)}
                      className="py-2.5 bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-sm cursor-pointer border border-black/40"
                    >
                      Fechar Menu
                    </button>
                    <button
                      onClick={() => {
                        sharedAudioEngine.stop();
                        onExit();
                      }}
                      className="py-2.5 text-neutral-300 hover:text-white text-sm cursor-pointer"
                    >
                      Sair da sala
                    </button>
                  </>
                )}
              </div>
            </div>
          </AmpPanel>
        </div>
      )}

      {/* Classic Tube Amp Head Results Modal */}
      {result && (
        <div className="absolute inset-0 bg-[#090a0d]/86 flex items-center justify-center z-30 p-4">
          <AmpPanel
            title={result.songTitle}
            subtitle={DIFFICULTY_LABELS[result.difficulty]}
            showKnobs
            pilotColor="amber"
            className="w-full max-w-xl"
          >
            <div className="amp-grille p-7 text-center">
              <div className="flex items-center justify-center gap-1.5 mb-3">
                {[1, 2, 3, 4, 5].map((i) => (
                  <Star
                    key={i}
                    className={`w-7 h-7 ${
                      i <= result.stars
                        ? 'text-amber-400 fill-amber-400 drop-shadow-[0_0_8px_rgba(245,158,11,0.6)]'
                        : 'text-neutral-700'
                    }`}
                  />
                ))}
              </div>

              <div className="amp-lcd px-6 py-4 inline-block min-w-[260px]">
                <div className="text-[11px] font-mono-tabular uppercase tracking-widest text-amber-500/80">
                  Pontuação Final
                </div>
                <div className="font-display text-6xl font-bold text-amber-300 leading-none mt-1 tabular-nums">
                  {result.score.toLocaleString('pt-BR')}
                </div>
              </div>

              <div className="mt-6 grid grid-cols-4 gap-3 pt-5 border-t border-white/10 font-mono-tabular bg-[#090a0d]/70 p-3">
                <div>
                  <div className="text-[11px] text-neutral-400">Precisão</div>
                  <div className="text-base font-semibold text-white">{result.accuracy.toFixed(1)}%</div>
                </div>
                <div>
                  <div className="text-[11px] text-neutral-400">Max Combo</div>
                  <div className="text-base font-semibold text-white">{result.maxCombo}</div>
                </div>
                <div>
                  <div className="text-[11px] text-neutral-400">Perfeito</div>
                  <div className="text-base font-semibold text-amber-300">{result.perfect}</div>
                </div>
                <div>
                  <div className="text-[11px] text-neutral-400">Erros</div>
                  <div className="text-base font-semibold text-red-400">{result.miss}</div>
                </div>
              </div>

              <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                {duelRoom && onReturnToDuelLobby ? (
                  <button
                    onClick={onReturnToDuelLobby}
                    className="px-6 py-2.5 bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-sm cursor-pointer"
                  >
                    {isPartyRoom ? 'Ver Pódio da Party' : 'Ver Resultado do Duelo'}
                  </button>
                ) : (
                  <>
                    <button
                      onClick={handleRestart}
                      className="px-6 py-2.5 bg-amber-500 hover:bg-amber-400 text-neutral-950 font-semibold text-sm cursor-pointer"
                    >
                      Tocar Novamente
                    </button>
                    <button
                      onClick={onExit}
                      className="px-6 py-2.5 bg-[#15171c] border border-white/15 hover:border-amber-500/50 text-white text-sm cursor-pointer"
                    >
                      Voltar à Biblioteca
                    </button>
                  </>
                )}
              </div>
            </div>
          </AmpPanel>
        </div>
      )}
    </div>
  );
};
