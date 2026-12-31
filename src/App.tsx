import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Sparkles, Edit3, Swords, BookOpen, Settings, User as UserIcon } from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import type {
  CharacterPreset,
  Difficulty,
  DuelRoomState,
  LiveHudSnapshot,
  MidiNoteEvent,
  RoomMode,
  RunResult,
  SectionMarker,
  SongChartData,
  SongMeta,
} from './types/game';
import { DIFFICULTY_LABELS, STAGE_BACKDROP_URL } from './types/game';
import { auth, googleProvider, testConnection } from './lib/firebase';
import { getBuiltInBackingNotes, getBuiltInChart, getBuiltInSongs } from './lib/builtInSongs';
import { ensureUserProfile, loadSongChart, submitRunScore } from './lib/songRepository';
import { getLocalAudioBlob, hasLocalSngBundle, saveLocalAudioBlob } from './lib/localMediaStore';
import { listSavedSngSongs, loadOrDownloadSngForPlay } from './lib/sngManager';
import { STARTER_ARCHETYPES, extractAppearance, loadActiveCharacter } from './lib/characterStore';
import { sharedAudioEngine } from './lib/audioEngine';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LibraryView } from './components/LibraryView';
import { MidiAiGeneratorView } from './components/MidiAiGeneratorView';
import { TabEditorView } from './components/TabEditorView';
import { MultiplayerDuelView } from './components/MultiplayerDuelView';
import { ArenaPlayView } from './components/ArenaPlayView';
import { SettingsView } from './components/SettingsView';
import { CharacterStudioView } from './components/CharacterStudioView';
import {
  loadGameSettings,
  saveGameSettings,
  type AudioSettings,
  type GameSettings,
} from './lib/gameSettings';
import {
  ConsoleBackStamp,
  ConsolePromptBar,
  FretIcon,
  VipBackstageBadge,
  type ConsolePromptItem,
  type FretColor,
} from './components/ConsoleChrome';

type AppTab = 'home' | 'library' | 'ai' | 'editor' | 'duel' | 'character' | 'settings' | 'play';

interface HomeMenuEntry {
  id: string;
  label: string;
  sublabel: string;
  fret: FretColor;
  icon: React.FC<{ className?: string }>;
  action: () => void;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export default function App() {
  const [tab, setTab] = useState<AppTab>('home');
  const [homeMenuIndex, setHomeMenuIndex] = useState(0);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authToast, setAuthToast] = useState('');

  // Active play session
  const [activeSong, setActiveSong] = useState<SongMeta | null>(null);
  const [activeDifficulty, setActiveDifficulty] = useState<Difficulty>('medium');
  const [activeChart, setActiveChart] = useState<SongChartData | null>(null);

  // Active editor session
  const [editorSong, setEditorSong] = useState<SongMeta | null>(null);
  const [editorDiff, setEditorDiff] = useState<Difficulty>('medium');
  const [editorNotes, setEditorNotes] = useState<SongChartData['notes']>([]);
  const [editorSections, setEditorSections] = useState<SectionMarker[]>([]);
  const [editorBacking, setEditorBacking] = useState<MidiNoteEvent[]>([]);

  // Multiplayer WebSocket state
  const [clientId] = useState(() => `cli-${Math.random().toString(36).slice(2, 10)}`);
  const [duelRoom, setDuelRoom] = useState<DuelRoomState | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [duelError, setDuelError] = useState('');
  const wsRef = useRef<WebSocket | null>(null);

  const [knownSongs, setKnownSongs] = useState<SongMeta[]>(() => getBuiltInSongs());
  const [settings, setSettings] = useState<GameSettings>(() => loadGameSettings());
  const [activeCharacter, setActiveCharacter] = useState<CharacterPreset>(STARTER_ARCHETYPES[0]);
  const [capturingKey, setCapturingKey] = useState(false);

  const handleSettingsChange = useCallback((next: GameSettings) => {
    setSettings(next);
    saveGameSettings(next);
  }, []);

  const handleAudioSettingsChange = useCallback((patch: Partial<AudioSettings>) => {
    setSettings((prev) => {
      const next: GameSettings = {
        ...prev,
        audio: { ...prev.audio, ...patch },
      };
      saveGameSettings(next);
      return next;
    });
  }, []);

  // Apply persisted audio preferences to the Web Audio engine on startup & change
  useEffect(() => {
    sharedAudioEngine.setVolume(settings.audio.masterVolume);
    sharedAudioEngine.setMuted(settings.audio.muted);
    if (settings.audio.outputDeviceId && settings.audio.outputDeviceId !== sharedAudioEngine.getOutputDevice()) {
      void sharedAudioEngine.setOutputDevice(settings.audio.outputDeviceId);
    }
  }, [settings.audio.masterVolume, settings.audio.muted, settings.audio.outputDeviceId]);

  // Initialize Firebase Auth & connection test
  useEffect(() => {
    void testConnection();
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthReady(true);
      if (u) {
        try {
          await ensureUserProfile();
        } catch (err) {
          console.error('Failed to sync profile:', err);
        }
      }
      try {
        const sngs = await listSavedSngSongs(u);
        setKnownSongs((prev) => {
          const nonSng = prev.filter((s) => !s.enchorMd5);
          return [...nonSng, ...sngs];
        });
      } catch {
        // Non-fatal
      }
      try {
        const loadedChar = await loadActiveCharacter(u);
        setActiveCharacter(loadedChar);
      } catch {
        // Keep current character
      }
    });
    return unsub;
  }, []);

  // Real-time WebSocket connection for online duels (auto-reconnect)
  useEffect(() => {
    let closedByEffect = false;
    let reconnectTimer = 0;

    const connect = () => {
      if (closedByEffect) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        setDuelError('');
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as { type: string; room?: DuelRoomState; error?: string };
          if (msg.type === 'room:state' && msg.room) {
            setDuelRoom(msg.room);
            setDuelError('');
          } else if (msg.type === 'room:error' && msg.error) {
            setDuelError(msg.error);
          }
        } catch {
          // Ignore malformed packet
        }
      };
      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByEffect) {
          reconnectTimer = window.setTimeout(connect, 2500);
        }
      };
    };

    connect();
    return () => {
      closedByEffect = true;
      window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, []);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  // Push updated character appearance into active multiplayer lobby
  useEffect(() => {
    if (duelRoom && duelRoom.status === 'lobby') {
      sendWs({ type: 'player:update', character: extractAppearance(activeCharacter) });
    }
  }, [activeCharacter, duelRoom?.code, duelRoom?.status, sendWs]);

  const launchPlaySession = useCallback(
    async (
      song: SongMeta,
      difficulty: Difficulty,
      preloadedChart?: SongChartData,
      preloadedAudio?: Blob | null,
    ) => {
      setAuthToast('');
      let effectiveSong = song;
      let effectiveDifficulty = difficulty;
      let chart = preloadedChart || null;
      let audioBlob: Blob | null = preloadedAudio ?? null;

      if (!chart && song.enchorMd5) {
        try {
          setAuthToast(`Preparando "${song.title}" (.sng)...`);
          const ready = await loadOrDownloadSngForPlay(
            {
              md5: song.enchorMd5,
              title: song.title,
              artist: song.artist,
              genre: song.genre,
              charter: song.charter,
              bpm: song.bpm,
              durationSec: song.durationSec,
              difficulties: song.difficulties,
              coverUrl: song.coverUrl,
              ownerUid: song.ownerUid,
              storageMode: song.storageMode,
            },
            difficulty,
            (p) => {
              if (p.phase === 'downloading') {
                setAuthToast(
                  p.percent !== null
                    ? `Baixando "${song.title}" (${p.percent}%)...`
                    : `Baixando "${song.title}"...`,
                );
              } else if (p.phase === 'extracting') {
                setAuthToast(`Extraindo "${song.title}" no navegador...`);
              } else {
                setAuthToast(`Salvando "${song.title}" no cache local...`);
              }
            },
          );
          effectiveSong = ready.song;
          effectiveDifficulty = ready.difficulty;
          chart = ready.chart;
          audioBlob = ready.audioBlob;
          setKnownSongs((prev) =>
            prev.map((s) => (s.id === ready.song.id ? { ...s, isCachedLocally: true } : s)),
          );
          setAuthToast('');
        } catch (err) {
          setAuthToast(
            err instanceof Error ? err.message : 'Não foi possível carregar este pacote .sng.',
          );
          return;
        }
      }

      if (!chart) {
        chart = await loadSongChart(song.id, difficulty);
      }
      if (!chart) {
        for (const d of song.difficulties) {
          chart = await loadSongChart(song.id, d);
          if (chart) break;
        }
      }
      if (!chart) {
        setAuthToast('Chart não encontrado para esta música.');
        return;
      }

      if (effectiveSong.youtubeVideoId) {
        // Real audio comes from the synced YouTube IFrame mini player
        sharedAudioEngine.clearAudioFile();
        sharedAudioEngine.setBackingNotes([]);
      } else {
        if (!audioBlob) {
          try {
            audioBlob = await getLocalAudioBlob(effectiveSong.id);
          } catch {
            audioBlob = null;
          }
        }

        if (audioBlob) {
          try {
            await sharedAudioEngine.loadAudioFile(audioBlob);
          } catch {
            sharedAudioEngine.clearAudioFile();
          }
        } else {
          sharedAudioEngine.clearAudioFile();
        }

        const backing = chart.backingNotes?.length
          ? chart.backingNotes
          : getBuiltInBackingNotes(effectiveSong.id);
        sharedAudioEngine.setBackingNotes(backing);
      }

      setActiveSong(effectiveSong);
      setActiveDifficulty(effectiveDifficulty);
      setActiveChart(chart);
      setTab('play');
    },
    [],
  );

  // Automatically enter the 3D Arena when multiplayer duel room enters countdown
  useEffect(() => {
    if (!duelRoom) return;
    if (duelRoom.status === 'countdown' && tab !== 'play') {
      const me = duelRoom.players.find((p) => p.clientId === clientId);
      const diff = me?.difficulty || 'medium';
      const song: SongMeta = duelRoom.enchorMd5
        ? {
            id: duelRoom.songId || `enchor-${duelRoom.enchorMd5}`,
            title: duelRoom.songTitle,
            artist: duelRoom.songArtist,
            genre: 'Clone Hero',
            bpm: duelRoom.bpm,
            durationSec: duelRoom.durationSec,
            difficulties: duelRoom.difficulties || ['easy', 'medium', 'hard', 'expert'],
            source: 'community',
            ownerUid: 'local',
            ownerName: 'Duelo .SNG',
            playCount: 0,
            searchTitle: `${duelRoom.songTitle} ${duelRoom.songArtist}`.toLowerCase(),
            enchorMd5: duelRoom.enchorMd5,
            ...(duelRoom.songCoverUrl ? { coverUrl: duelRoom.songCoverUrl } : {}),
            isCachedLocally: true,
          }
        : knownSongs.find((s) => s.id === duelRoom.songId) || getBuiltInSongs()[0];
      if (song) {
        void launchPlaySession(song, diff);
      }
    }
  }, [duelRoom?.status, duelRoom?.startTimestamp, clientId, knownSongs, tab, launchPlaySession]);

  const handleSignIn = async () => {
    setAuthToast('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      console.error(err);
      setAuthToast('Login cancelado ou bloqueado pelo navegador.');
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleRunFinished = useCallback(
    (result: RunResult) => {
      if (
        user &&
        !result.songId.startsWith('builtin-') &&
        !result.songId.startsWith('ai-local-') &&
        !result.songId.startsWith('editor-temp-') &&
        !result.songId.startsWith('enchor-')
      ) {
        void submitRunScore(result).catch((err) => console.error('Submit score failed:', err));
      }
    },
    [user],
  );

  const handleEditSong = async (song: SongMeta, difficulty: Difficulty) => {
    let chart: SongChartData | null = null;
    if (song.enchorMd5) {
      try {
        setAuthToast(`Abrindo "${song.title}" no editor...`);
        const ready = await loadOrDownloadSngForPlay(
          {
            md5: song.enchorMd5,
            title: song.title,
            artist: song.artist,
            genre: song.genre,
            charter: song.charter,
            bpm: song.bpm,
            durationSec: song.durationSec,
            difficulties: song.difficulties,
            coverUrl: song.coverUrl,
            ownerUid: song.ownerUid,
            storageMode: song.storageMode,
          },
          difficulty,
        );
        chart = ready.chart;
        setAuthToast('');
      } catch (err) {
        setAuthToast(err instanceof Error ? err.message : 'Erro ao abrir pacote .sng no editor.');
        return;
      }
    } else {
      chart = await loadSongChart(song.id, difficulty);
    }
    setEditorSong(song);
    setEditorDiff(chart?.difficulty || difficulty);
    setEditorNotes(chart?.notes || []);
    setEditorSections(chart?.sections || []);
    setEditorBacking(chart?.backingNotes || getBuiltInBackingNotes(song.id));
    setTab('editor');
  };

  const handleAttachAudio = async (songId: string, file: File) => {
    try {
      await saveLocalAudioBlob(songId, file);
      setAuthToast(`Áudio "${file.name}" vinculado localmente a esta música.`);
      window.setTimeout(() => setAuthToast(''), 3500);
    } catch {
      setAuthToast('Erro ao salvar arquivo de áudio local.');
    }
  };

  const handleCreateDuelForSong = (
    song: SongMeta,
    diff: Difficulty = 'medium',
    mode: RoomMode = 'party',
  ) => {
    setKnownSongs((prev) => (prev.some((s) => s.id === song.id) ? prev : [song, ...prev]));
    const sendCreate = (hasTrack: boolean) => {
      sendWs({
        type: 'room:create',
        mode,
        maxPlayers: mode === 'party' ? 4 : 2,
        clientId,
        uid: user?.uid || clientId,
        displayName: user?.displayName || 'Guitarrista',
        difficulty: diff,
        character: extractAppearance(activeCharacter),
        songId: song.id,
        songTitle: song.title,
        songArtist: song.artist,
        bpm: song.bpm,
        durationSec: song.durationSec,
        ...(song.enchorMd5 ? { enchorMd5: song.enchorMd5 } : {}),
        ...(song.coverUrl ? { songCoverUrl: song.coverUrl } : {}),
        difficulties: song.difficulties,
        hasTrack,
      });
      setTab('duel');
    };
    if (song.enchorMd5) {
      void hasLocalSngBundle(song.enchorMd5).then((cached) => sendCreate(cached));
    } else {
      sendCreate(true);
    }
  };

  const builtIns = getBuiltInSongs();
  const featuredSong = builtIns[0];

  const homeMenuItems: HomeMenuEntry[] = [
    {
      id: 'play',
      label: 'Tocar Agora',
      sublabel: featuredSong ? `${featuredSong.title} · Médio` : 'Início rápido na arena',
      fret: 'green',
      icon: Play,
      action: () => {
        if (featuredSong) void launchPlaySession(featuredSong, 'medium');
      },
    },
    {
      id: 'library',
      label: 'Setlist',
      sublabel: 'Caderno de músicas e ranking global',
      fret: 'yellow',
      icon: BookOpen,
      action: () => setTab('library'),
    },
    {
      id: 'ai',
      label: 'Gerador IA MIDI',
      sublabel: 'Converta .mid em charts jogáveis',
      fret: 'blue',
      icon: Sparkles,
      action: () => setTab('ai'),
    },
    {
      id: 'editor',
      label: 'Editor de Tab',
      sublabel: 'Grade de notas, sustains e Star Power',
      fret: 'orange',
      icon: Edit3,
      action: () => setTab('editor'),
    },
    {
      id: 'duel',
      label: 'Party & Duelo',
      sublabel: 'Até 4 jogadores online · Clone Hero .sng',
      fret: 'red',
      icon: Swords,
      action: () => setTab('duel'),
    },
    {
      id: 'character',
      label: 'Personagem 3D',
      sublabel: 'Visual, guitarra, animações mocap e fotos',
      fret: 'blue',
      icon: UserIcon,
      action: () => setTab('character'),
    },
    {
      id: 'settings',
      label: 'Configurações',
      sublabel: 'Controles, vídeo e saída de áudio',
      fret: 'green',
      icon: Settings,
      action: () => setTab('settings'),
    },
  ];

  const goHome = useCallback(() => {
    sharedAudioEngine.stop();
    setTab('home');
  }, []);

  // Global console keyboard navigation (ignores inputs/textareas/selects and inactive during Play or key remap)
  useEffect(() => {
    if (tab === 'play' || tab === 'library' || capturingKey) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;

      if (tab === 'home') {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setHomeMenuIndex((i) => (i + 1) % homeMenuItems.length);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setHomeMenuIndex((i) => (i - 1 + homeMenuItems.length) % homeMenuItems.length);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          homeMenuItems[homeMenuIndex]?.action();
        } else if (e.key === 'Tab' || e.code === 'Digit4') {
          e.preventDefault();
          setTab('library');
        } else if (e.code === 'Digit5') {
          e.preventDefault();
          setTab('ai');
        }
      } else {
        if (e.key === 'Escape') {
          e.preventDefault();
          goHome();
        } else if (e.key === 'Tab' || e.code === 'Digit4') {
          e.preventDefault();
          setTab('library');
        } else if (e.code === 'Digit5') {
          e.preventDefault();
          setTab('ai');
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tab, homeMenuIndex, homeMenuItems, goHome, capturingKey]);

  const homePrompts: ConsolePromptItem[] = [
    {
      key: 'nav',
      color: 'strum',
      label: 'Navegar',
      shortcut: '↑/↓',
      onClick: () => setHomeMenuIndex((i) => (i + 1) % homeMenuItems.length),
    },
    {
      key: 'select',
      color: 'green',
      label: 'Selecionar',
      shortcut: 'Enter',
      onClick: () => homeMenuItems[homeMenuIndex]?.action(),
    },
    {
      key: 'setlist',
      color: 'blue',
      label: 'Setlist',
      shortcut: 'Tab',
      onClick: () => setTab('library'),
    },
    {
      key: 'ai',
      color: 'orange',
      label: 'Gerador IA',
      shortcut: '5',
      onClick: () => setTab('ai'),
    },
  ];

  const studioPrompts: ConsolePromptItem[] = [
    {
      key: 'back',
      color: 'red',
      label: 'Menu Principal',
      shortcut: 'Esc',
      onClick: goHome,
    },
    {
      key: 'setlist',
      color: 'blue',
      label: 'Setlist',
      shortcut: 'Tab',
      onClick: () => {
        sharedAudioEngine.stop();
        setTab('library');
      },
    },
    {
      key: 'ai',
      color: 'orange',
      label: 'Gerador IA',
      shortcut: '5',
      onClick: () => {
        sharedAudioEngine.stop();
        setTab('ai');
      },
    },
  ];

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-[#08090C] text-[#F1F2F4] flex flex-col relative overflow-x-hidden">
        {/* Diegetic floating chrome (no website navbar on any screen) */}
        {tab !== 'play' && (
          <VipBackstageBadge
            authReady={authReady}
            user={user}
            onSignIn={() => void handleSignIn()}
            onSignOut={() => void handleSignOut()}
          />
        )}

        {(tab === 'ai' || tab === 'editor' || tab === 'duel' || tab === 'character' || tab === 'settings') && (
          <ConsoleBackStamp label="Menu Principal" onBack={goHome} />
        )}

        {authToast && (
          <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 amp-lcd border-2 border-amber-500/60 px-5 py-2 text-xs text-amber-200 flex items-center gap-4 shadow-[0_8px_24px_rgba(0,0,0,0.8)] max-w-[92vw]">
            <span className="truncate">{authToast}</span>
            <button onClick={() => setAuthToast('')} className="text-neutral-300 hover:text-white cursor-pointer shrink-0 font-semibold">
              Fechar
            </button>
          </div>
        )}

        {/* Active View */}
        <main className="flex-1 flex flex-col">
          {tab === 'home' && (
            <section className="relative flex-1 min-h-screen flex items-center overflow-hidden bg-[#08090C]">
              {/* Full-bleed dark rock stage backdrop */}
              <img
                src={STAGE_BACKDROP_URL}
                alt="Palco de rock escuro com iluminação âmbar"
                referrerPolicy="no-referrer"
                className="absolute inset-0 w-full h-full object-cover object-center scale-[1.03]"
              />
              {/* Atmospheric vignettes and dark wood/stage floor fade */}
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-r from-[#080604]/95 via-[#0b0907]/72 to-[#080604]/45"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-[#080604]/95 via-transparent to-[#080604]/65"
              />

              <div className="relative z-10 w-full max-w-[1320px] mx-auto px-6 sm:px-10 pt-14 pb-24 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
                {/* Left: Gothic Logo + GH3 Vertical Console Menu */}
                <div className="lg:col-span-7 flex flex-col items-start">
                  <div className="mb-8 sm:mb-10 select-none">
                    <h1
                      className="font-gothic text-[clamp(3.8rem,9vw,6.8rem)] leading-[0.88] text-[#f3e3b8] tracking-wide"
                      style={{
                        textShadow: '3px 4px 0px #8f1d17, 0 10px 30px rgba(0,0,0,0.95)',
                      }}
                    >
                      RiffForge
                    </h1>
                    <div className="mt-2 inline-flex items-center gap-2 px-3 py-0.5 bg-[#8f1d17] text-[#f6ebd0] font-display text-xs sm:text-sm font-bold uppercase tracking-[0.22em] -skew-x-6 shadow-[0_4px_12px_rgba(0,0,0,0.7)]">
                      <span>Arena 3D</span>
                      <span aria-hidden="true" className="opacity-60">·</span>
                      <span>Estúdio de Rock</span>
                    </div>
                  </div>

                  {/* Skewed Vertical Menu Stack */}
                  <nav aria-label="Menu principal" className="w-full max-w-md space-y-2.5">
                    {homeMenuItems.map((item, idx) => {
                      const active = idx === homeMenuIndex;
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          onMouseEnter={() => setHomeMenuIndex(idx)}
                          onFocus={() => setHomeMenuIndex(idx)}
                          onClick={item.action}
                          className={`w-full group text-left px-5 py-3 flex items-center gap-4 border-l-4 transition-all duration-150 cursor-pointer ${
                            active
                              ? 'gh-menu-item-active bg-gradient-to-r from-[#8f1d17]/95 via-[#2a1710]/90 to-transparent border-[#f5c84c] text-[#fff6dc]'
                              : 'gh-menu-item bg-[#0b0a09]/55 hover:bg-[#1a140f]/80 border-white/15 text-neutral-300 hover:text-amber-100'
                          }`}
                        >
                          <FretIcon color={item.fret} size="md" />
                          <div className="min-w-0 flex-1">
                            <div className="font-display text-3xl sm:text-4xl font-bold uppercase leading-none tracking-wide flex items-center gap-2.5">
                              <span>{item.label}</span>
                              {active && <Icon className="w-5 h-5 text-[#f5c84c] shrink-0" />}
                            </div>
                            <div
                              className={`text-xs mt-1 truncate ${
                                active ? 'text-amber-100/90' : 'text-neutral-400'
                              }`}
                            >
                              {item.sublabel}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </nav>
                </div>

                {/* Right: Compact Rock Poster / Quick-Play Featured Track */}
                {featuredSong && (
                  <div className="lg:col-span-5 flex justify-start lg:justify-end">
                    <div className="relative w-full max-w-[330px] rotate-[1.8deg] hover:rotate-0 transition-transform duration-300">
                      {/* Masking tape holding poster */}
                      <div
                        aria-hidden="true"
                        className="gh-tape absolute -top-3 left-1/2 -translate-x-1/2 w-24 h-6 -rotate-2 z-20"
                      />
                      <div className="gh-note-card p-3 border-2 border-[#231910] text-neutral-950">
                        <div className="aspect-[4/3] overflow-hidden border-2 border-[#1e160e] bg-neutral-950 relative">
                          <img
                            src={featuredSong.coverUrl}
                            alt={featuredSong.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-3 pt-6 pb-2 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-amber-200">
                            <span>{featuredSong.genre}</span>
                            <span className="font-mono-tabular">{featuredSong.bpm} BPM</span>
                          </div>
                        </div>

                        <div className="pt-3 pb-1">
                          <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#8f1d17]">
                            Show em Destaque
                          </div>
                          <h2 className="font-gothic text-3xl leading-tight text-[#17110b] mt-0.5 truncate">
                            {featuredSong.title}
                          </h2>
                          <p className="text-xs font-semibold text-[#4a3b2c] uppercase tracking-wider truncate">
                            {featuredSong.artist}
                          </p>
                        </div>

                        <div className="mt-3 flex items-center gap-2">
                          <button
                            onClick={() => void launchPlaySession(featuredSong, 'medium')}
                            className="flex-1 flex items-center justify-center gap-2 py-2 bg-[#1a130d] hover:bg-[#8f1d17] text-[#f5e7c2] font-display text-base font-bold uppercase tracking-wider transition-colors cursor-pointer"
                          >
                            <FretIcon color="green" size="sm" />
                            <span>{DIFFICULTY_LABELS.medium}</span>
                          </button>
                          <button
                            onClick={() => void launchPlaySession(featuredSong, 'expert')}
                            className="px-3 py-2 border-2 border-[#1a130d] hover:bg-[#1a130d] hover:text-[#f5e7c2] text-[#1a130d] font-display text-base font-bold uppercase tracking-wider transition-colors cursor-pointer"
                          >
                            Expert
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {tab === 'library' && (
            <LibraryView
              user={user}
              onBackToMenu={goHome}
              onPlaySong={(s, d) => {
                setKnownSongs((prev) => (prev.some((x) => x.id === s.id) ? prev : [s, ...prev]));
                void launchPlaySession(s, d);
              }}
              onEditSong={(s, d) => void handleEditSong(s, d)}
              onCreateDuel={(s) => handleCreateDuelForSong(s)}
              onAttachAudio={(id, f) => void handleAttachAudio(id, f)}
              onSngDeleted={(id) => {
                setKnownSongs((prev) => prev.filter((x) => x.id !== id));
              }}
            />
          )}

          {tab === 'ai' && (
            <MidiAiGeneratorView
              user={user}
              onPlayGenerated={(song, diff, chart, blob) => {
                setKnownSongs((prev) => (prev.some((x) => x.id === song.id) ? prev : [song, ...prev]));
                void launchPlaySession(song, diff, chart, blob);
              }}
              onEditGenerated={(song, diff, chart) => {
                setEditorSong(song);
                setEditorDiff(diff);
                setEditorNotes(chart.notes);
                setEditorSections(chart.sections);
                setEditorBacking(chart.backingNotes || []);
                setTab('editor');
              }}
              onPublished={(song) => {
                setKnownSongs((prev) => (prev.some((x) => x.id === song.id) ? prev : [song, ...prev]));
              }}
            />
          )}

          {tab === 'editor' && (
            <TabEditorView
              user={user}
              initialSong={editorSong}
              initialDifficulty={editorDiff}
              initialNotes={
                editorNotes.length ? editorNotes : getBuiltInChart(builtIns[0].id, 'medium')?.notes || []
              }
              initialSections={
                editorSections.length ? editorSections : getBuiltInChart(builtIns[0].id, 'medium')?.sections || []
              }
              initialBackingNotes={
                editorBacking.length ? editorBacking : getBuiltInBackingNotes(builtIns[0].id)
              }
              onTestPlay={(song, diff, notes, sections) => {
                void launchPlaySession(song, diff, {
                  songId: song.id,
                  difficulty: diff,
                  audioSyncOffsetMs: 0,
                  notes,
                  sections,
                  backingNotes: editorBacking,
                });
              }}
              onPublished={(song) => {
                setKnownSongs((prev) => (prev.some((x) => x.id === song.id) ? prev : [song, ...prev]));
              }}
            />
          )}

          {tab === 'duel' && (
            <MultiplayerDuelView
              clientId={clientId}
              room={duelRoom}
              wsConnected={wsConnected}
              errorMsg={duelError}
              availableSongs={knownSongs}
              onCreateRoom={(song, diff, mode) => handleCreateDuelForSong(song, diff, mode)}
              onJoinRoom={(code, diff) => {
                sendWs({
                  type: 'room:join',
                  code,
                  clientId,
                  uid: user?.uid || clientId,
                  displayName: user?.displayName || 'Desafiante',
                  difficulty: diff,
                  character: extractAppearance(activeCharacter),
                });
              }}
              onLeaveRoom={() => {
                sendWs({ type: 'room:leave' });
                setDuelRoom(null);
              }}
              onSelectSong={(song) => {
                setKnownSongs((prev) => (prev.some((s) => s.id === song.id) ? prev : [song, ...prev]));
                const sendSelect = (hasTrack: boolean) => {
                  sendWs({
                    type: 'room:song',
                    songId: song.id,
                    songTitle: song.title,
                    songArtist: song.artist,
                    bpm: song.bpm,
                    durationSec: song.durationSec,
                    ...(song.enchorMd5 ? { enchorMd5: song.enchorMd5 } : { enchorMd5: null }),
                    ...(song.coverUrl ? { songCoverUrl: song.coverUrl } : { songCoverUrl: null }),
                    difficulties: song.difficulties,
                    hasTrack,
                  });
                };
                if (song.enchorMd5) {
                  void hasLocalSngBundle(song.enchorMd5).then((cached) => sendSelect(cached));
                } else {
                  sendSelect(true);
                }
              }}
              onUpdatePlayer={(updates) => {
                sendWs({ type: 'player:update', ...updates });
              }}
              onStartDuel={() => {
                sendWs({ type: 'room:start' });
              }}
              onRematch={() => {
                sendWs({ type: 'room:rematch' });
              }}
            />
          )}

          {tab === 'character' && (
            <CharacterStudioView
              user={user}
              activeCharacter={activeCharacter}
              onActiveCharacterChange={setActiveCharacter}
            />
          )}

          {tab === 'settings' && (
            <SettingsView
              settings={settings}
              onChange={handleSettingsChange}
              onCapturingKeyChange={setCapturingKey}
            />
          )}

          {tab === 'play' && activeSong && activeChart && (
            <ArenaPlayView
              song={activeSong}
              difficulty={activeDifficulty}
              chart={activeChart}
              duelRoom={duelRoom}
              clientId={clientId}
              settings={settings}
              activeCharacter={extractAppearance(activeCharacter)}
              onAudioSettingsChange={handleAudioSettingsChange}
              onExit={() => {
                sharedAudioEngine.stop();
                if (duelRoom) {
                  sendWs({ type: 'room:leave' });
                  setDuelRoom(null);
                  setTab('duel');
                } else {
                  setTab('library');
                }
              }}
              onRunFinished={handleRunFinished}
              onDuelScoreUpdate={(snap: LiveHudSnapshot) => {
                sendWs({
                  type: 'score:update',
                  score: snap.score,
                  combo: snap.combo,
                  maxCombo: snap.maxCombo,
                  accuracy: snap.accuracy,
                  rockMeter: snap.rockMeter,
                  starPowerActive: snap.starPowerActive,
                });
              }}
              onDuelFinish={(snap: LiveHudSnapshot) => {
                sendWs({
                  type: 'song:finish',
                  score: snap.score,
                  maxCombo: snap.maxCombo,
                  accuracy: snap.accuracy,
                });
              }}
              onDuelPause={(elapsedMs) => {
                sendWs({ type: 'room:pause', elapsedMs });
              }}
              onDuelResume={() => {
                sendWs({ type: 'room:resume' });
              }}
              onReturnToDuelLobby={() => {
                sharedAudioEngine.stop();
                setTab('duel');
              }}
            />
          )}
        </main>

        {/* Bottom metallic console fret-prompt bar (Library renders its own synchronized bar) */}
        {tab === 'home' && <ConsolePromptBar items={homePrompts} />}
        {(tab === 'ai' || tab === 'editor' || tab === 'duel' || tab === 'character' || tab === 'settings') && (
          <ConsolePromptBar items={studioPrompts} />
        )}
      </div>
    </ErrorBoundary>
  );
}
