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
import type {
  CharacterAppearance,
  CharacterBodyType,
  CharacterEyewear,
  CharacterFaceStyle,
  CharacterGearStyle,
  CharacterGuitarFinish,
  CharacterGuitarShape,
  CharacterHairStyle,
  CharacterHeadwear,
  CharacterMetalTone,
  CharacterOutfitStyle,
  CharacterPreset,
} from '../types/game';
import { db, handleFirestoreError, OperationType } from './firebase';

const LOCAL_CHARS_KEY = 'riffforge.characters.v1';
const ACTIVE_CHAR_ID_KEY = 'riffforge.activeCharacterId.v1';
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const CHAR_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export const BODY_OPTIONS: { id: CharacterBodyType; label: string }[] = [
  { id: 'slim', label: 'Magro Punk' },
  { id: 'athletic', label: 'Atlético Rock' },
  { id: 'heavy', label: 'Pesado Metal' },
];

export const FACE_OPTIONS: { id: CharacterFaceStyle; label: string }[] = [
  { id: 'clean', label: 'Limpo' },
  { id: 'corpse', label: 'Corpse Paint' },
  { id: 'glam', label: 'Sombra Glam' },
  { id: 'scar', label: 'Cicatriz Rock' },
];

export const HAIR_OPTIONS: { id: CharacterHairStyle; label: string }[] = [
  { id: 'spiky', label: 'Espetado Punk' },
  { id: 'long', label: 'Longo Metal' },
  { id: 'mohawk', label: 'Moicano' },
  { id: 'pompadour', label: 'Topete Classic' },
  { id: 'dreads', label: 'Dreads' },
  { id: 'bandana', label: 'Raspado + Bandana' },
];

export const OUTFIT_OPTIONS: { id: CharacterOutfitStyle; label: string }[] = [
  { id: 'leather_jacket', label: 'Jaqueta de Couro' },
  { id: 'denim_vest', label: 'Colete Jeans' },
  { id: 'gothic_coat', label: 'Sobretudo Gótico' },
  { id: 'grunge_tank', label: 'Regata Grunge' },
  { id: 'glam_coat', label: 'Casaco Glam' },
];

export const EYEWEAR_OPTIONS: { id: CharacterEyewear; label: string }[] = [
  { id: 'none', label: 'Nenhum' },
  { id: 'aviator', label: 'Aviador' },
  { id: 'round', label: 'Redondo' },
  { id: 'visor', label: 'Visor Escuro' },
];

export const HEADWEAR_OPTIONS: { id: CharacterHeadwear; label: string }[] = [
  { id: 'none', label: 'Nenhum' },
  { id: 'tophat', label: 'Cartola' },
  { id: 'cowboy', label: 'Cowboy' },
  { id: 'beanie', label: 'Gorrinho' },
  { id: 'crown', label: 'Coroa Espinhos' },
];

export const GEAR_OPTIONS: { id: CharacterGearStyle; label: string }[] = [
  { id: 'none', label: 'Nenhum' },
  { id: 'wristbands', label: 'Munhequeiras' },
  { id: 'bullet_belt', label: 'Cinto Bullet' },
  { id: 'chains', label: 'Correntes' },
];

export const METAL_OPTIONS: { id: CharacterMetalTone; label: string; hex: string }[] = [
  { id: 'silver', label: 'Cromado', hex: '#d4d8e0' },
  { id: 'gold', label: 'Latão/Ouro', hex: '#d9b05a' },
  { id: 'dark', label: 'Aço Negro', hex: '#383d47' },
];

export const GUITAR_SHAPE_OPTIONS: { id: CharacterGuitarShape; label: string }[] = [
  { id: 'singlecut', label: 'Single-Cut' },
  { id: 'flying_v', label: 'Flying V' },
  { id: 'explorer', label: 'Explorer' },
  { id: 'doublecut', label: 'Double-Cut' },
  { id: 'radical', label: 'Radical Metal' },
];

export const GUITAR_FINISH_OPTIONS: { id: CharacterGuitarFinish; label: string }[] = [
  { id: 'gloss', label: 'Laqueada' },
  { id: 'metallic', label: 'Metálica' },
  { id: 'matte', label: 'Fosca' },
];

export const SKIN_SWATCHES = ['#f3cfb4', '#e5b592', '#cc936b', '#a86e49', '#7d4d30', '#51311e'];
export const HAIR_SWATCHES = ['#151315', '#3b2416', '#854d1e', '#d6b05c', '#991b1b', '#e2e8f0', '#4f46e5', '#15803d'];
export const CLOTH_SWATCHES = ['#16171c', '#29211d', '#7f1d1d', '#1e3a5f', '#365314', '#4c1d95', '#b45309', '#d4d4d8', '#78350f', '#9f1239'];
export const GUITAR_SWATCHES = ['#b91c1c', '#18181b', '#d97706', '#1d4ed8', '#f5f5f4', '#6d28d9', '#15803d', '#9a3412', '#d4a853', '#0f766e'];

export const STARTER_ARCHETYPES: CharacterPreset[] = [
  {
    id: 'preset-iron-duke',
    name: 'Iron Duke',
    ownerUid: 'builtin',
    isActive: true,
    bodyType: 'heavy',
    skinTone: '#e5b592',
    faceStyle: 'scar',
    hairStyle: 'long',
    hairColor: '#151315',
    hairHighlight: '#3b2416',
    outfitStyle: 'leather_jacket',
    outfitPrimary: '#16171c',
    outfitSecondary: '#7f1d1d',
    pantsColor: '#18181b',
    bootColor: '#111113',
    eyewear: 'none',
    headwear: 'none',
    gearStyle: 'bullet_belt',
    metalTone: 'silver',
    guitarShape: 'flying_v',
    guitarBodyColor: '#b91c1c',
    guitarAccentColor: '#18181b',
    guitarFinish: 'metallic',
    strapColor: '#18181b',
  },
  {
    id: 'preset-vex-punk',
    name: 'Vex Riot',
    ownerUid: 'builtin',
    isActive: false,
    bodyType: 'slim',
    skinTone: '#f3cfb4',
    faceStyle: 'clean',
    hairStyle: 'mohawk',
    hairColor: '#991b1b',
    hairHighlight: '#d6b05c',
    outfitStyle: 'denim_vest',
    outfitPrimary: '#1e3a5f',
    outfitSecondary: '#16171c',
    pantsColor: '#1c1917',
    bootColor: '#29211d',
    eyewear: 'visor',
    headwear: 'none',
    gearStyle: 'wristbands',
    metalTone: 'silver',
    guitarShape: 'doublecut',
    guitarBodyColor: '#d97706',
    guitarAccentColor: '#18181b',
    guitarFinish: 'gloss',
    strapColor: '#7f1d1d',
  },
  {
    id: 'preset-raven-goth',
    name: 'Raven Nocturne',
    ownerUid: 'builtin',
    isActive: false,
    bodyType: 'slim',
    skinTone: '#f3cfb4',
    faceStyle: 'corpse',
    hairStyle: 'spiky',
    hairColor: '#151315',
    hairHighlight: '#e2e8f0',
    outfitStyle: 'gothic_coat',
    outfitPrimary: '#16171c',
    outfitSecondary: '#4c1d95',
    pantsColor: '#16171c',
    bootColor: '#0f0f12',
    eyewear: 'none',
    headwear: 'tophat',
    gearStyle: 'chains',
    metalTone: 'silver',
    guitarShape: 'radical',
    guitarBodyColor: '#18181b',
    guitarAccentColor: '#d4d4d8',
    guitarFinish: 'gloss',
    strapColor: '#4c1d95',
  },
  {
    id: 'preset-nova-glam',
    name: 'Nova Flash',
    ownerUid: 'builtin',
    isActive: false,
    bodyType: 'athletic',
    skinTone: '#cc936b',
    faceStyle: 'glam',
    hairStyle: 'pompadour',
    hairColor: '#d6b05c',
    hairHighlight: '#9f1239',
    outfitStyle: 'glam_coat',
    outfitPrimary: '#9f1239',
    outfitSecondary: '#d4a853',
    pantsColor: '#18181b',
    bootColor: '#16171c',
    eyewear: 'aviator',
    headwear: 'none',
    gearStyle: 'chains',
    metalTone: 'gold',
    guitarShape: 'explorer',
    guitarBodyColor: '#f5f5f4',
    guitarAccentColor: '#d4a853',
    guitarFinish: 'metallic',
    strapColor: '#9f1239',
  },
  {
    id: 'preset-blind-joe',
    name: 'Dusty Joe',
    ownerUid: 'builtin',
    isActive: false,
    bodyType: 'athletic',
    skinTone: '#7d4d30',
    faceStyle: 'clean',
    hairStyle: 'dreads',
    hairColor: '#151315',
    hairHighlight: '#854d1e',
    outfitStyle: 'grunge_tank',
    outfitPrimary: '#78350f',
    outfitSecondary: '#29211d',
    pantsColor: '#1e3a5f',
    bootColor: '#29211d',
    eyewear: 'round',
    headwear: 'cowboy',
    gearStyle: 'wristbands',
    metalTone: 'gold',
    guitarShape: 'singlecut',
    guitarBodyColor: '#9a3412',
    guitarAccentColor: '#d4a853',
    guitarFinish: 'matte',
    strapColor: '#78350f',
  },
];

function safeHex(raw: unknown, fallback: string): string {
  return typeof raw === 'string' && HEX_RE.test(raw) ? raw : fallback;
}

function safeEnum<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

export function sanitizeCharacterAppearance(raw: unknown): CharacterAppearance {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const def = STARTER_ARCHETYPES[0];
  return {
    bodyType: safeEnum(src.bodyType, ['slim', 'athletic', 'heavy'] as const, def.bodyType),
    skinTone: safeHex(src.skinTone, def.skinTone),
    faceStyle: safeEnum(src.faceStyle, ['clean', 'corpse', 'glam', 'scar'] as const, def.faceStyle),
    hairStyle: safeEnum(src.hairStyle, ['spiky', 'long', 'mohawk', 'pompadour', 'dreads', 'bandana'] as const, def.hairStyle),
    hairColor: safeHex(src.hairColor, def.hairColor),
    hairHighlight: safeHex(src.hairHighlight, def.hairHighlight),
    outfitStyle: safeEnum(src.outfitStyle, ['leather_jacket', 'denim_vest', 'gothic_coat', 'grunge_tank', 'glam_coat'] as const, def.outfitStyle),
    outfitPrimary: safeHex(src.outfitPrimary, def.outfitPrimary),
    outfitSecondary: safeHex(src.outfitSecondary, def.outfitSecondary),
    pantsColor: safeHex(src.pantsColor, def.pantsColor),
    bootColor: safeHex(src.bootColor, def.bootColor),
    eyewear: safeEnum(src.eyewear, ['none', 'aviator', 'round', 'visor'] as const, def.eyewear),
    headwear: safeEnum(src.headwear, ['none', 'tophat', 'cowboy', 'beanie', 'crown'] as const, def.headwear),
    gearStyle: safeEnum(src.gearStyle, ['none', 'wristbands', 'bullet_belt', 'chains'] as const, def.gearStyle),
    metalTone: safeEnum(src.metalTone, ['silver', 'gold', 'dark'] as const, def.metalTone),
    guitarShape: safeEnum(src.guitarShape, ['singlecut', 'flying_v', 'explorer', 'doublecut', 'radical'] as const, def.guitarShape),
    guitarBodyColor: safeHex(src.guitarBodyColor, def.guitarBodyColor),
    guitarAccentColor: safeHex(src.guitarAccentColor, def.guitarAccentColor),
    guitarFinish: safeEnum(src.guitarFinish, ['matte', 'gloss', 'metallic'] as const, def.guitarFinish),
    strapColor: safeHex(src.strapColor, def.strapColor),
  };
}

export function extractAppearance(preset: CharacterPreset | CharacterAppearance): CharacterAppearance {
  return sanitizeCharacterAppearance(preset);
}

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function randomizeCharacterAppearance(): CharacterAppearance {
  return {
    bodyType: pick(BODY_OPTIONS).id,
    skinTone: pick(SKIN_SWATCHES),
    faceStyle: pick(FACE_OPTIONS).id,
    hairStyle: pick(HAIR_OPTIONS).id,
    hairColor: pick(HAIR_SWATCHES),
    hairHighlight: pick(HAIR_SWATCHES),
    outfitStyle: pick(OUTFIT_OPTIONS).id,
    outfitPrimary: pick(CLOTH_SWATCHES),
    outfitSecondary: pick(CLOTH_SWATCHES),
    pantsColor: pick(CLOTH_SWATCHES.slice(0, 6)),
    bootColor: pick(['#111113', '#16171c', '#29211d', '#3f1d1d']),
    eyewear: pick(EYEWEAR_OPTIONS).id,
    headwear: pick(HEADWEAR_OPTIONS).id,
    gearStyle: pick(GEAR_OPTIONS).id,
    metalTone: pick(METAL_OPTIONS).id,
    guitarShape: pick(GUITAR_SHAPE_OPTIONS).id,
    guitarBodyColor: pick(GUITAR_SWATCHES),
    guitarAccentColor: pick(GUITAR_SWATCHES),
    guitarFinish: pick(GUITAR_FINISH_OPTIONS).id,
    strapColor: pick(CLOTH_SWATCHES),
  };
}

export function generateCharacterId(): string {
  return `char-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function readLocalCharacters(): CharacterPreset[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_CHARS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && typeof x === 'object' && typeof x.id === 'string')
      .map((x) => ({
        ...sanitizeCharacterAppearance(x),
        id: CHAR_ID_RE.test(String(x.id)) ? String(x.id) : generateCharacterId(),
        name: String(x.name || 'Guitarrista').trim().slice(0, 40) || 'Guitarrista',
        ownerUid: String(x.ownerUid || 'local'),
        isActive: Boolean(x.isActive),
        storageMode: 'local' as const,
        createdAtMs: Number(x.createdAtMs) || 0,
        updatedAtMs: Number(x.updatedAtMs) || 0,
      }));
  } catch {
    return [];
  }
}

function writeLocalCharacters(list: CharacterPreset[]): void {
  try {
    window.localStorage.setItem(LOCAL_CHARS_KEY, JSON.stringify(list.slice(0, 30)));
  } catch {
    // Ignore storage quota errors
  }
}

export function getActiveCharacterId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_CHAR_ID_KEY);
  } catch {
    return null;
  }
}

export function setActiveCharacterId(id: string): void {
  try {
    window.localStorage.setItem(ACTIVE_CHAR_ID_KEY, id);
  } catch {
    // Ignore
  }
}

export async function listSavedCharacters(user: User | null): Promise<CharacterPreset[]> {
  const byId = new Map<string, CharacterPreset>();
  for (const local of readLocalCharacters()) {
    byId.set(local.id, local);
  }

  if (user) {
    const colPath = `users/${user.uid}/characters`;
    try {
      const q = query(
        collection(db, 'users', user.uid, 'characters'),
        where('ownerUid', '==', user.uid),
        orderBy('updatedAt', 'desc'),
        limit(30),
      );
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        const data = d.data();
        const id = CHAR_ID_RE.test(String(data.id || d.id)) ? String(data.id || d.id) : d.id;
        byId.set(id, {
          ...sanitizeCharacterAppearance(data),
          id,
          name: String(data.name || 'Guitarrista').trim().slice(0, 40) || 'Guitarrista',
          ownerUid: user.uid,
          isActive: Boolean(data.isActive),
          storageMode: 'cloud',
          createdAtMs: data.createdAt?.toMillis?.() || 0,
          updatedAtMs: data.updatedAt?.toMillis?.() || 0,
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }
  }

  return Array.from(byId.values()).sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
}

export async function saveCharacterPreset(
  preset: { id?: string; name: string; isActive?: boolean } & CharacterAppearance,
  user: User | null,
): Promise<CharacterPreset> {
  const id = preset.id && CHAR_ID_RE.test(preset.id) && !preset.id.startsWith('preset-')
    ? preset.id
    : generateCharacterId();
  const name = preset.name.trim().slice(0, 40) || 'Meu Guitarrista';
  const appearance = sanitizeCharacterAppearance(preset);
  const now = Date.now();
  const isActive = preset.isActive ?? true;

  let storageMode: 'cloud' | 'local' = 'local';
  const record: CharacterPreset = {
    ...appearance,
    id,
    name,
    ownerUid: user?.uid || 'local',
    isActive,
    storageMode: 'local',
    createdAtMs: now,
    updatedAtMs: now,
  };

  // Always update local fallback cache immediately
  const existingLocal = readLocalCharacters().filter((c) => c.id !== id);
  const updatedLocal = [
    record,
    ...existingLocal.map((c) => (isActive ? { ...c, isActive: false } : c)),
  ];
  writeLocalCharacters(updatedLocal);
  if (isActive) setActiveCharacterId(id);

  if (user) {
    const docPath = `users/${user.uid}/characters/${id}`;
    try {
      await setDoc(doc(db, 'users', user.uid, 'characters', id), {
        id,
        ownerUid: user.uid,
        name,
        isActive,
        ...appearance,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      storageMode = 'cloud';
    } catch (error) {
      // Keep local fallback intact and surface error to caller if needed
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }

  return { ...record, storageMode };
}

export async function deleteCharacterPreset(id: string, user: User | null): Promise<void> {
  if (!CHAR_ID_RE.test(id)) return;
  const remainingLocal = readLocalCharacters().filter((c) => c.id !== id);
  writeLocalCharacters(remainingLocal);
  if (getActiveCharacterId() === id) {
    setActiveCharacterId(remainingLocal[0]?.id || STARTER_ARCHETYPES[0].id);
  }

  if (user) {
    const docPath = `users/${user.uid}/characters/${id}`;
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'characters', id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }
  }
}

export async function loadActiveCharacter(user: User | null): Promise<CharacterPreset> {
  const activeId = getActiveCharacterId();
  let saved: CharacterPreset[] = [];
  try {
    saved = await listSavedCharacters(user);
  } catch {
    saved = readLocalCharacters();
  }
  if (activeId) {
    const found = saved.find((c) => c.id === activeId) || STARTER_ARCHETYPES.find((a) => a.id === activeId);
    if (found) return found;
  }
  const cloudOrLocalActive = saved.find((c) => c.isActive) || saved[0];
  return cloudOrLocalActive || STARTER_ARCHETYPES[0];
}
