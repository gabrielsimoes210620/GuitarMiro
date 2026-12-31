import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Edit3, Swords, Trash2, Trophy, Search, Upload, RefreshCw, Youtube, Disc3, Cloud, HardDrive } from 'lucide-react';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import type { Difficulty, LeaderboardEntry, SongMeta, SongSource } from '../types/game';
import { COVER_HEAVY_URL, COVER_TUBE_URL, DIFFICULTY_LABELS } from '../types/game';
import { getBuiltInSongs } from '../lib/builtInSongs';
import {
  deleteCloudSong,
  fetchCloudSongsPage,
  fetchLeaderboard,
  seedOfficialSongsToCloud,
} from '../lib/songRepository';
import { deleteSavedSng, listSavedSngSongs } from '../lib/sngManager';
import type { User } from 'firebase/auth';
import {
  ConsolePromptBar,
  FretIcon,
  PaperclipProp,
  type ConsolePromptItem,
  type FretColor,
} from './ConsoleChrome';

interface LibraryViewProps {
  user: User | null;
  onBackToMenu: () => void;
  onPlaySong: (song: SongMeta, difficulty: Difficulty) => void;
  onEditSong: (song: SongMeta, difficulty: Difficulty) => void;
  onCreateDuel: (song: SongMeta) => void;
  onAttachAudio: (songId: string, file: File) => void;
  onSngDeleted?: (songId: string) => void;
}

const SOURCE_TABS: {
  id: SongSource | 'all' | 'mine';
  label: string;
  tierHeading: string;
  fret: FretColor;
  tabBg: string;
  tabText: string;
}[] = [
  {
    id: 'all',
    label: 'Todas',
    tierHeading: '1. REPERTÓRIO PRINCIPAL',
    fret: 'yellow',
    tabBg: 'bg-[#e6d4a8]',
    tabText: 'text-[#1c150e]',
  },
  {
    id: 'official',
    label: 'Oficiais',
    tierHeading: '2. FAIXAS OFICIAIS',
    fret: 'green',
    tabBg: 'bg-[#c9d7bd]',
    tabText: 'text-[#162012]',
  },
  {
    id: 'ai',
    label: 'IA MIDI',
    tierHeading: '3. ARQUIVO IA MIDI',
    fret: 'blue',
    tabBg: 'bg-[#b9cfd4]',
    tabText: 'text-[#121f24]',
  },
  {
    id: 'community',
    label: 'Comunidade',
    tierHeading: '4. SETLIST COMUNIDADE',
    fret: 'orange',
    tabBg: 'bg-[#d9be9f]',
    tabText: 'text-[#24170c]',
  },
  {
    id: 'mine',
    label: 'Minhas',
    tierHeading: '5. MEU CADERNO',
    fret: 'red',
    tabBg: 'bg-[#d6b3ae]',
    tabText: 'text-[#241110]',
  },
];

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  user,
  onBackToMenu,
  onPlaySong,
  onEditSong,
  onCreateDuel,
  onAttachAudio,
  onSngDeleted,
}) => {
  const [sourceFilter, setSourceFilter] = useState<SongSource | 'all' | 'mine'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [cloudSongs, setCloudSongs] = useState<SongMeta[]>([]);
  const [savedSngs, setSavedSngs] = useState<SongMeta[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [seeding, setSeeding] = useState(false);
  const [seedInfo, setSeedInfo] = useState('');

  const [selectedSong, setSelectedSong] = useState<SongMeta | null>(() => getBuiltInSongs()[0] || null);
  const [selectedDiff, setSelectedDiff] = useState<Difficulty>('medium');
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [lbLoading, setLbLoading] = useState(false);
  const rowRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const builtInSongs = getBuiltInSongs();

  const loadSavedSngs = useCallback(async () => {
    try {
      const list = await listSavedSngSongs(user);
      setSavedSngs(list);
    } catch {
      // Non-fatal; cloud songs remain available
    }
  }, [user]);

  useEffect(() => {
    void loadSavedSngs();
  }, [loadSavedSngs]);

  const loadCloudPage = useCallback(
    async (reset: boolean, currentCursor: QueryDocumentSnapshot | null) => {
      setLoading(true);
      setErrorMsg('');
      try {
        if (sourceFilter === 'mine' && !user) {
          setCloudSongs([]);
          setCursor(null);
          setHasMore(false);
          await loadSavedSngs();
          return;
        }
        const res = await fetchCloudSongsPage({
          sourceFilter,
          searchQuery: searchTerm,
          cursor: reset ? null : currentCursor,
        });
        setCloudSongs((prev) => (reset ? res.songs : [...prev, ...res.songs]));
        setCursor(res.lastCursor);
        setHasMore(res.hasMore);
        if (sourceFilter === 'mine' && reset) {
          await loadSavedSngs();
        }
      } catch (err) {
        console.error(err);
        setErrorMsg('Não foi possível consultar a nuvem agora. As faixas embutidas continuam disponíveis.');
      } finally {
        setLoading(false);
      }
    },
    [sourceFilter, searchTerm, user, loadSavedSngs],
  );

  // Debounce search query
  useEffect(() => {
    const t = window.setTimeout(() => setSearchTerm(searchInput), 280);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    void loadCloudPage(true, null);
  }, [loadCloudPage]);

  // Load leaderboard when selected song or difficulty changes
  useEffect(() => {
    if (!selectedSong || selectedSong.isBuiltIn || selectedSong.enchorMd5) {
      setLeaderboard([]);
      return;
    }
    let active = true;
    setLbLoading(true);
    fetchLeaderboard(selectedSong.id, selectedDiff)
      .then((entries) => {
        if (active) setLeaderboard(entries);
      })
      .catch(() => {
        if (active) setLeaderboard([]);
      })
      .finally(() => {
        if (active) setLbLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedSong, selectedDiff]);

  const cloudOfficialSlugs = new Set(
    cloudSongs
      .filter((s) => s.id.startsWith('official-'))
      .map((s) => s.id.replace(/^official-/, '')),
  );

  const filteredBuiltIns = builtInSongs.filter((s) => {
    if (sourceFilter === 'community' || sourceFilter === 'ai' || sourceFilter === 'mine') return false;
    const slug = s.id.replace(/^builtin-/, '');
    if (cloudOfficialSlugs.has(slug)) return false;
    if (!searchTerm.trim()) return true;
    return s.searchTitle.includes(searchTerm.trim().toLowerCase());
  });

  const filteredSavedSngs =
    sourceFilter === 'mine'
      ? savedSngs.filter((s) => {
          if (!searchTerm.trim()) return true;
          const needle = searchTerm.trim().toLowerCase();
          return (
            s.searchTitle.includes(needle) ||
            s.title.toLowerCase().includes(needle) ||
            s.artist.toLowerCase().includes(needle)
          );
        })
      : [];

  const combinedSongs = [...filteredBuiltIns, ...filteredSavedSngs, ...cloudSongs];

  // Keep selectedSong valid when filter/search changes
  useEffect(() => {
    if (combinedSongs.length === 0) return;
    if (!selectedSong || !combinedSongs.some((s) => s.id === selectedSong.id)) {
      const next = combinedSongs[0];
      setSelectedSong(next);
      if (!next.difficulties.includes(selectedDiff)) {
        setSelectedDiff(next.difficulties[0] || 'medium');
      }
    }
  }, [combinedSongs, selectedSong, selectedDiff]);

  const cycleSourceTab = useCallback(() => {
    const idx = SOURCE_TABS.findIndex((t) => t.id === sourceFilter);
    const next = SOURCE_TABS[(idx + 1) % SOURCE_TABS.length];
    setSourceFilter(next.id);
  }, [sourceFilter]);

  const stepSelection = useCallback(
    (delta: number) => {
      if (combinedSongs.length === 0) return;
      const curIdx = selectedSong ? combinedSongs.findIndex((s) => s.id === selectedSong.id) : -1;
      const nextIdx = (curIdx + delta + combinedSongs.length) % combinedSongs.length;
      const next = combinedSongs[nextIdx];
      setSelectedSong(next);
      if (!next.difficulties.includes(selectedDiff)) {
        setSelectedDiff(next.difficulties[0] || 'medium');
      }
      rowRefs.current.get(next.id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    },
    [combinedSongs, selectedSong, selectedDiff],
  );

  // GH3 console keyboard shortcuts inside Setlist
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        stepSelection(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        stepSelection(-1);
      } else if (e.key === 'Enter' && selectedSong) {
        e.preventDefault();
        onPlaySong(selectedSong, selectedDiff);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onBackToMenu();
      } else if (e.key === 'Tab' || e.code === 'Digit4') {
        e.preventDefault();
        cycleSourceTab();
      } else if (e.code === 'Digit5' && selectedSong) {
        e.preventDefault();
        onCreateDuel(selectedSong);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stepSelection, selectedSong, selectedDiff, onPlaySong, onBackToMenu, cycleSourceTab, onCreateDuel]);

  const handleSeedCloud = async () => {
    if (!user) {
      setSeedInfo('Entre com sua conta Google no Passe VIP para publicar as faixas oficiais na nuvem.');
      return;
    }
    setSeeding(true);
    setSeedInfo('');
    try {
      const count = await seedOfficialSongsToCloud();
      setSeedInfo(`${count} faixas oficiais publicadas na nuvem com ranking ativo.`);
      await loadCloudPage(true, null);
    } catch (err) {
      setSeedInfo(err instanceof Error ? err.message : 'Erro ao publicar pacote oficial.');
    } finally {
      setSeeding(false);
    }
  };

  const handleDelete = async (song: SongMeta) => {
    try {
      if (song.enchorMd5) {
        await deleteSavedSng(song.enchorMd5, user);
        setSavedSngs((prev) => prev.filter((s) => s.id !== song.id));
        onSngDeleted?.(song.id);
      } else {
        await deleteCloudSong(song.id);
        setCloudSongs((prev) => prev.filter((s) => s.id !== song.id));
      }
      if (selectedSong?.id === song.id) {
        setSelectedSong(builtInSongs[0] || null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao excluir música.');
    }
  };

  const activeTabMeta = SOURCE_TABS.find((t) => t.id === sourceFilter) || SOURCE_TABS[0];

  const promptItems: ConsolePromptItem[] = [
    {
      key: 'nav',
      color: 'strum',
      label: 'Navegar',
      shortcut: '↑/↓',
      onClick: () => stepSelection(1),
    },
    {
      key: 'play',
      color: 'green',
      label: 'Tocar',
      shortcut: 'Enter',
      onClick: selectedSong ? () => onPlaySong(selectedSong, selectedDiff) : undefined,
    },
    {
      key: 'back',
      color: 'red',
      label: 'Voltar',
      shortcut: 'Esc',
      onClick: onBackToMenu,
    },
    {
      key: 'tabs',
      color: 'blue',
      label: 'Abas',
      shortcut: 'Tab',
      onClick: cycleSourceTab,
    },
    {
      key: 'duel',
      color: 'orange',
      label: 'Duelo',
      shortcut: '5',
      onClick: selectedSong ? () => onCreateDuel(selectedSong) : undefined,
    },
  ];

  return (
    <div className="gh-wood-bg min-h-screen w-full relative overflow-x-hidden pt-8 sm:pt-10 pb-24 px-3 sm:px-6 lg:px-8">
      {/* Decorative scratched guitar pick / stage prop accent on dark wood */}
      <div
        aria-hidden="true"
        className="hidden xl:block pointer-events-none fixed bottom-20 right-10 w-16 h-16 rounded-full border-4 border-[#1a110b] bg-gradient-to-br from-[#c99e7e] via-[#8c6448] to-[#3f2818] opacity-55 shadow-[0_8px_20px_rgba(0,0,0,0.85)]"
      />

      <div className="max-w-[1260px] mx-auto relative">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-4 items-start">
          {/* LEFT: Torn Lined Notebook Folder with Peeking Colored Tabs */}
          <div className="lg:col-span-8 relative">
            {/* Top Peeking Binder Folder Tabs */}
            <div className="flex items-end gap-1 sm:gap-2 pl-4 sm:pl-10 pr-2 -mb-6 relative z-10 overflow-x-auto pb-1">
              {SOURCE_TABS.map((tab, idx) => {
                const isActive = sourceFilter === tab.id;
                const tiltClass =
                  idx % 2 === 0 ? '-rotate-[1.2deg]' : 'rotate-[1.2deg]';
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSourceFilter(tab.id)}
                    className={`gh-tab-torn ${tab.tabBg} ${tab.tabText} px-3.5 sm:px-5 pt-2.5 pb-6 flex items-center gap-1.5 sm:gap-2 font-display font-bold uppercase tracking-wide text-xs sm:text-sm shadow-[0_-4px_12px_rgba(0,0,0,0.45)] transition-transform cursor-pointer shrink-0 ${tiltClass} ${
                      isActive
                        ? '-translate-y-2 z-20 brightness-105 ring-2 ring-[#1c150e]/40'
                        : 'translate-y-1 opacity-85 hover:opacity-100 hover:-translate-y-0.5'
                    }`}
                  >
                    <FretIcon color={tab.fret} size="sm" />
                    <span className="whitespace-nowrap">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Main Torn Cream Notebook Paper Sheet */}
            <div className="gh-paper-sheet gh-paper-torn-top relative z-20 lg:-rotate-[0.6deg] pl-[58px] sm:pl-[68px] pr-5 sm:pr-8 pt-14 sm:pt-16 pb-10 min-h-[560px]">
              {/* Gothic Setlist Header + Compact Inked Search & Cloud Controls */}
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-3 border-b-2 border-[#231910]/25">
                <div>
                  <h1
                    className="font-gothic text-[clamp(3.1rem,6vw,4.5rem)] leading-[0.86] text-[#17110b] select-none"
                    style={{ textShadow: '2px 2px 0px rgba(143, 29, 23, 0.28)' }}
                  >
                    Setlist
                  </h1>
                  <div className="mt-1.5 font-display text-lg sm:text-xl font-bold uppercase tracking-[0.06em] text-[#9c241b]">
                    {activeTabMeta.tierHeading}
                    <span className="ml-2 font-mono-tabular text-xs font-semibold text-[#5a4632]">
                      ({combinedSongs.length})
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  <button
                    onClick={handleSeedCloud}
                    disabled={seeding}
                    className="px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider bg-[#1c150e] hover:bg-[#8f1d17] text-[#f4e7c3] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {seeding ? 'Publicando pack...' : 'Publicar Pack na Nuvem (10)'}
                  </button>
                  <button
                    onClick={() => void loadCloudPage(true, null)}
                    className="p-1.5 bg-[#1c150e]/10 hover:bg-[#1c150e] text-[#1c150e] hover:text-[#f4e7c3] border border-[#1c150e]/40 transition-colors cursor-pointer"
                    title="Atualizar biblioteca"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {/* Search Stamp Box */}
              <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-3.5 h-3.5 text-[#5c4632] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Buscar título, artista ou gênero..."
                    className="w-full pl-8 pr-3 py-1.5 text-sm bg-[#f5ecd0]/75 border-2 border-[#2a1f14]/55 text-[#17110b] placeholder:text-[#6e5a44] focus:border-[#9c241b] focus:bg-[#fbf5e2] focus:outline-none"
                  />
                </div>
                {seedInfo && (
                  <div className="text-xs font-semibold text-[#7a1e16] bg-[#f6e8c3]/80 border border-[#9c241b]/40 px-2.5 py-1">
                    {seedInfo}
                  </div>
                )}
              </div>

              {sourceFilter === 'mine' && !user && (
                <div className="mt-3 px-3 py-2 bg-[#f5ecd0]/75 border border-[#8f1d17]/35 text-xs font-medium text-[#3b2e21]">
                  Exibindo músicas <strong>.sng</strong> salvas no cache local deste navegador. Entre com sua conta Google no Passe VIP para sincronizar a lista privada entre dispositivos.
                </div>
              )}

              {errorMsg && (
                <div className="mt-3 px-3 py-2 bg-[#7a1e16]/15 border border-[#7a1e16]/50 text-xs font-semibold text-[#6e150e]">
                  {errorMsg}
                </div>
              )}

              {/* Ruled Setlist Rows */}
              <div className="mt-4 space-y-1 max-h-[430px] overflow-y-auto pr-1">
                {combinedSongs.map((song, idx) => {
                  const isSelected = selectedSong?.id === song.id;
                  const mins = Math.floor(song.durationSec / 60);
                  const secs = String(Math.floor(song.durationSec % 60)).padStart(2, '0');
                  return (
                    <button
                      key={song.id}
                      ref={(el) => {
                        if (el) rowRefs.current.set(song.id, el);
                        else rowRefs.current.delete(song.id);
                      }}
                      onClick={() => {
                        setSelectedSong(song);
                        if (!song.difficulties.includes(selectedDiff)) {
                          setSelectedDiff(song.difficulties[0] || 'medium');
                        }
                      }}
                      onDoubleClick={() => onPlaySong(song, selectedDiff)}
                      className={`w-full text-left px-3 py-2 transition-all cursor-pointer flex items-center justify-between gap-3 ${
                        isSelected
                          ? 'gh-marker-active text-[#f7eccd] -rotate-[0.4deg]'
                          : 'text-[#1c150e] hover:bg-[#1c150e]/10 border-b border-[#365c86]/20'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`font-mono-tabular text-xs font-bold w-6 shrink-0 ${
                            isSelected ? 'text-[#f2c95d]' : 'text-[#7c221b]'
                          }`}
                        >
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0">
                          <div className="font-display text-xl sm:text-2xl font-bold leading-tight truncate flex items-center gap-2">
                            <span className="truncate">{song.title}</span>
                            {song.enchorMd5 && (
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider shrink-0 ${
                                  isSelected
                                    ? 'bg-[#2a5438] text-[#ecffe9]'
                                    : 'bg-[#2a5438]/15 text-[#1f422b] border border-[#2a5438]/40'
                                }`}
                              >
                                <Disc3 className="w-2.5 h-2.5" />
                                .SNG
                              </span>
                            )}
                            {song.youtubeVideoId && (
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider shrink-0 ${
                                  isSelected
                                    ? 'bg-[#8f1d17] text-[#fff3d2]'
                                    : 'bg-[#8f1d17]/15 text-[#8f1d17] border border-[#8f1d17]/35'
                                }`}
                              >
                                <Youtube className="w-2.5 h-2.5" />
                                YT
                              </span>
                            )}
                          </div>
                          <div
                            className={`text-[11px] font-semibold uppercase tracking-[0.06em] truncate ${
                              isSelected ? 'text-[#dfd0ad]' : 'text-[#4e3e2f]'
                            }`}
                          >
                            {song.artist}
                            <span aria-hidden="true" className="mx-1.5 opacity-60">·</span>
                            <span>{song.genre}</span>
                            <span aria-hidden="true" className="mx-1.5 opacity-60">·</span>
                            <span>
                              {song.enchorMd5
                                ? song.isCachedLocally
                                  ? song.storageMode === 'cloud'
                                    ? 'Nuvem + Cache'
                                    : 'Cache Local'
                                  : 'Nuvem (Baixar áudio)'
                                : song.source === 'ai'
                                  ? 'IA MIDI'
                                  : song.source === 'official'
                                    ? 'Oficial'
                                    : 'Comunidade'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="text-right font-mono-tabular shrink-0 leading-tight">
                        <div className={`text-xs font-bold ${isSelected ? 'text-[#f2c95d]' : 'text-[#2b2016]'}`}>
                          {song.bpm} BPM
                        </div>
                        <div className={`text-[10px] ${isSelected ? 'text-[#e3d2ab]' : 'text-[#5b4938]'}`}>
                          {mins}:{secs}
                        </div>
                      </div>
                    </button>
                  );
                })}

                {!loading && combinedSongs.length === 0 && (
                  <div className="py-12 text-center text-sm font-semibold text-[#4e3e2f]">
                    Nenhuma música encontrada neste caderno. Experimente importar um MIDI no Gerador IA.
                  </div>
                )}
              </div>

              {hasMore && (
                <div className="mt-5 pt-3 border-t border-[#2a1f14]/25 text-center">
                  <button
                    onClick={() => void loadCloudPage(false, cursor)}
                    disabled={loading}
                    className="px-5 py-2 text-xs font-bold uppercase tracking-wider bg-[#1c150e] hover:bg-[#8f1d17] text-[#f5e7c2] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {loading ? 'Carregando...' : 'Carregar mais músicas'}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: Paperclipped Album/Play Card + Taped Leaderboard Slip */}
          <div className="lg:col-span-4 lg:-ml-6 pt-2 lg:pt-14 space-y-6 relative z-30">
            {selectedSong && (
              <div className="relative lg:rotate-[1.8deg] hover:rotate-0 transition-transform duration-300">
                {/* Metallic Paperclip overlapping the notebook edge */}
                <PaperclipProp className="hidden lg:block w-8 h-20 absolute -left-5 top-8 z-40 -rotate-12" />

                <div className="gh-note-card border-2 border-[#1f1710] p-4 sm:p-5 text-[#1a130d]">
                  <div className="flex items-start gap-3.5">
                    <img
                      src={selectedSong.coverUrl || COVER_HEAVY_URL || COVER_TUBE_URL}
                      alt={selectedSong.title}
                      referrerPolicy="no-referrer"
                      className="w-20 h-20 object-cover border-2 border-[#1c150e] shrink-0 shadow-[0_4px_10px_rgba(0,0,0,0.45)]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#8f1d17] flex flex-wrap items-center gap-1.5">
                        {selectedSong.enchorMd5 && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[#1f422b] text-[#ecffe9] text-[9px]">
                            {selectedSong.storageMode === 'cloud' ? (
                              <Cloud className="w-2.5 h-2.5" />
                            ) : (
                              <HardDrive className="w-2.5 h-2.5" />
                            )}
                            {selectedSong.isCachedLocally ? 'SNG · Pronto offline' : 'SNG · Baixar ao tocar'}
                          </span>
                        )}
                        {selectedSong.youtubeVideoId && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 bg-[#8f1d17] text-[#fff3d2] text-[9px]">
                            <Youtube className="w-2.5 h-2.5" />
                            YouTube
                          </span>
                        )}
                        <span>{selectedSong.genre}</span>
                        <span aria-hidden="true" className="opacity-60">·</span>
                        <span className="font-mono-tabular">{selectedSong.bpm} BPM</span>
                      </div>
                      <h2 className="font-gothic text-3xl leading-none text-[#17110b] mt-1 truncate">
                        {selectedSong.title}
                      </h2>
                      <p className="text-xs font-semibold text-[#4a3a2a] mt-1 truncate">
                        {selectedSong.artist}
                      </p>
                      <p className="text-[10px] uppercase tracking-wider text-[#66523e] mt-0.5 truncate">
                        por {selectedSong.ownerName}
                      </p>
                    </div>
                  </div>

                  {/* Difficulty Selector Stamps */}
                  <div className="mt-4">
                    <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#5c4936] mb-1.5">
                      Dificuldade
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(['easy', 'medium', 'hard', 'expert'] as Difficulty[]).map((d) => {
                        const available = selectedSong.difficulties.includes(d);
                        const active = selectedDiff === d;
                        return (
                          <button
                            key={d}
                            disabled={!available}
                            onClick={() => setSelectedDiff(d)}
                            className={`py-1.5 text-[11px] font-display font-bold uppercase tracking-wider border-2 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                              active
                                ? 'bg-[#8f1d17] border-[#1c150e] text-[#fff3d2]'
                                : 'bg-[#f4e7c6]/75 border-[#1c150e]/45 text-[#1c150e] hover:border-[#1c150e]'
                            }`}
                          >
                            {DIFFICULTY_LABELS[d]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Primary Action Buttons */}
                  <div className="mt-4 flex gap-2">
                    <button
                      onClick={() => onPlaySong(selectedSong, selectedDiff)}
                      className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 bg-[#17110b] hover:bg-[#8f1d17] text-[#f7eccd] font-display text-lg font-bold uppercase tracking-wider transition-colors shadow-[0_4px_12px_rgba(0,0,0,0.4)] cursor-pointer"
                    >
                      <FretIcon color="green" size="sm" />
                      <span>Tocar Agora</span>
                    </button>
                    <button
                      onClick={() => onCreateDuel(selectedSong)}
                      className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-[#f2e4c2] hover:bg-[#17110b] hover:text-[#f7eccd] text-[#17110b] border-2 border-[#17110b] font-display text-base font-bold uppercase tracking-wider transition-colors cursor-pointer"
                    >
                      <Swords className="w-4 h-4" />
                      <span>Duelo</span>
                    </button>
                  </div>

                  {/* Secondary Studio Actions */}
                  <div className="mt-3 pt-2.5 border-t border-[#1c150e]/25 flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() => onEditSong(selectedSong, selectedDiff)}
                      className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold text-[#2b2016] hover:bg-[#1c150e] hover:text-[#f5e7c2] transition-colors cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Editor
                    </button>

                    <label className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold text-[#2b2016] hover:bg-[#1c150e] hover:text-[#f5e7c2] transition-colors cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      Vincular MP3/OGG
                      <input
                        type="file"
                        accept="audio/mpeg,audio/ogg,audio/wav,.mp3,.ogg,.wav"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) onAttachAudio(selectedSong.id, f);
                          e.target.value = '';
                        }}
                      />
                    </label>

                    {((selectedSong.enchorMd5 && (selectedSong.ownerUid === 'local' || (user && selectedSong.ownerUid === user.uid))) ||
                      (user && selectedSong.ownerUid === user.uid && !selectedSong.isBuiltIn)) && (
                      <button
                        onClick={() => void handleDelete(selectedSong)}
                        className="ml-auto flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-[#8f1d17] hover:bg-[#8f1d17] hover:text-white transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Excluir
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Taped Ranking Global Slip */}
            <div className="relative lg:-rotate-[1.2deg]">
              {/* Masking tape strips */}
              <div
                aria-hidden="true"
                className="gh-tape absolute -top-2.5 left-5 w-16 h-5 -rotate-6 z-20"
              />
              <div
                aria-hidden="true"
                className="gh-tape absolute -top-2 right-5 w-14 h-5 rotate-6 z-20"
              />

              <div className="bg-[#d8c7a0] border-2 border-[#2a1f14] p-4 shadow-[0_14px_26px_rgba(0,0,0,0.62)] text-[#1a130d]">
                <div className="flex items-center justify-between pb-2 border-b-2 border-[#1c150e]/25">
                  <div className="flex items-center gap-1.5 font-display text-lg font-bold uppercase tracking-wider text-[#17110b]">
                    <Trophy className="w-4 h-4 text-[#8f1d17]" />
                    <span>Ranking Global</span>
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#8f1d17]">
                    {DIFFICULTY_LABELS[selectedDiff]}
                  </span>
                </div>

                <div className="mt-3">
                  {selectedSong?.isBuiltIn ? (
                    <p className="text-xs font-medium text-[#3b2e21] leading-relaxed">
                      Esta faixa está rodando localmente. Clique em{' '}
                      <strong className="text-[#8f1d17]">Publicar Pack na Nuvem (10)</strong> no caderno para
                      publicar o pack rock/metal completo na nuvem e registrar recordes globais.
                    </p>
                  ) : selectedSong?.enchorMd5 ? (
                    <p className="text-xs font-medium text-[#3b2e21] leading-relaxed">
                      Música privada da sua aba <strong>Minhas</strong> (referência <code>.sng</code>). O áudio e o chart ficam em cache no seu navegador, e você pode usá-la em salas de <strong>Duelo 1v1</strong> — quem não tiver o arquivo poderá baixá-lo direto no lobby.
                    </p>
                  ) : lbLoading ? (
                    <p className="py-2 text-xs font-semibold text-[#5a4734]">Carregando ranking...</p>
                  ) : leaderboard.length === 0 ? (
                    <p className="py-2 text-xs font-medium text-[#3b2e21]">
                      Nenhuma pontuação registrada ainda nesta dificuldade. Seja o primeiro a entrar no placar.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#1c150e]/15">
                      {leaderboard.slice(0, 8).map((entry, i) => (
                        <div key={entry.id} className="flex items-center justify-between py-1.5 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-5 font-mono-tabular font-bold ${
                                i === 0 ? 'text-[#8f1d17]' : 'text-[#5b4938]'
                              }`}
                            >
                              #{i + 1}
                            </span>
                            <span className="font-semibold text-[#17110b] truncate">{entry.displayName}</span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0 font-mono-tabular">
                            <span className="text-[#5b4938]">{entry.accuracy.toFixed(1)}%</span>
                            <span className="font-bold text-[#17110b]">
                              {entry.score.toLocaleString('pt-BR')}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ConsolePromptBar items={promptItems} />
    </div>
  );
};
