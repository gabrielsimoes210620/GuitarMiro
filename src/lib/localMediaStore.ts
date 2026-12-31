import type { Difficulty, MidiNoteEvent, NoteEvent, SectionMarker } from '../types/game';

const DB_NAME = 'riffforge-local-media';
const STORE_AUDIO = 'audio-blobs';
const STORE_DRAFTS = 'chart-drafts';
const STORE_SNG_INDEX = 'saved-sngs';
const STORE_SNG_CHARTS = 'sng-charts';
const STORE_CHAR_SNAPSHOTS = 'character-snapshots';
const DB_VERSION = 4;

export interface CharacterSnapshotRecord {
  id: string;
  characterId: string;
  characterName: string;
  poseLabel: string;
  cameraLabel: string;
  blob: Blob;
  createdAtMs: number;
}

export interface LocalSavedSngRecord {
  md5: string;
  title: string;
  artist: string;
  genre: string;
  charter?: string;
  bpm: number;
  durationSec: number;
  difficulties: Difficulty[];
  coverUrl?: string;
  savedAtMs: number;
}

export interface CachedSngChartsBundle {
  md5: string;
  title: string;
  artist: string;
  genre: string;
  charter: string;
  bpm: number;
  durationSec: number;
  offsetMs: number;
  difficulties: Difficulty[];
  charts: Record<Difficulty, { notes: NoteEvent[]; sections: SectionMarker[] }>;
  hasAudioBlob: boolean;
  backingNotes?: MidiNoteEvent[];
  cachedAtMs: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_AUDIO)) {
        db.createObjectStore(STORE_AUDIO);
      }
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        db.createObjectStore(STORE_DRAFTS);
      }
      if (!db.objectStoreNames.contains(STORE_SNG_INDEX)) {
        db.createObjectStore(STORE_SNG_INDEX, { keyPath: 'md5' });
      }
      if (!db.objectStoreNames.contains(STORE_SNG_CHARTS)) {
        db.createObjectStore(STORE_SNG_CHARTS, { keyPath: 'md5' });
      }
      if (!db.objectStoreNames.contains(STORE_CHAR_SNAPSHOTS)) {
        db.createObjectStore(STORE_CHAR_SNAPSHOTS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalAudioBlob(songId: string, blob: Blob): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_AUDIO, 'readwrite');
    tx.objectStore(STORE_AUDIO).put(blob, songId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getLocalAudioBlob(songId: string): Promise<Blob | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_AUDIO, 'readonly');
    const req = tx.objectStore(STORE_AUDIO).get(songId);
    req.onsuccess = () => resolve((req.result as Blob) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteLocalAudioBlob(songId: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_AUDIO, 'readwrite');
    tx.objectStore(STORE_AUDIO).delete(songId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveEditorDraft(draftKey: string, payload: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DRAFTS, 'readwrite');
    tx.objectStore(STORE_DRAFTS).put(payload, draftKey);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getEditorDraft<T>(draftKey: string): Promise<T | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_DRAFTS, 'readonly');
    const req = tx.objectStore(STORE_DRAFTS).get(draftKey);
    req.onsuccess = () => resolve((req.result as T) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalSngEntry(entry: LocalSavedSngRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNG_INDEX, 'readwrite');
    tx.objectStore(STORE_SNG_INDEX).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listLocalSngEntries(): Promise<LocalSavedSngRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNG_INDEX, 'readonly');
    const req = tx.objectStore(STORE_SNG_INDEX).getAll();
    req.onsuccess = () => {
      const list = (req.result as LocalSavedSngRecord[]) || [];
      list.sort((a, b) => (b.savedAtMs || 0) - (a.savedAtMs || 0));
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteLocalSngEntry(md5: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNG_INDEX, 'readwrite');
    tx.objectStore(STORE_SNG_INDEX).delete(md5.toLowerCase());
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveLocalSngBundle(bundle: CachedSngChartsBundle): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNG_CHARTS, 'readwrite');
    tx.objectStore(STORE_SNG_CHARTS).put(bundle);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getLocalSngBundle(md5: string): Promise<CachedSngChartsBundle | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNG_CHARTS, 'readonly');
    const req = tx.objectStore(STORE_SNG_CHARTS).get(md5.toLowerCase());
    req.onsuccess = () => resolve((req.result as CachedSngChartsBundle) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function hasLocalSngBundle(md5: string): Promise<boolean> {
  if (!md5 || !/^[a-f0-9]{32}$/i.test(md5)) return false;
  try {
    const db = await openDb();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_SNG_CHARTS, 'readonly');
      const req = tx.objectStore(STORE_SNG_CHARTS).getKey(md5.toLowerCase());
      req.onsuccess = () => resolve(req.result !== undefined);
      req.onerror = () => resolve(false);
    });
  } catch {
    return false;
  }
}

export async function getCachedSngMd5Set(): Promise<Set<string>> {
  try {
    const db = await openDb();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_SNG_CHARTS, 'readonly');
      const req = tx.objectStore(STORE_SNG_CHARTS).getAllKeys();
      req.onsuccess = () => {
        const keys = (req.result as string[]) || [];
        resolve(new Set(keys.map((k) => String(k).toLowerCase())));
      };
      req.onerror = () => resolve(new Set());
    });
  } catch {
    return new Set();
  }
}

export async function deleteLocalSngBundle(md5: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNG_CHARTS, 'readwrite');
    tx.objectStore(STORE_SNG_CHARTS).delete(md5.toLowerCase());
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveCharacterSnapshot(record: CharacterSnapshotRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CHAR_SNAPSHOTS, 'readwrite');
    tx.objectStore(STORE_CHAR_SNAPSHOTS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listCharacterSnapshots(limitCount = 24): Promise<CharacterSnapshotRecord[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_CHAR_SNAPSHOTS, 'readonly');
      const req = tx.objectStore(STORE_CHAR_SNAPSHOTS).getAll();
      req.onsuccess = () => {
        const list = (req.result as CharacterSnapshotRecord[]) || [];
        list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
        resolve(list.slice(0, limitCount));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteCharacterSnapshot(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CHAR_SNAPSHOTS, 'readwrite');
    tx.objectStore(STORE_CHAR_SNAPSHOTS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
