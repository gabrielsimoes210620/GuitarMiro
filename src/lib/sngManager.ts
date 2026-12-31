import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type { Difficulty, SongChartData, SongMeta } from '../types/game';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  parseCloneHeroChart,
  synthesizeBackingFromNotes,
  type CloneHeroIniMeta,
  type ParsedCloneHeroChart,
} from './cloneHeroParser';
import { parseMidiArrayBuffer } from './midiParser';
import { generateAllDifficulties } from './chartGenerator';
import { unpackSngFile } from './packageExtractor';
import {
  deleteLocalAudioBlob,
  deleteLocalSngBundle,
  deleteLocalSngEntry,
  getCachedSngMd5Set,
  getLocalAudioBlob,
  getLocalSngBundle,
  listLocalSngEntries,
  saveLocalAudioBlob,
  saveLocalSngBundle,
  saveLocalSngEntry,
  type CachedSngChartsBundle,
} from './localMediaStore';

const MD5_RE = /^[a-f0-9]{32}$/i;

export interface SngDownloadProgress {
  phase: 'downloading' | 'extracting' | 'saving';
  percent: number | null;
}

export interface EnchorItemSeed {
  md5: string;
  name: string;
  artist: string;
  genre?: string;
  charter?: string;
  durationSec?: number;
  difficulties?: string[];
  albumArtUrl?: string | null;
}

export function isValidMd5(md5: string | undefined | null): md5 is string {
  return Boolean(md5 && MD5_RE.test(md5.trim()));
}

export function sngSongId(md5: string): string {
  return `enchor-${md5.trim().toLowerCase()}`;
}

export function sanitizeDifficulties(raw?: string[]): Difficulty[] {
  const allowed: Difficulty[] = ['easy', 'medium', 'hard', 'expert'];
  if (!raw || raw.length === 0) return ['expert'];
  const filtered = raw.filter((d): d is Difficulty => allowed.includes(d as Difficulty));
  return filtered.length > 0 ? Array.from(new Set(filtered)) : ['expert'];
}

export function parseMidiFallbackForCloneHero(
  midiBuffer: ArrayBuffer,
  iniMeta: CloneHeroIniMeta,
  fallbackName: string,
): ParsedCloneHeroChart {
  const midi = parseMidiArrayBuffer(midiBuffer);
  const nonDrumTracks = midi.tracks.filter((t) => !t.isDrum && t.noteCount > 0);
  const guitarTrack =
    nonDrumTracks.find((t) => /guitar/i.test(t.name)) ||
    [...nonDrumTracks].sort((a, b) => b.noteCount - a.noteCount)[0] ||
    midi.tracks[0];
  if (!guitarTrack || guitarTrack.notes.length === 0) {
    throw new Error('O arquivo .mid do pacote não possui trilha de notas compatível.');
  }

  const charts = generateAllDifficulties(guitarTrack.notes, midi.bpm, undefined, 0);
  const noteCounts: Record<Difficulty, number> = {
    easy: charts.easy.notes.length,
    medium: charts.medium.notes.length,
    hard: charts.hard.notes.length,
    expert: charts.expert.notes.length,
  };
  const durationSec = iniMeta.songLengthMs
    ? Math.max(15, Math.round(iniMeta.songLengthMs / 1000))
    : midi.durationSec;

  return {
    title: iniMeta.name || fallbackName.replace(/\.(mid|midi)$/i, '') || 'Faixa Clone Hero',
    artist: iniMeta.artist || 'Desconhecido',
    genre: iniMeta.genre || 'Rock',
    charter: iniMeta.charter || '',
    bpm: midi.bpm,
    durationSec,
    offsetMs: iniMeta.delayMs ?? 0,
    resolution: 192,
    charts,
    availableDifficulties: ['easy', 'medium', 'hard', 'expert'],
    noteCounts,
  };
}

/**
 * Downloads a .sng package through the server's streaming proxy, unpacks it strictly in the browser,
 * and caches both the extracted charts bundle and audio Blob inside IndexedDB.
 */
export async function downloadAndCacheSng(
  md5Input: string,
  metaFallback?: Partial<EnchorItemSeed>,
  onProgress?: (progress: SngDownloadProgress) => void,
): Promise<{ bundle: CachedSngChartsBundle; audioBlob: Blob | null }> {
  const md5 = md5Input.trim().toLowerCase();
  if (!isValidMd5(md5)) {
    throw new Error('Identificador .sng inválido.');
  }

  onProgress?.({ phase: 'downloading', percent: 0 });
  const resp = await fetch(`/api/enchor/sng/${encodeURIComponent(md5)}`);
  if (!resp.ok) {
    let errMsg = `Falha ao baixar pacote .sng (${resp.status}).`;
    try {
      const json = (await resp.json()) as { error?: string };
      if (json.error) errMsg = json.error;
    } catch {
      // Ignore non-JSON error bodies
    }
    throw new Error(errMsg);
  }

  const contentLengthHeader = resp.headers.get('content-length');
  const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;

  let rawBuffer: ArrayBuffer;
  if (resp.body) {
    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        if (totalBytes > 0) {
          onProgress?.({
            phase: 'downloading',
            percent: Math.min(99, Math.round((received / totalBytes) * 100)),
          });
        } else {
          onProgress?.({ phase: 'downloading', percent: null });
        }
      }
    }

    const combined = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    rawBuffer = combined.buffer;
  } else {
    rawBuffer = await resp.arrayBuffer();
  }

  onProgress?.({ phase: 'extracting', percent: 100 });
  const file = new File([rawBuffer], `${md5}.sng`, { type: 'application/octet-stream' });
  const pkg = await unpackSngFile(file);

  // Release temporary cover blob URL since UI uses validated HTTPS albumArtUrl when available
  if (pkg.coverObjectUrl) {
    URL.revokeObjectURL(pkg.coverObjectUrl);
  }

  let parsed: ParsedCloneHeroChart;
  if (pkg.chartText) {
    parsed = parseCloneHeroChart(pkg.chartText, pkg.iniMeta);
  } else if (pkg.midiBuffer) {
    parsed = parseMidiFallbackForCloneHero(pkg.midiBuffer, pkg.iniMeta, pkg.midiFileName);
  } else {
    throw new Error('O pacote .sng não contém notes.chart nem notes.mid compatível.');
  }

  const preferredDiff = parsed.availableDifficulties.includes('expert')
    ? 'expert'
    : parsed.availableDifficulties.includes('hard')
      ? 'hard'
      : parsed.availableDifficulties[0];

  const backingNotes = pkg.audioFile
    ? undefined
    : synthesizeBackingFromNotes(parsed.charts[preferredDiff].notes, parsed.bpm, parsed.durationSec);

  const safeTitle = (parsed.title || metaFallback?.name || 'Faixa Clone Hero').trim().slice(0, 140);
  const safeArtist = (parsed.artist || metaFallback?.artist || 'Desconhecido').trim().slice(0, 120);
  const safeGenre = (parsed.genre || metaFallback?.genre || 'Rock').trim().slice(0, 48);
  const safeCharter = (parsed.charter || metaFallback?.charter || '').trim().slice(0, 64);
  const safeBpm = Math.max(40, Math.min(320, Math.round(parsed.bpm || 120)));
  const safeDuration = Math.max(
    5,
    Math.min(1800, Math.round(parsed.durationSec || metaFallback?.durationSec || 180)),
  );

  const bundle: CachedSngChartsBundle = {
    md5,
    title: safeTitle,
    artist: safeArtist,
    genre: safeGenre,
    charter: safeCharter,
    bpm: safeBpm,
    durationSec: safeDuration,
    offsetMs: Math.max(-2000, Math.min(2000, Math.round(parsed.offsetMs || 0))),
    difficulties: parsed.availableDifficulties,
    charts: parsed.charts,
    hasAudioBlob: Boolean(pkg.audioFile),
    ...(backingNotes ? { backingNotes } : {}),
    cachedAtMs: Date.now(),
  };

  onProgress?.({ phase: 'saving', percent: 100 });
  const songId = sngSongId(md5);
  if (pkg.audioFile) {
    await saveLocalAudioBlob(songId, pkg.audioFile);
  }
  await saveLocalSngBundle(bundle);

  return { bundle, audioBlob: pkg.audioFile };
}

/**
 * Saves a lightweight .sng reference locally in IndexedDB and, when signed in with Google,
 * privately under /users/{uid}/savedSngs/{md5} in Firestore (no heavy audio/chart binaries in cloud).
 */
export async function saveSngReference(
  params: {
    md5: string;
    title: string;
    artist: string;
    genre: string;
    charter?: string;
    bpm: number;
    durationSec: number;
    difficulties: Difficulty[];
    coverUrl?: string | null;
  },
  user: User | null,
): Promise<SongMeta> {
  const md5 = params.md5.trim().toLowerCase();
  if (!isValidMd5(md5)) {
    throw new Error('Identificador MD5 inválido.');
  }

  const title = (params.title || 'Sem Título').trim().slice(0, 140) || 'Sem Título';
  const artist = (params.artist || 'Desconhecido').trim().slice(0, 120) || 'Desconhecido';
  const genre = (params.genre || 'Rock').trim().slice(0, 48) || 'Rock';
  const charter = (params.charter || '').trim().slice(0, 64);
  const bpm = Math.max(40, Math.min(320, Math.round(params.bpm || 120)));
  const durationSec = Math.max(5, Math.min(1800, Math.round(params.durationSec || 180)));
  const difficulties = sanitizeDifficulties(params.difficulties);
  const safeCoverUrl =
    params.coverUrl && /^https:\/\/.+/.test(params.coverUrl)
      ? params.coverUrl.slice(0, 512)
      : undefined;

  await saveLocalSngEntry({
    md5,
    title,
    artist,
    genre,
    ...(charter ? { charter } : {}),
    bpm,
    durationSec,
    difficulties,
    ...(safeCoverUrl ? { coverUrl: safeCoverUrl } : {}),
    savedAtMs: Date.now(),
  });

  let storageMode: 'cloud' | 'local' = 'local';
  if (user) {
    const docPath = `users/${user.uid}/savedSngs/${md5}`;
    try {
      await setDoc(doc(db, 'users', user.uid, 'savedSngs', md5), {
        md5,
        ownerUid: user.uid,
        title,
        artist,
        genre,
        ...(charter ? { charter } : {}),
        bpm,
        durationSec,
        difficulties,
        ...(safeCoverUrl ? { coverUrl: safeCoverUrl } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      storageMode = 'cloud';
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }

  return {
    id: sngSongId(md5),
    title,
    artist,
    genre,
    bpm,
    durationSec,
    difficulties,
    source: 'community',
    ownerUid: user?.uid || 'local',
    ownerName: charter || (user?.displayName || 'enchor.us'),
    playCount: 0,
    searchTitle: `${title} ${artist} ${genre} ${charter} sng`.toLowerCase(),
    ...(safeCoverUrl ? { coverUrl: safeCoverUrl } : {}),
    enchorMd5: md5,
    ...(charter ? { charter } : {}),
    storageMode,
    isCachedLocally: true,
    createdAtMs: Date.now(),
  };
}

/**
 * Lists saved .sng tracks by merging private cloud records (/users/{uid}/savedSngs)
 * with local IndexedDB entries, annotated with local cache availability.
 */
export async function listSavedSngSongs(user: User | null): Promise<SongMeta[]> {
  const [localEntries, cachedSet] = await Promise.all([
    listLocalSngEntries().catch(() => []),
    getCachedSngMd5Set(),
  ]);

  const byMd5 = new Map<string, SongMeta>();

  for (const entry of localEntries) {
    const md5 = entry.md5.toLowerCase();
    byMd5.set(md5, {
      id: sngSongId(md5),
      title: entry.title,
      artist: entry.artist,
      genre: entry.genre,
      bpm: entry.bpm,
      durationSec: entry.durationSec,
      difficulties: sanitizeDifficulties(entry.difficulties),
      source: 'community',
      ownerUid: user?.uid || 'local',
      ownerName: entry.charter || 'Cache Local',
      playCount: 0,
      searchTitle: `${entry.title} ${entry.artist} ${entry.genre} ${entry.charter || ''} sng`.toLowerCase(),
      ...(entry.coverUrl ? { coverUrl: entry.coverUrl } : {}),
      enchorMd5: md5,
      ...(entry.charter ? { charter: entry.charter } : {}),
      storageMode: 'local',
      isCachedLocally: cachedSet.has(md5),
      createdAtMs: entry.savedAtMs || 0,
    });
  }

  if (user) {
    const colPath = `users/${user.uid}/savedSngs`;
    try {
      const q = query(
        collection(db, 'users', user.uid, 'savedSngs'),
        where('ownerUid', '==', user.uid),
        orderBy('createdAt', 'desc'),
        limit(100),
      );
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        const data = d.data();
        const md5 = String(data.md5 || d.id).trim().toLowerCase();
        if (!isValidMd5(md5)) continue;
        const title = String(data.title || 'Sem Título');
        const artist = String(data.artist || 'Desconhecido');
        const genre = String(data.genre || 'Rock');
        const charter = typeof data.charter === 'string' ? data.charter : '';
        const coverUrl =
          typeof data.coverUrl === 'string' && /^https:\/\/.+/.test(data.coverUrl)
            ? data.coverUrl.slice(0, 512)
            : undefined;
        byMd5.set(md5, {
          id: sngSongId(md5),
          title,
          artist,
          genre,
          bpm: Number(data.bpm) || 120,
          durationSec: Number(data.durationSec) || 180,
          difficulties: sanitizeDifficulties(data.difficulties as string[] | undefined),
          source: 'community',
          ownerUid: user.uid,
          ownerName: charter || 'Conta Google',
          playCount: 0,
          searchTitle: `${title} ${artist} ${genre} ${charter} sng`.toLowerCase(),
          ...(coverUrl ? { coverUrl } : {}),
          enchorMd5: md5,
          ...(charter ? { charter } : {}),
          storageMode: 'cloud',
          isCachedLocally: cachedSet.has(md5),
          createdAtMs: data.createdAt?.toMillis?.() || 0,
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
  }

  return Array.from(byMd5.values()).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}

export async function deleteSavedSng(md5Input: string, user: User | null): Promise<void> {
  const md5 = md5Input.trim().toLowerCase();
  if (!isValidMd5(md5)) return;

  if (user) {
    const docPath = `users/${user.uid}/savedSngs/${md5}`;
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'savedSngs', md5));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  }

  await Promise.allSettled([
    deleteLocalSngEntry(md5),
    deleteLocalSngBundle(md5),
    deleteLocalAudioBlob(sngSongId(md5)),
  ]);
}

/**
 * Ensures the .sng bundle and audio Blob are cached locally (downloading via proxy if missing)
 * and returns a ready-to-play SongMeta, SongChartData, and audio Blob for the 3D Arena.
 */
export async function loadOrDownloadSngForPlay(
  meta: {
    md5: string;
    title: string;
    artist: string;
    genre?: string;
    charter?: string;
    bpm?: number;
    durationSec?: number;
    difficulties?: string[];
    coverUrl?: string | null;
    ownerUid?: string;
    storageMode?: 'cloud' | 'local';
  },
  requestedDifficulty: Difficulty,
  onProgress?: (progress: SngDownloadProgress) => void,
): Promise<{ song: SongMeta; difficulty: Difficulty; chart: SongChartData; audioBlob: Blob | null }> {
  const md5 = meta.md5.trim().toLowerCase();
  const songId = sngSongId(md5);

  let bundle = await getLocalSngBundle(md5);
  let audioBlob: Blob | null = null;

  if (bundle) {
    if (bundle.hasAudioBlob) {
      audioBlob = await getLocalAudioBlob(songId).catch(() => null);
      if (!audioBlob) {
        // Cache evicted audio blob — re-fetch cleanly
        const downloaded = await downloadAndCacheSng(
          md5,
          {
            md5,
            name: meta.title,
            artist: meta.artist,
            genre: meta.genre,
            charter: meta.charter,
            durationSec: meta.durationSec,
            difficulties: meta.difficulties,
            albumArtUrl: meta.coverUrl,
          },
          onProgress,
        );
        bundle = downloaded.bundle;
        audioBlob = downloaded.audioBlob;
      }
    }
  } else {
    const downloaded = await downloadAndCacheSng(
      md5,
      {
        md5,
        name: meta.title,
        artist: meta.artist,
        genre: meta.genre,
        charter: meta.charter,
        durationSec: meta.durationSec,
        difficulties: meta.difficulties,
        albumArtUrl: meta.coverUrl,
      },
      onProgress,
    );
    bundle = downloaded.bundle;
    audioBlob = downloaded.audioBlob;
  }

  const chosenDiff: Difficulty = bundle.difficulties.includes(requestedDifficulty)
    ? requestedDifficulty
    : bundle.difficulties.includes('expert')
      ? 'expert'
      : bundle.difficulties.includes('hard')
        ? 'hard'
        : bundle.difficulties[0];

  const chartPayload = bundle.charts[chosenDiff];
  const song: SongMeta = {
    id: songId,
    title: bundle.title || meta.title,
    artist: bundle.artist || meta.artist,
    genre: bundle.genre || meta.genre || 'Rock',
    bpm: bundle.bpm || meta.bpm || 120,
    durationSec: bundle.durationSec || meta.durationSec || 180,
    difficulties: bundle.difficulties,
    source: 'community',
    ownerUid: meta.ownerUid || 'local',
    ownerName: bundle.charter || meta.charter || 'enchor.us',
    playCount: 0,
    searchTitle: `${bundle.title} ${bundle.artist} ${bundle.genre} sng`.toLowerCase(),
    ...(meta.coverUrl && /^https:\/\/.+/.test(meta.coverUrl) ? { coverUrl: meta.coverUrl } : {}),
    enchorMd5: md5,
    ...(bundle.charter ? { charter: bundle.charter } : {}),
    storageMode: meta.storageMode || 'local',
    isCachedLocally: true,
    createdAtMs: bundle.cachedAtMs,
  };

  return {
    song,
    difficulty: chosenDiff,
    chart: {
      songId,
      difficulty: chosenDiff,
      audioSyncOffsetMs: bundle.offsetMs || 0,
      notes: chartPayload.notes,
      sections: chartPayload.sections,
      backingNotes: bundle.backingNotes || [],
    },
    audioBlob,
  };
}
