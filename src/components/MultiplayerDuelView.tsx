import React, { useEffect, useMemo, useState } from 'react';
import {
  Swords,
  Users,
  Copy,
  Play,
  RefreshCw,
  LogOut,
  Check,
  Download,
  Loader2,
  Disc3,
  Search,
  Trophy,
  Crown,
  X,
} from 'lucide-react';
import type {
  Difficulty,
  DuelPlayerState,
  DuelRoomState,
  OpenRoomSummary,
  RoomMode,
  SongMeta,
} from '../types/game';
import { DIFFICULTY_LABELS } from '../types/game';
import { getBuiltInSongs } from '../lib/builtInSongs';
import { hasLocalSngBundle } from '../lib/localMediaStore';
import {
  downloadAndCacheSng,
  isValidMd5,
  sanitizeDifficulties,
  sngSongId,
  type SngDownloadProgress,
} from '../lib/sngManager';
import { AmpPanel } from './AmpUI';

interface MultiplayerDuelViewProps {
  clientId: string;
  room: DuelRoomState | null;
  wsConnected: boolean;
  errorMsg: string;
  availableSongs: SongMeta[];
  onCreateRoom: (song: SongMeta, difficulty: Difficulty, mode: RoomMode) => void;
  onJoinRoom: (code: string, difficulty: Difficulty) => void;
  onLeaveRoom: () => void;
  onSelectSong: (song: SongMeta) => void;
  onUpdatePlayer: (updates: { difficulty?: Difficulty; ready?: boolean; hasTrack?: boolean }) => void;
  onStartDuel: () => void;
  onRematch: () => void;
}

interface EnchorSearchItem {
  chartId: number;
  md5: string;
  name: string;
  artist: string;
  album: string;
  genre: string;
  year: string;
  charter: string;
  durationSec: number;
  difficulties: string[];
  albumArtUrl?: string | null;
}

const SLOT_PILOT_COLORS: ('amber' | 'ruby' | 'emerald' | 'sky')[] = ['amber', 'ruby', 'emerald', 'sky'];

function isSafeHttpsUrl(url?: string | null): url is string {
  return Boolean(url && /^https:\/\/.+/.test(url));
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

function enchorItemToSongMeta(item: EnchorSearchItem): SongMeta {
  const md5 = item.md5.trim().toLowerCase();
  const safeCover = isSafeHttpsUrl(item.albumArtUrl) ? item.albumArtUrl : undefined;
  return {
    id: sngSongId(md5),
    title: item.name || 'Faixa Clone Hero',
    artist: item.artist || 'Desconhecido',
    genre: item.genre || 'Rock',
    bpm: 120,
    durationSec: Math.max(15, Math.min(1800, Math.round(item.durationSec || 180))),
    difficulties: sanitizeDifficulties(item.difficulties),
    source: 'community',
    ownerUid: 'enchor',
    ownerName: item.charter || 'enchor.us',
    playCount: 0,
    searchTitle: `${item.name} ${item.artist} ${item.genre} ${item.charter} sng`.toLowerCase(),
    ...(safeCover ? { coverUrl: safeCover } : {}),
    enchorMd5: md5,
    ...(item.charter ? { charter: item.charter } : {}),
    storageMode: 'local',
    isCachedLocally: false,
    createdAtMs: Date.now(),
  };
}

function sortPlayersRanked(players: DuelPlayerState[]): DuelPlayerState[] {
  return [...players].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
    return b.maxCombo - a.maxCombo;
  });
}

interface EnchorQuickPickerProps {
  onPickSong: (song: SongMeta) => void;
  selectedMd5?: string;
  actionLabel?: string;
  compact?: boolean;
}

const EnchorQuickPicker: React.FC<EnchorQuickPickerProps> = ({
  onPickSong,
  selectedMd5,
  actionLabel = 'Selecionar',
  compact = false,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<EnchorSearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [hasSearched, setHasSearched] = useState(false);

  const runSearch = async () => {
    const q = query.trim();
    if (q.length < 2) {
      setError('Digite pelo menos 2 caracteres (ex.: Metallica, Iron Maiden, Queen).');
      return;
    }
    setLoading(true);
    setError('');
    setHasSearched(true);
    try {
      const resp = await fetch('/api/enchor/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          search: q,
          page: 1,
          per_page: compact ? 6 : 8,
          difficulty: null,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Falha ao consultar o catálogo Clone Hero (enchor.us).');
      }
      setResults(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível buscar músicas no enchor.us agora.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void runSearch();
            }
          }}
          placeholder="Buscar música ou banda no enchor.us..."
          className="flex-1 min-w-0 px-3 py-2 text-xs amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
        />
        <button
          type="button"
          disabled={loading}
          onClick={() => void runSearch()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-bold text-xs border border-[#7c5816] shrink-0 cursor-pointer disabled:opacity-60"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          <span>Buscar</span>
        </button>
      </div>

      {error && (
        <div className="px-3 py-2 bg-red-950/50 border border-red-500/40 text-[11px] text-red-200">
          {error}
        </div>
      )}

      {results.length > 0 ? (
        <div className={`amp-lcd border border-[#3d3320] divide-y divide-white/5 overflow-y-auto ${compact ? 'max-h-[240px]' : 'max-h-[290px]'}`}>
          {results.map((item) => {
            const validMd5 = isValidMd5(item.md5);
            const md5 = validMd5 ? item.md5.toLowerCase() : '';
            const isSelected = Boolean(md5 && selectedMd5?.toLowerCase() === md5);
            return (
              <div
                key={`${item.chartId}-${md5 || item.name}`}
                className={`flex items-center gap-3 p-2.5 ${isSelected ? 'bg-amber-500/10' : 'hover:bg-white/[0.03]'}`}
              >
                {isSafeHttpsUrl(item.albumArtUrl) ? (
                  <img
                    src={item.albumArtUrl}
                    alt={item.name}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 object-cover border border-[#3d3320] shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 bg-black/70 border border-[#3d3320] flex items-center justify-center shrink-0">
                    <Disc3 className="w-4 h-4 text-amber-400/70" />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-amber-50 truncate">{item.name}</div>
                  <div className="text-[11px] text-neutral-400 truncate">
                    {item.artist}
                    {item.charter ? ` · ${item.charter}` : ''}
                    {item.durationSec ? ` · ${formatDuration(item.durationSec)}` : ''}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!validMd5}
                  onClick={() => onPickSong(enchorItemToSongMeta(item))}
                  className={`px-3 py-1.5 text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    isSelected
                      ? 'bg-emerald-900/70 border border-emerald-500/55 text-emerald-200'
                      : 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 border border-[#7c5816]'
                  }`}
                >
                  {isSelected ? 'Escolhida' : actionLabel}
                </button>
              </div>
            );
          })}
        </div>
      ) : hasSearched && !loading && !error ? (
        <div className="amp-lcd border border-[#3d3320] p-3 text-xs text-neutral-400">
          Nenhuma faixa Clone Hero encontrada para essa busca.
        </div>
      ) : null}

      <p className="text-[10px] text-neutral-500 leading-snug">
        Músicas <strong className="text-neutral-300">.sng</strong> do enchor.us são sincronizadas por metadados: cada jogador da sala baixa o pacote direto para o próprio navegador.
      </p>
    </div>
  );
};

export const MultiplayerDuelView: React.FC<MultiplayerDuelViewProps> = ({
  clientId,
  room,
  wsConnected,
  errorMsg,
  availableSongs,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onSelectSong,
  onUpdatePlayer,
  onStartDuel,
  onRematch,
}) => {
  const [joinCode, setJoinCode] = useState('');
  const [selectedDiff, setSelectedDiff] = useState<Difficulty>('medium');
  const [createMode, setCreateMode] = useState<RoomMode>('party');
  const [songSourceTab, setSongSourceTab] = useState<'library' | 'enchor'>('library');
  const [customPickedSong, setCustomPickedSong] = useState<SongMeta | null>(null);
  const [lobbyEnchorOpen, setLobbyEnchorOpen] = useState(false);
  const [openRooms, setOpenRooms] = useState<OpenRoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [copied, setCopied] = useState(false);
  const [downloadingSng, setDownloadingSng] = useState(false);
  const [downloadLabel, setDownloadLabel] = useState('');
  const [downloadErr, setDownloadErr] = useState('');

  const songs = useMemo(
    () => (availableSongs.length ? availableSongs : getBuiltInSongs()),
    [availableSongs],
  );
  const [createSongId, setCreateSongId] = useState(songs[0]?.id || 'builtin-iron-horizon');

  const selectedCreateSong = useMemo(() => {
    if (customPickedSong && customPickedSong.id === createSongId) return customPickedSong;
    return songs.find((s) => s.id === createSongId) || customPickedSong || songs[0];
  }, [songs, createSongId, customPickedSong]);

  const fetchOpenRooms = async () => {
    setLoadingRooms(true);
    try {
      const resp = await fetch('/api/rooms');
      if (resp.ok) {
        const data = await resp.json();
        setOpenRooms(Array.isArray(data.rooms) ? data.rooms : []);
      }
    } catch {
      // Ignore transient error
    } finally {
      setLoadingRooms(false);
    }
  };

  useEffect(() => {
    if (!room) {
      void fetchOpenRooms();
    }
  }, [room]);

  // Automatically check local IndexedDB cache when room uses a .sng package
  const activeMd5 = room?.enchorMd5;
  const myHasTrack = room?.players.find((p) => p.clientId === clientId)?.hasTrack;
  useEffect(() => {
    if (!room || !activeMd5) return;
    let active = true;
    setDownloadErr('');
    hasLocalSngBundle(activeMd5).then((cached) => {
      if (!active) return;
      if (myHasTrack !== cached) {
        onUpdatePlayer({ hasTrack: cached });
      }
    });
    return () => {
      active = false;
    };
  }, [room?.code, activeMd5, myHasTrack, onUpdatePlayer]);

  const handleDownloadRoomSng = async () => {
    if (!room?.enchorMd5 || downloadingSng) return;
    setDownloadingSng(true);
    setDownloadErr('');
    setDownloadLabel('Baixando...');
    const fmt = (p: SngDownloadProgress) => {
      if (p.phase === 'downloading') return p.percent !== null ? `Baixando ${p.percent}%` : 'Baixando...';
      if (p.phase === 'extracting') return 'Extraindo...';
      return 'Salvando no cache...';
    };
    try {
      await downloadAndCacheSng(
        room.enchorMd5,
        {
          md5: room.enchorMd5,
          name: room.songTitle,
          artist: room.songArtist,
          durationSec: room.durationSec,
          difficulties: room.difficulties,
          albumArtUrl: room.songCoverUrl,
        },
        (p) => setDownloadLabel(fmt(p)),
      );
      onUpdatePlayer({ hasTrack: true });
    } catch (err) {
      setDownloadErr(
        err instanceof Error ? err.message : 'Não foi possível baixar o pacote .sng agora.',
      );
    } finally {
      setDownloadingSng(false);
      setDownloadLabel('');
    }
  };

  const handleCopyCode = () => {
    if (!room) return;
    void navigator.clipboard.writeText(room.code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  if (room) {
    const isHost = room.hostClientId === clientId;
    const isParty = room.mode !== 'duel' && (room.maxPlayers || 4) > 2;
    const maxPlayers = room.maxPlayers || (isParty ? 4 : 2);
    const me = room.players.find((p) => p.clientId === clientId);
    const rankedPlayers = sortPlayersRanked(room.players);
    const rankByClient = new Map<string, number>();
    rankedPlayers.forEach((p, idx) => rankByClient.set(p.clientId, idx + 1));

    // Keep slot array ordered cleanly: myself first, then others, then open slots up to maxPlayers
    const orderedPlayers = [
      ...room.players.filter((p) => p.clientId === clientId),
      ...room.players.filter((p) => p.clientId !== clientId),
    ];
    const slots: (DuelPlayerState | null)[] = [];
    for (let i = 0; i < maxPlayers; i += 1) {
      slots.push(orderedPlayers[i] || null);
    }

    const winner = rankedPlayers[0];
    const myRank = me ? rankByClient.get(me.clientId) || 1 : 1;
    const missingPlayers = room.enchorMd5 ? room.players.filter((p) => !p.hasTrack) : [];
    const lobbySelectValue = songs.some((s) => s.id === room.songId) ? room.songId : '__custom__';

    return (
      <div className="max-w-[1060px] mx-auto px-6 pt-16 pb-24">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b-2 border-[#a88234]/45">
          <div>
            <div className="text-xs text-amber-300/80 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wider">
                {isParty ? <Users className="w-3.5 h-3.5" /> : <Swords className="w-3.5 h-3.5" />}
                {isParty ? `Party Online (até ${maxPlayers})` : 'Duelo Online 1v1'}
              </span>
              <span aria-hidden="true" className="text-neutral-600">·</span>
              <span className="font-mono-tabular">
                {room.players.length}/{maxPlayers} jogadores
              </span>
              <span aria-hidden="true" className="text-neutral-600">·</span>
              <span className="font-mono-tabular">Código {room.code}</span>
              {room.enchorMd5 && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-emerald-950/70 border border-emerald-500/45 text-emerald-300 text-[10px] font-bold uppercase tracking-wider">
                  <Disc3 className="w-3 h-3" />
                  .SNG
                </span>
              )}
            </div>
            <h1 className="font-display text-4xl font-bold text-amber-50 mt-0.5">{room.songTitle}</h1>
            <p className="text-sm text-neutral-400">{room.songArtist}</p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleCopyCode}
              className="flex items-center gap-1.5 px-4 py-2 amp-lcd border border-[#a88234]/55 hover:border-amber-400 text-xs font-mono-tabular font-semibold text-amber-200 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-amber-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copiado' : room.code}
            </button>
            <button
              onClick={onLeaveRoom}
              className="flex items-center gap-1.5 px-3 py-2 amp-tolex border border-[#3d3320] hover:border-red-500/60 text-xs text-neutral-300 hover:text-red-300 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sair
            </button>
          </div>
        </div>

        {/* Host Song Selector + Clone Hero Search in Lobby */}
        {isHost && room.status === 'lobby' && (
          <div className="mt-6 amp-tolex border border-[#3d3320] p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <span className="text-xs uppercase tracking-wider text-amber-200/80 shrink-0">
                Música da {isParty ? 'Party' : 'sala'}:
              </span>
              <select
                value={lobbySelectValue}
                onChange={(e) => {
                  const s = songs.find((x) => x.id === e.target.value);
                  if (s) onSelectSong(s);
                }}
                className="flex-1 min-w-0 px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
              >
                {lobbySelectValue === '__custom__' && (
                  <option value="__custom__">
                    {room.enchorMd5 ? '[.SNG] ' : ''}{room.songTitle} — {room.songArtist}
                  </option>
                )}
                {songs.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.enchorMd5 ? '[.SNG] ' : ''}{s.title} — {s.artist} ({s.bpm} BPM)
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setLobbyEnchorOpen((open) => !open)}
                className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold border shrink-0 cursor-pointer ${
                  lobbyEnchorOpen
                    ? 'amp-lcd border-amber-400 text-amber-200'
                    : 'border-emerald-500/50 bg-emerald-950/60 hover:bg-emerald-900/60 text-emerald-200'
                }`}
              >
                {lobbyEnchorOpen ? <X className="w-3.5 h-3.5" /> : <Search className="w-3.5 h-3.5" />}
                <span>{lobbyEnchorOpen ? 'Fechar busca' : 'Clone Hero (.sng)'}</span>
              </button>
            </div>

            {lobbyEnchorOpen && (
              <div className="pt-3 border-t border-white/10">
                <EnchorQuickPicker
                  compact
                  selectedMd5={room.enchorMd5}
                  actionLabel="Usar na sala"
                  onPickSong={(song) => {
                    onSelectSong(song);
                    setLobbyEnchorOpen(false);
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* .sng Download Banner when current player does not have the track cached locally */}
        {room.enchorMd5 && room.status === 'lobby' && !me?.hasTrack && (
          <div className="mt-4 amp-lcd border border-amber-500/55 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-amber-100 leading-relaxed">
              Esta sala usa um pacote <strong className="text-amber-300">.sng</strong> do Clone Hero que ainda não está no cache deste navegador. Baixe para liberar a partida sincronizada.
              {downloadErr && <div className="mt-1 text-red-300">{downloadErr}</div>}
            </div>
            <button
              type="button"
              disabled={downloadingSng}
              onClick={() => void handleDownloadRoomSng()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-bold text-xs border border-[#7c5816] shrink-0 cursor-pointer disabled:opacity-60"
            >
              {downloadingSng ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>{downloadingSng ? downloadLabel || 'Baixando...' : 'Baixar música (.sng)'}</span>
            </button>
          </div>
        )}

        {/* Final Podium Banner when finished */}
        {room.status === 'finished' && (
          <div className="mt-6">
            <AmpPanel
              title={isParty ? 'Pódio Final da Party' : 'Resultado Final do Duelo'}
              subtitle={winner ? `1º: ${winner.displayName}` : undefined}
              showKnobs
              compactHeader
              pilotColor="amber"
            >
              <div className="p-5 amp-grille">
                <div className="text-center mb-4">
                  <div className="inline-flex items-center gap-2 font-display text-3xl font-bold text-amber-300">
                    <Trophy className="w-7 h-7 text-amber-400" />
                    <span>
                      {room.players.length === 2 && !isParty && me
                        ? rankedPlayers[0]?.score === rankedPlayers[1]?.score
                          ? 'Empate técnico!'
                          : myRank === 1
                            ? 'Você venceu o duelo!'
                            : `${winner?.displayName} venceu o duelo`
                        : me
                          ? myRank === 1
                            ? 'Você conquistou o 1º lugar!'
                            : `Você terminou em ${myRank}º lugar`
                          : `${winner?.displayName} venceu!`}
                    </span>
                  </div>
                </div>

                <div className="amp-lcd border border-[#3d3320] divide-y divide-white/10">
                  {rankedPlayers.map((p, idx) => {
                    const isMe = p.clientId === clientId;
                    const rankColor =
                      idx === 0
                        ? 'text-amber-300'
                        : idx === 1
                          ? 'text-neutral-200'
                          : idx === 2
                            ? 'text-amber-600'
                            : 'text-neutral-400';
                    return (
                      <div
                        key={p.clientId}
                        className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${
                          isMe ? 'bg-amber-500/10' : ''
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className={`font-display text-2xl font-bold w-8 ${rankColor}`}>
                            {idx + 1}º
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-amber-50 truncate flex items-center gap-1.5">
                              <span>{p.displayName}</span>
                              {isMe && <span className="text-[10px] text-amber-300 font-semibold">(Você)</span>}
                            </div>
                            <div className="text-[11px] text-neutral-400">
                              {DIFFICULTY_LABELS[p.difficulty]}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-5 font-mono-tabular text-xs">
                          <div className="text-right">
                            <div className="text-[10px] text-neutral-500">Pontos</div>
                            <div className="text-base font-bold text-amber-300">
                              {p.score.toLocaleString('pt-BR')}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] text-neutral-500">Precisão</div>
                            <div className="text-sm font-semibold text-white">{p.accuracy.toFixed(1)}%</div>
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] text-neutral-500">Combo</div>
                            <div className="text-sm font-semibold text-white">{p.maxCombo}</div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </AmpPanel>
          </div>
        )}

        {/* Up to 4 Player Amp Head Cards */}
        <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-5">
          {slots.map((player, slotIdx) => {
            const pilot = SLOT_PILOT_COLORS[slotIdx % SLOT_PILOT_COLORS.length];
            const isMe = Boolean(player && player.clientId === clientId);
            const playerIsHost = Boolean(player && player.clientId === room.hostClientId);
            const rank = player ? rankByClient.get(player.clientId) : undefined;

            const titleText = player
              ? isMe
                ? `Canal ${slotIdx + 1} · Você`
                : `Canal ${slotIdx + 1} · ${player.displayName}`
              : `Canal ${slotIdx + 1} · Livre`;

            const subtitleText = player
              ? room.status === 'finished' && rank
                ? `${rank}º lugar`
                : player.ready
                  ? 'Pronto'
                  : 'Aguardando'
              : 'Vaga aberta';

            return (
              <AmpPanel
                key={player ? player.clientId : `empty-${slotIdx}`}
                title={titleText}
                subtitle={subtitleText}
                compactHeader
                pilotColor={pilot}
              >
                <div className="p-5">
                  {player ? (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <h2 className="font-display text-2xl sm:text-3xl font-bold text-amber-50 truncate">
                          {player.displayName}
                        </h2>
                        {playerIsHost && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-amber-500/15 border border-amber-500/45 text-amber-300 text-[10px] font-bold uppercase tracking-wider shrink-0 mt-1">
                            <Crown className="w-3 h-3" />
                            Host
                          </span>
                        )}
                      </div>

                      {!isMe && (
                        <p className="text-xs text-neutral-400 mt-0.5">
                          Dificuldade: {DIFFICULTY_LABELS[player.difficulty]}
                        </p>
                      )}

                      {room.enchorMd5 && (
                        <div className={`mt-1 text-[11px] font-medium ${player.hasTrack ? 'text-emerald-300' : 'text-amber-300'}`}>
                          {player.hasTrack
                            ? isMe
                              ? 'Pacote .sng pronto no cache local'
                              : 'Pacote .sng pronto no navegador dele'
                            : isMe
                              ? 'Pacote .sng pendente de download'
                              : 'Aguardando download da música .sng...'}
                        </div>
                      )}

                      {room.status === 'finished' ? (
                        <div className="mt-4 amp-lcd border border-[#3d3320] p-3 grid grid-cols-3 gap-2 font-mono-tabular">
                          <div>
                            <div className="text-[11px] text-neutral-500">Pontos</div>
                            <div className="text-lg font-bold text-amber-300">{player.score.toLocaleString('pt-BR')}</div>
                          </div>
                          <div>
                            <div className="text-[11px] text-neutral-500">Precisão</div>
                            <div className="text-lg font-semibold text-white">{player.accuracy.toFixed(1)}%</div>
                          </div>
                          <div>
                            <div className="text-[11px] text-neutral-500">Combo</div>
                            <div className="text-lg font-semibold text-white">{player.maxCombo}</div>
                          </div>
                        </div>
                      ) : isMe ? (
                        <div className="mt-4">
                          <label className="block text-xs uppercase tracking-wider text-neutral-400 mb-1.5">
                            Sua dificuldade
                          </label>
                          <div className="grid grid-cols-4 gap-1 p-1 amp-lcd border border-[#3d3320]">
                            {(['easy', 'medium', 'hard', 'expert'] as Difficulty[]).map((d) => (
                              <button
                                key={d}
                                onClick={() => onUpdatePlayer({ difficulty: d })}
                                className={`py-1.5 text-xs cursor-pointer ${
                                  player.difficulty === d
                                    ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950 font-bold'
                                    : 'text-neutral-300'
                                }`}
                              >
                                {DIFFICULTY_LABELS[d]}
                              </button>
                            ))}
                          </div>
                          <button
                            disabled={Boolean(room.enchorMd5 && !player.hasTrack)}
                            onClick={() => onUpdatePlayer({ ready: !player.ready })}
                            className={`mt-3 w-full py-2 text-xs font-bold border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                              player.ready
                                ? 'amp-lcd border-amber-500/60 text-amber-300'
                                : 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] border-[#7c5816] text-neutral-950 hover:from-[#f6d686] hover:to-[#d49c32]'
                            }`}
                          >
                            {room.enchorMd5 && !player.hasTrack
                              ? 'Baixe a música para ficar pronto'
                              : player.ready
                                ? 'Cancelar Pronto'
                                : 'Marcar como Pronto'}
                          </button>
                        </div>
                      ) : (
                        <div className="mt-4 amp-lcd border border-[#3d3320] px-3 py-2 text-xs text-neutral-300">
                          {player.ready
                            ? 'Pronto para entrar no palco.'
                            : 'Escolhendo dificuldade...'}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="py-5 text-xs text-neutral-300 amp-lcd border border-[#3d3320] p-4 leading-relaxed">
                      Compartilhe o código{' '}
                      <strong className="text-amber-300 font-mono-tabular">{room.code}</strong>{' '}
                      para outro guitarrista entrar na {isParty ? 'Party' : 'sala'}.
                    </div>
                  )}
                </div>
              </AmpPanel>
            );
          })}
        </div>

        {/* Start / Rematch Actions */}
        <div className="mt-7 flex items-center justify-center gap-4">
          {room.status === 'finished' ? (
            isHost ? (
              <button
                onClick={onRematch}
                className="px-7 py-2.5 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-bold text-sm border border-[#7c5816] cursor-pointer"
              >
                {isParty ? 'Nova Rodada / Trocar Música' : 'Nova Revanche'}
              </button>
            ) : (
              <p className="text-sm text-neutral-400">Aguardando o anfitrião iniciar outra rodada...</p>
            )
          ) : isHost ? (
            <div className="text-center space-y-2">
              <button
                disabled={missingPlayers.length > 0}
                onClick={onStartDuel}
                className="inline-flex items-center gap-2 px-8 py-3 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-bold text-sm border border-[#7c5816] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Play className="w-4 h-4 fill-current" />
                {isParty ? 'Iniciar Party Sincronizada' : 'Iniciar Duelo Sincronizado'}
              </button>
              {missingPlayers.length > 0 && (
                <p className="text-xs text-amber-300">
                  Aguardando download do pacote .sng por:{' '}
                  {missingPlayers.map((p) => p.displayName).join(', ')}
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm text-neutral-400">Aguardando o anfitrião iniciar a partida...</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1180px] mx-auto px-6 pt-16 pb-24">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b-2 border-[#a88234]/45">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight text-amber-100 uppercase">
            Party & Duelo Online
          </h1>
          <p className="mt-1 text-sm text-neutral-400">
            Crie uma Party para até 4 jogadores ou um duelo 1v1 usando músicas oficiais, salvas ou direto do Clone Hero (enchor.us).
          </p>
        </div>
        <div className="text-xs text-amber-200/80 font-mono-tabular">
          {wsConnected ? 'Servidor ao vivo conectado' : 'Reconectando ao servidor...'}
        </div>
      </div>

      {errorMsg && (
        <div className="mt-4 px-4 py-3 bg-red-950/50 border border-red-500/40 text-xs text-red-200">{errorMsg}</div>
      )}

      <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-7">
          <AmpPanel title="Criar Sala" subtitle={createMode === 'party' ? 'Até 4 Players' : '1v1'} showKnobs compactHeader>
            <div className="p-6 space-y-4">
              {/* Mode selector: Party vs Duel */}
              <div>
                <label className="block text-xs text-neutral-400 mb-1.5">Modo da sala</label>
                <div className="grid grid-cols-2 gap-1 p-1 amp-lcd border border-[#3d3320]">
                  <button
                    type="button"
                    onClick={() => setCreateMode('party')}
                    className={`flex items-center justify-center gap-2 py-2 text-xs cursor-pointer ${
                      createMode === 'party'
                        ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950 font-bold'
                        : 'text-neutral-300 hover:text-white'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    Party (até 4)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreateMode('duel')}
                    className={`flex items-center justify-center gap-2 py-2 text-xs cursor-pointer ${
                      createMode === 'duel'
                        ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950 font-bold'
                        : 'text-neutral-300 hover:text-white'
                    }`}
                  >
                    <Swords className="w-3.5 h-3.5" />
                    Duelo (1v1)
                  </button>
                </div>
              </div>

              {/* Song source tabs: Library/Saved vs Live Clone Hero enchor.us search */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs text-neutral-400">Origem da música</label>
                  <div className="grid grid-cols-2 gap-1 p-0.5 amp-lcd border border-[#3d3320]">
                    <button
                      type="button"
                      onClick={() => setSongSourceTab('library')}
                      className={`px-2.5 py-1 text-[11px] cursor-pointer ${
                        songSourceTab === 'library'
                          ? 'bg-amber-500/20 text-amber-200 font-bold'
                          : 'text-neutral-400 hover:text-white'
                      }`}
                    >
                      Salvas & Oficiais
                    </button>
                    <button
                      type="button"
                      onClick={() => setSongSourceTab('enchor')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] cursor-pointer ${
                        songSourceTab === 'enchor'
                          ? 'bg-emerald-950/90 text-emerald-300 font-bold'
                          : 'text-neutral-400 hover:text-emerald-200'
                      }`}
                    >
                      <Disc3 className="w-3 h-3" />
                      Clone Hero (.sng)
                    </button>
                  </div>
                </div>

                {songSourceTab === 'library' ? (
                  <select
                    value={selectedCreateSong?.id || createSongId}
                    onChange={(e) => {
                      setCreateSongId(e.target.value);
                      setCustomPickedSong(null);
                    }}
                    className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                  >
                    {customPickedSong && !songs.some((s) => s.id === customPickedSong.id) && (
                      <option value={customPickedSong.id}>
                        [.SNG] {customPickedSong.title} — {customPickedSong.artist}
                      </option>
                    )}
                    {songs.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.enchorMd5 ? '[.SNG] ' : s.id.startsWith('ai-local-') ? '[LOCAL] ' : ''}
                        {s.title} — {s.artist} ({s.bpm} BPM)
                      </option>
                    ))}
                  </select>
                ) : (
                  <EnchorQuickPicker
                    selectedMd5={selectedCreateSong?.enchorMd5}
                    actionLabel="Escolher"
                    onPickSong={(song) => {
                      setCustomPickedSong(song);
                      setCreateSongId(song.id);
                    }}
                  />
                )}

                {selectedCreateSong && (
                  <div className="mt-2.5 amp-lcd border border-[#3d3320] px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 truncate">
                      <span className="text-neutral-500 mr-1.5">Selecionada:</span>
                      <strong className="text-amber-200">{selectedCreateSong.title}</strong>
                      <span className="text-neutral-400"> — {selectedCreateSong.artist}</span>
                    </div>
                    {selectedCreateSong.enchorMd5 ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-emerald-950/70 border border-emerald-500/45 text-emerald-300 text-[10px] font-bold uppercase shrink-0">
                        <Disc3 className="w-3 h-3" />
                        .SNG
                      </span>
                    ) : selectedCreateSong.id.startsWith('ai-local-') ? (
                      <span className="px-1.5 py-0.5 bg-amber-950/70 border border-amber-500/45 text-amber-300 text-[10px] font-bold uppercase shrink-0">
                        Apenas local
                      </span>
                    ) : null}
                  </div>
                )}

                {selectedCreateSong && !selectedCreateSong.enchorMd5 && selectedCreateSong.id.startsWith('ai-local-') && (
                  <p className="mt-1.5 text-[11px] text-amber-300/90">
                    Atenção: faixas locais sem .sng não são baixadas automaticamente por outros jogadores. Prefira faixas Clone Hero (.sng), oficiais ou publicadas.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs text-neutral-400 mb-1">Sua dificuldade</label>
                <div className="grid grid-cols-4 gap-1 p-1 amp-lcd border border-[#3d3320]">
                  {(['easy', 'medium', 'hard', 'expert'] as Difficulty[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setSelectedDiff(d)}
                      className={`py-2 text-xs cursor-pointer ${
                        selectedDiff === d
                          ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950 font-bold'
                          : 'text-neutral-300'
                      }`}
                    >
                      {DIFFICULTY_LABELS[d]}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (selectedCreateSong) onCreateRoom(selectedCreateSong, selectedDiff, createMode);
                }}
                className="w-full py-2.5 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-bold text-sm border border-[#7c5816] transition-colors cursor-pointer"
              >
                {createMode === 'party' ? 'Criar Sala de Party (até 4)' : 'Criar Sala de Duelo (1v1)'}
              </button>
            </div>
          </AmpPanel>
        </div>

        <div className="lg:col-span-5 space-y-6">
          <AmpPanel title="Entrar por Código" compactHeader>
            <div className="p-6">
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="Ex: A7K9P2"
                  className="flex-1 px-3 py-2 text-sm font-mono-tabular uppercase amp-lcd border border-[#3d3320] text-amber-200 focus:border-amber-500 focus:outline-none"
                />
                <button
                  onClick={() => joinCode.trim() && onJoinRoom(joinCode.trim(), selectedDiff)}
                  className="px-5 py-2 amp-lcd border border-amber-500/50 hover:border-amber-400 text-amber-300 text-sm font-semibold cursor-pointer"
                >
                  Entrar
                </button>
              </div>
            </div>
          </AmpPanel>

          <AmpPanel title="Salas Abertas" subtitle={`${openRooms.length} salas`} compactHeader>
            <div className="p-5 amp-grille">
              <div className="flex items-center justify-end pb-2">
                <button
                  onClick={() => void fetchOpenRooms()}
                  className="flex items-center gap-1.5 px-2.5 py-1 amp-lcd border border-[#3d3320] text-xs text-amber-200 hover:border-amber-400 cursor-pointer"
                  title="Atualizar salas"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingRooms ? 'animate-spin' : ''}`} />
                  Atualizar
                </button>
              </div>

              {openRooms.length === 0 ? (
                <div className="amp-lcd border border-[#3d3320] p-4 text-xs text-neutral-300">
                  Nenhuma sala aberta no momento. Crie uma Party ao lado e compartilhe o código com até 3 amigos.
                </div>
              ) : (
                <div className="amp-lcd border border-[#3d3320] divide-y divide-white/5 px-3">
                  {openRooms.map((r) => {
                    const roomMax = r.maxPlayers || (r.mode === 'duel' ? 2 : 4);
                    const roomIsParty = r.mode !== 'duel' && roomMax > 2;
                    return (
                      <div key={r.code} className="flex items-center justify-between py-3 gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-sm font-semibold text-amber-50 truncate">{r.songTitle}</span>
                            {r.hasSng && (
                              <span className="px-1 py-0.5 bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 text-[9px] font-bold uppercase shrink-0">
                                .SNG
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-neutral-400 flex flex-wrap items-center gap-1.5">
                            <span>{r.hostName}</span>
                            <span aria-hidden="true" className="text-neutral-600">·</span>
                            <span className="font-mono-tabular text-amber-300/90">{r.code}</span>
                            <span aria-hidden="true" className="text-neutral-600">·</span>
                            <span className="font-mono-tabular text-neutral-200">
                              {r.playerCount}/{roomMax}
                            </span>
                            <span aria-hidden="true" className="text-neutral-600">·</span>
                            <span className="uppercase text-[10px] tracking-wider text-amber-400/90">
                              {roomIsParty ? 'Party' : 'Duelo'}
                            </span>
                          </div>
                        </div>
                        <button
                          onClick={() => onJoinRoom(r.code, selectedDiff)}
                          className="px-3 py-1.5 bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950 text-xs font-bold shrink-0 cursor-pointer"
                        >
                          {roomIsParty ? 'Entrar' : 'Desafiar'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </AmpPanel>
        </div>
      </div>
    </div>
  );
};
