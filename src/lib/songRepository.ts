import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type {
  Difficulty,
  LeaderboardEntry,
  NoteEvent,
  RunResult,
  SectionMarker,
  SongChartData,
  SongMeta,
  SongSource,
} from '../types/game';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { getBuiltInBackingNotes, getBuiltInChart, getBuiltInSongs } from './builtInSongs';

const PAGE_SIZE = 24;

export function sanitizeId(input: string): string {
  const clean = input.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return (clean || `song-${Date.now()}`).slice(0, 120);
}

export function makeSongId(title: string): string {
  const slug = sanitizeId(
    title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .slice(0, 40),
  );
  const rand = Math.random().toString(36).slice(2, 8);
  return `${slug}-${rand}`.slice(0, 120);
}

export async function ensureUserProfile(): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const userPath = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    const displayName = (user.displayName || user.email?.split('@')[0] || 'Guitarrista').slice(0, 64);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 512) } : {}),
        totalScore: 0,
        songsPlayed: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName,
        ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 512) } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export interface SongPageResult {
  songs: SongMeta[];
  lastCursor: QueryDocumentSnapshot | null;
  hasMore: boolean;
}

export async function fetchCloudSongsPage(options: {
  sourceFilter?: SongSource | 'all' | 'mine';
  searchQuery?: string;
  cursor?: QueryDocumentSnapshot | null;
}): Promise<SongPageResult> {
  const colPath = 'songs';
  try {
    const constraints: QueryConstraint[] = [];
    if (options.sourceFilter === 'mine' && auth.currentUser) {
      constraints.push(where('ownerUid', '==', auth.currentUser.uid));
      constraints.push(where('source', 'in', ['official', 'community', 'ai']));
    } else if (options.sourceFilter && options.sourceFilter !== 'all') {
      constraints.push(where('source', '==', options.sourceFilter));
    } else {
      constraints.push(where('source', 'in', ['official', 'community', 'ai']));
    }

    constraints.push(orderBy('createdAt', 'desc'));
    constraints.push(orderBy(documentId()));
    if (options.cursor) {
      constraints.push(startAfter(options.cursor));
    }
    constraints.push(limit(PAGE_SIZE));

    const q = query(collection(db, colPath), ...constraints);
    const snap = await getDocs(q);
    let songs: SongMeta[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title || 'Sem Título'),
        artist: String(data.artist || 'Desconhecido'),
        genre: String(data.genre || 'Rock'),
        bpm: Number(data.bpm) || 120,
        durationSec: Number(data.durationSec) || 60,
        difficulties: Array.isArray(data.difficulties) ? (data.difficulties as Difficulty[]) : ['medium'],
        source: (data.source as SongSource) || 'community',
        ownerUid: String(data.ownerUid || ''),
        ownerName: String(data.ownerName || 'Artista'),
        playCount: Number(data.playCount) || 0,
        searchTitle: String(data.searchTitle || ''),
        ...(typeof data.coverUrl === 'string' && data.coverUrl.startsWith('https://')
          ? { coverUrl: data.coverUrl.slice(0, 512) }
          : {}),
        ...(typeof data.youtubeVideoId === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(data.youtubeVideoId)
          ? { youtubeVideoId: data.youtubeVideoId }
          : {}),
        createdAtMs: data.createdAt?.toMillis?.() || 0,
      };
    });

    if (options.searchQuery && options.searchQuery.trim()) {
      const needle = options.searchQuery.trim().toLowerCase();
      songs = songs.filter((s) => s.searchTitle.includes(needle) || s.title.toLowerCase().includes(needle) || s.artist.toLowerCase().includes(needle));
    }

    const lastCursor = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return {
      songs,
      lastCursor,
      hasMore: snap.docs.length === PAGE_SIZE,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function publishSongWithCharts(params: {
  songId?: string;
  title: string;
  artist: string;
  genre: string;
  bpm: number;
  durationSec: number;
  source: SongSource;
  youtubeVideoId?: string;
  coverUrl?: string;
  charts: Partial<Record<Difficulty, { notes: NoteEvent[]; sections: SectionMarker[]; audioSyncOffsetMs?: number }>>;
}): Promise<SongMeta> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Faça login com Google para publicar músicas na biblioteca.');
  }

  const songId = params.songId && !params.songId.startsWith('builtin-') ? sanitizeId(params.songId) : makeSongId(params.title);
  const title = params.title.trim().slice(0, 120) || 'Nova Faixa';
  const artist = params.artist.trim().slice(0, 100) || (user.displayName || 'Guitarrista').slice(0, 100);
  const genre = params.genre.trim().slice(0, 40) || 'Rock';
  const bpm = Math.max(40, Math.min(320, Math.round(Number(params.bpm) || 120)));
  const durationSec = Math.max(5, Math.min(900, Math.round(Number(params.durationSec) || 60)));
  const ownerName = (user.displayName || user.email?.split('@')[0] || 'Guitarrista').slice(0, 64);
  const difficulties = (['easy', 'medium', 'hard', 'expert'] as Difficulty[]).filter(
    (d) => params.charts[d] && params.charts[d]!.notes.length > 0,
  );
  if (difficulties.length === 0) {
    throw new Error('Adicione pelo menos uma nota antes de publicar.');
  }

  const songDocPath = `songs/${songId}`;
  const songRef = doc(db, 'songs', songId);
  const searchTitle = `${title} ${artist} ${genre}`.toLowerCase().slice(0, 220);
  const safeYoutubeId =
    params.youtubeVideoId && /^[a-zA-Z0-9_-]{11}$/.test(params.youtubeVideoId)
      ? params.youtubeVideoId
      : undefined;
  const safeCoverUrl =
    params.coverUrl && /^https:\/\/.+/.test(params.coverUrl)
      ? params.coverUrl.slice(0, 512)
      : undefined;

  try {
    const existing = await getDoc(songRef);
    if (!existing.exists()) {
      await setDoc(songRef, {
        title,
        artist,
        genre,
        bpm,
        durationSec,
        difficulties,
        source: params.source,
        ownerUid: user.uid,
        ownerName,
        playCount: 0,
        searchTitle,
        ...(safeYoutubeId ? { youtubeVideoId: safeYoutubeId } : {}),
        ...(safeCoverUrl ? { coverUrl: safeCoverUrl } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (existing.data().ownerUid === user.uid) {
      await updateDoc(songRef, {
        title,
        artist,
        genre,
        bpm,
        durationSec,
        difficulties,
        source: params.source,
        ownerName,
        searchTitle,
        ...(safeYoutubeId ? { youtubeVideoId: safeYoutubeId } : {}),
        ...(safeCoverUrl ? { coverUrl: safeCoverUrl } : {}),
        updatedAt: serverTimestamp(),
      });
    } else {
      throw new Error('Você não tem permissão para sobrescrever uma música de outro jogador.');
    }

    for (const diff of difficulties) {
      const c = params.charts[diff]!;
      const compactNotes = c.notes.slice(0, 3800).map((n) => ({
        id: String(n.id).slice(0, 32),
        timeMs: Math.max(0, Math.round(n.timeMs)),
        lane: Math.max(0, Math.min(4, Math.round(n.lane))),
        durationMs: Math.max(0, Math.min(8000, Math.round(n.durationMs || 0))),
        isHopo: Boolean(n.isHopo),
        isStarPower: Boolean(n.isStarPower),
      }));
      const compactSections = (c.sections || []).slice(0, 64).map((s) => ({
        name: String(s.name || 'Seção').slice(0, 48),
        startMs: Math.max(0, Math.round(s.startMs)),
        endMs: Math.max(0, Math.round(s.endMs)),
      }));
      const chartRef = doc(db, 'songs', songId, 'charts', diff);
      await setDoc(chartRef, {
        songId,
        ownerUid: user.uid,
        difficulty: diff,
        audioSyncOffsetMs: Math.max(-2000, Math.min(2000, Math.round(c.audioSyncOffsetMs || 0))),
        notes: compactNotes,
        sections: compactSections,
        updatedAt: serverTimestamp(),
      });
    }

    return {
      id: songId,
      title,
      artist,
      genre,
      bpm,
      durationSec,
      difficulties,
      source: params.source,
      ownerUid: user.uid,
      ownerName,
      playCount: existing.exists() ? Number(existing.data().playCount || 0) : 0,
      searchTitle,
      ...(safeYoutubeId ? { youtubeVideoId: safeYoutubeId } : {}),
      ...(safeCoverUrl ? { coverUrl: safeCoverUrl } : {}),
      createdAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, songDocPath);
  }
}

export async function loadSongChart(songId: string, difficulty: Difficulty): Promise<SongChartData | null> {
  const builtIn = getBuiltInChart(songId, difficulty);
  if (builtIn) return builtIn;

  const chartPath = `songs/${songId}/charts/${difficulty}`;
  try {
    const snap = await getDoc(doc(db, 'songs', songId, 'charts', difficulty));
    if (!snap.exists()) return null;
    const d = snap.data();
    const backingNotes = songId.startsWith('official-') ? getBuiltInBackingNotes(songId) : undefined;
    return {
      songId,
      difficulty,
      audioSyncOffsetMs: Number(d.audioSyncOffsetMs) || 0,
      notes: Array.isArray(d.notes) ? (d.notes as NoteEvent[]) : [],
      sections: Array.isArray(d.sections) ? (d.sections as SectionMarker[]) : [],
      ...(backingNotes && backingNotes.length > 0 ? { backingNotes } : {}),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, chartPath);
  }
}

export async function updateChartAudioSyncOffset(
  songId: string,
  difficulty: Difficulty,
  audioSyncOffsetMs: number,
): Promise<void> {
  const user = auth.currentUser;
  if (!user || songId.startsWith('builtin-') || songId.startsWith('ai-local-')) {
    return;
  }
  const chartPath = `songs/${songId}/charts/${difficulty}`;
  const clamped = Math.max(-2000, Math.min(2000, Math.round(audioSyncOffsetMs)));
  try {
    await updateDoc(doc(db, 'songs', songId, 'charts', difficulty), {
      audioSyncOffsetMs: clamped,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, chartPath);
  }
}

export async function deleteCloudSong(songId: string): Promise<void> {
  const path = `songs/${songId}`;
  try {
    await deleteDoc(doc(db, 'songs', songId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchLeaderboard(songId: string, difficulty: Difficulty): Promise<LeaderboardEntry[]> {
  if (songId.startsWith('builtin-')) {
    return [];
  }
  const lbPath = `songs/${songId}/leaderboard`;
  try {
    const q = query(
      collection(db, 'songs', songId, 'leaderboard'),
      where('difficulty', '==', difficulty),
      orderBy('score', 'desc'),
      limit(25),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        songId,
        uid: String(data.uid || ''),
        displayName: String(data.displayName || 'Guitarrista'),
        difficulty: data.difficulty as Difficulty,
        score: Number(data.score) || 0,
        accuracy: Number(data.accuracy) || 0,
        maxCombo: Number(data.maxCombo) || 0,
        stars: Number(data.stars) || 0,
        createdAtMs: data.createdAt?.toMillis?.() || 0,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, lbPath);
  }
}

export async function submitRunScore(result: RunResult): Promise<void> {
  const user = auth.currentUser;
  if (!user || result.songId.startsWith('builtin-')) return;

  const entryId = `${user.uid}-${Date.now()}`;
  const lbPath = `songs/${result.songId}/leaderboard/${entryId}`;
  const displayName = (user.displayName || user.email?.split('@')[0] || 'Guitarrista').slice(0, 64);

  try {
    await setDoc(doc(db, 'songs', result.songId, 'leaderboard', entryId), {
      songId: result.songId,
      uid: user.uid,
      displayName,
      difficulty: result.difficulty,
      score: Math.max(0, Math.min(5000000, Math.round(result.score))),
      accuracy: Math.max(0, Math.min(100, Number(result.accuracy.toFixed(1)))),
      maxCombo: Math.max(0, Math.min(10000, Math.round(result.maxCombo))),
      stars: Math.max(0, Math.min(5, Math.round(result.stars))),
      createdAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'songs', result.songId), {
      playCount: increment(1),
      updatedAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'users', user.uid), {
      totalScore: increment(Math.max(0, Math.min(5000000, Math.round(result.score)))),
      songsPlayed: increment(1),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, lbPath);
  }
}

export async function seedOfficialSongsToCloud(): Promise<number> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Faça login com Google primeiro para publicar o pacote oficial na nuvem.');
  }
  const builtIns = getBuiltInSongs();
  let count = 0;
  for (const song of builtIns) {
    const charts: Partial<Record<Difficulty, { notes: NoteEvent[]; sections: SectionMarker[]; audioSyncOffsetMs: number }>> = {};
    for (const d of ['easy', 'medium', 'hard', 'expert'] as Difficulty[]) {
      const c = getBuiltInChart(song.id, d);
      if (c) charts[d] = { notes: c.notes, sections: c.sections, audioSyncOffsetMs: 0 };
    }
    await publishSongWithCharts({
      songId: song.id.replace('builtin-', 'official-'),
      title: song.title,
      artist: song.artist,
      genre: song.genre,
      bpm: song.bpm,
      durationSec: song.durationSec,
      source: 'official',
      charts,
    });
    count += 1;
  }
  return count;
}
