export type Difficulty = 'easy' | 'medium' | 'hard' | 'expert';

export type SongSource = 'official' | 'community' | 'ai';

export interface NoteEvent {
  id: string;
  timeMs: number;
  lane: 0 | 1 | 2 | 3 | 4; // 0=Green, 1=Red, 2=Yellow, 3=Blue, 4=Orange
  durationMs: number;
  isHopo?: boolean;
  isStarPower?: boolean;
  midiPitch?: number;
}

export interface SectionMarker {
  name: string;
  startMs: number;
  endMs: number;
  energy?: number;
  pattern?: string;
}

export interface MidiNoteEvent {
  pitch: number;
  velocity: number;
  startMs: number;
  durationMs: number;
  channel: number;
  trackIndex: number;
}

export interface MidiTrackInfo {
  index: number;
  name: string;
  noteCount: number;
  minPitch: number;
  maxPitch: number;
  channel: number;
  isDrum: boolean;
  notes: MidiNoteEvent[];
}

export interface ParsedMidi {
  format: number;
  ticksPerBeat: number;
  bpm: number;
  durationSec: number;
  tracks: MidiTrackInfo[];
  allNotes: MidiNoteEvent[];
}

export interface MidiSegmentSummary {
  startMs: number;
  endMs: number;
  noteCount: number;
  avgPitch: number;
  minPitch: number;
  maxPitch: number;
  chordRatio: number;
  densityPerSec: number;
}

export interface ChartAiPlan {
  genre: string;
  difficultyRating: number;
  summary: string;
  laneBias: 'balanced' | 'low' | 'mid' | 'high' | 'wide';
  hopoSensitivity: number;
  sections: {
    name: string;
    startMs: number;
    endMs: number;
    energy: number;
    pattern: 'riff' | 'chords' | 'lead' | 'arpeggio' | 'gallop' | 'breakdown' | 'solo';
    chordAllowance: number;
    starPower: boolean;
  }[];
}

export interface SongMeta {
  id: string;
  title: string;
  artist: string;
  genre: string;
  bpm: number;
  durationSec: number;
  difficulties: Difficulty[];
  source: SongSource;
  ownerUid: string;
  ownerName: string;
  playCount: number;
  searchTitle: string;
  coverUrl?: string;
  youtubeVideoId?: string;
  enchorMd5?: string;
  charter?: string;
  storageMode?: 'cloud' | 'local';
  isCachedLocally?: boolean;
  isBuiltIn?: boolean;
  createdAtMs?: number;
}

export interface YoutubeVideoMeta {
  videoId: string;
  title: string;
  artist: string;
  authorName: string;
  thumbnailUrl: string;
  durationSec?: number;
  bpm?: number;
  genre?: string;
}

export interface YoutubeSourceLink {
  url: string;
  title?: string;
}

export interface YoutubeAiPlan extends ChartAiPlan {
  bpm: number;
  durationSec: number;
  firstBeatMs?: number;
  presetId?: string;
  detectedBy?: 'auto-web' | 'cache' | 'local';
  sources?: YoutubeSourceLink[];
}

export interface SongChartData {
  songId: string;
  difficulty: Difficulty;
  audioSyncOffsetMs: number;
  notes: NoteEvent[];
  sections: SectionMarker[];
  backingNotes?: MidiNoteEvent[];
}

export interface LeaderboardEntry {
  id: string;
  songId: string;
  uid: string;
  displayName: string;
  difficulty: Difficulty;
  score: number;
  accuracy: number;
  maxCombo: number;
  stars: number;
  createdAtMs?: number;
}

export interface RunResult {
  songId: string;
  songTitle: string;
  difficulty: Difficulty;
  score: number;
  accuracy: number;
  maxCombo: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  totalNotes: number;
  stars: number;
  passed: boolean;
}

export interface LiveHudSnapshot {
  score: number;
  combo: number;
  maxCombo: number;
  multiplier: number;
  rockMeter: number; // 0-100
  starPower: number; // 0-100
  starPowerActive: boolean;
  accuracy: number;
  progress: number; // 0-1
  currentTimeMs: number;
  durationMs: number;
  sectionName: string;
  lastJudgement: { label: 'PERFEITO' | 'BOM' | 'OK' | 'ERRO'; seq: number } | null;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  failed: boolean;
  finished: boolean;
}

export type CharacterBodyType = 'slim' | 'athletic' | 'heavy';
export type CharacterFaceStyle = 'clean' | 'corpse' | 'glam' | 'scar';
export type CharacterHairStyle = 'spiky' | 'long' | 'mohawk' | 'pompadour' | 'dreads' | 'bandana';
export type CharacterOutfitStyle = 'leather_jacket' | 'denim_vest' | 'gothic_coat' | 'grunge_tank' | 'glam_coat';
export type CharacterEyewear = 'none' | 'aviator' | 'round' | 'visor';
export type CharacterHeadwear = 'none' | 'tophat' | 'cowboy' | 'beanie' | 'crown';
export type CharacterGearStyle = 'none' | 'wristbands' | 'bullet_belt' | 'chains';
export type CharacterMetalTone = 'silver' | 'gold' | 'dark';
export type CharacterGuitarShape = 'singlecut' | 'flying_v' | 'explorer' | 'doublecut' | 'radical';
export type CharacterGuitarFinish = 'matte' | 'gloss' | 'metallic';
export type MocapPoseId = 'idle' | 'riff' | 'solo' | 'headbang' | 'starpower' | 'victory';

export interface CharacterAppearance {
  bodyType: CharacterBodyType;
  skinTone: string;
  faceStyle: CharacterFaceStyle;
  hairStyle: CharacterHairStyle;
  hairColor: string;
  hairHighlight: string;
  outfitStyle: CharacterOutfitStyle;
  outfitPrimary: string;
  outfitSecondary: string;
  pantsColor: string;
  bootColor: string;
  eyewear: CharacterEyewear;
  headwear: CharacterHeadwear;
  gearStyle: CharacterGearStyle;
  metalTone: CharacterMetalTone;
  guitarShape: CharacterGuitarShape;
  guitarBodyColor: string;
  guitarAccentColor: string;
  guitarFinish: CharacterGuitarFinish;
  strapColor: string;
}

export interface CharacterPreset extends CharacterAppearance {
  id: string;
  name: string;
  ownerUid: string;
  isActive: boolean;
  storageMode?: 'cloud' | 'local';
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface DuelPlayerState {
  clientId: string;
  uid: string;
  displayName: string;
  difficulty: Difficulty;
  ready: boolean;
  hasTrack?: boolean;
  score: number;
  combo: number;
  maxCombo: number;
  accuracy: number;
  rockMeter: number;
  starPowerActive: boolean;
  finished: boolean;
  character?: CharacterAppearance;
}

export type RoomMode = 'duel' | 'party';

export interface DuelRoomState {
  code: string;
  hostClientId: string;
  mode?: RoomMode;
  maxPlayers?: number;
  status: 'lobby' | 'countdown' | 'playing' | 'finished';
  songId: string;
  songTitle: string;
  songArtist: string;
  bpm: number;
  durationSec: number;
  enchorMd5?: string;
  songCoverUrl?: string;
  difficulties?: Difficulty[];
  startTimestamp: number | null;
  paused?: boolean;
  pausedBy?: string;
  pausedElapsedMs?: number;
  resumeTimestamp?: number | null;
  serverNow: number;
  players: DuelPlayerState[];
}

export interface OpenRoomSummary {
  code: string;
  mode?: RoomMode;
  maxPlayers?: number;
  songId: string;
  songTitle: string;
  songArtist: string;
  playerCount: number;
  hostName: string;
  hasSng?: boolean;
  createdAt: number;
}

export const FRET_CONFIG = [
  { lane: 0 as const, label: 'Verde', keyLabel: 'A', altKey: '1', hex: '#22c55e', threeHex: 0x22c55e, shape: '●' },
  { lane: 1 as const, label: 'Vermelho', keyLabel: 'S', altKey: '2', hex: '#ef4444', threeHex: 0xef4444, shape: '▲' },
  { lane: 2 as const, label: 'Amarelo', keyLabel: 'J', altKey: '3', hex: '#eab308', threeHex: 0xeab308, shape: '◆' },
  { lane: 3 as const, label: 'Azul', keyLabel: 'K', altKey: '4', hex: '#3b82f6', threeHex: 0x3b82f6, shape: '■' },
  { lane: 4 as const, label: 'Laranja', keyLabel: 'L', altKey: '5', hex: '#f97316', threeHex: 0xf97316, shape: '★' },
];

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  easy: 'Fácil',
  medium: 'Médio',
  hard: 'Difícil',
  expert: 'Expert',
};

export const STAGE_BACKDROP_URL = '/src/assets/images/rock_stage_backdrop_1798586086346.jpg';
export const COVER_HEAVY_URL = '/src/assets/images/album_heavy_riff_1798586086476.jpg';
export const COVER_TUBE_URL = '/src/assets/images/album_arena_solo_1798586086626.jpg';
