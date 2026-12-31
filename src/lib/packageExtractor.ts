import { unzip } from 'fflate';
import type { CloneHeroIniMeta } from './cloneHeroParser';
import { parseSongIni } from './cloneHeroParser';

export interface ExtractedSongPackage {
  containerType: 'sng' | 'zip';
  iniMeta: CloneHeroIniMeta;
  iniFileName: string;
  chartText: string | null;
  chartFileName: string;
  midiBuffer: ArrayBuffer | null;
  midiFileName: string;
  audioFile: File | null;
  extraAudioCount: number;
  coverObjectUrl: string | null;
}

const MAX_ARCHIVE_BYTES = 220 * 1024 * 1024; // 220 MB safety cap
const MAX_ZIP_FILES = 250;
const MAX_SINGLE_FILE_BYTES = 140 * 1024 * 1024; // 140 MB safety cap
const MAX_TEXT_BYTES = 12 * 1024 * 1024; // 12 MB max for .chart/.ini/.mid

const AUDIO_EXT_RE = /\.(opus|ogg|mp3|wav|m4a|flac)$/i;
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp)$/i;

function baseFilename(fullPath: string): string {
  const parts = fullPath.replace(/\\/g, '/').split('/');
  return (parts[parts.length - 1] || fullPath).trim();
}

function rankAudioName(filename: string): number {
  const clean = baseFilename(filename).toLowerCase().replace(AUDIO_EXT_RE, '');
  if (clean === 'song' || clean === 'audio' || clean === 'mix') return 0;
  if (clean === 'guitar') return 1;
  if (clean === 'rhythm' || clean === 'backing') return 2;
  if (clean === 'preview') return 99;
  return 10;
}

function mimeForAudioName(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  return 'application/octet-stream';
}

function mimeForImageName(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function decodeTextFlexible(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes).replace(/^\uFEFF/, '');
  }
}

function unmaskSngFileBytes(
  rawBytes: Uint8Array,
  offset: number,
  length: number,
  xorMask: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = rawBytes[offset + i] ^ xorMask[i & 15] ^ (i & 0xff);
  }
  return out;
}

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(u8.byteLength);
  copy.set(u8);
  return copy.buffer;
}

export function isSngMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 26 &&
    bytes[0] === 0x53 && // S
    bytes[1] === 0x4e && // N
    bytes[2] === 0x47 && // G
    bytes[3] === 0x50 && // P
    bytes[4] === 0x4b && // K
    bytes[5] === 0x47 // G
  );
}

/**
 * Unpacks a Clone Hero / enchor.us .sng (SNGPKG v1) binary container locally in the browser.
 * Extracts metadata, notes.chart / notes.mid, song.ini, primary audio stem, and optional album art.
 */
export async function unpackSngFile(file: File): Promise<ExtractedSongPackage> {
  if (file.size > MAX_ARCHIVE_BYTES) {
    throw new Error('O arquivo .sng excede o limite de 220 MB para leitura segura no navegador.');
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  if (!isSngMagic(bytes)) {
    throw new Error('Arquivo .sng inválido (assinatura SNGPKG não encontrada).');
  }

  const version = view.getUint32(6, true);
  if (version < 1 || version > 10) {
    throw new Error(`Versão do pacote .sng não suportada (v${version}).`);
  }

  const xorMask = bytes.slice(10, 26);

  // Metadata section
  let pos = 26;
  if (pos + 16 > bytes.length) {
    throw new Error('Cabeçalho de metadados do arquivo .sng incompleto.');
  }
  const metadataLen = Number(view.getBigUint64(pos, true));
  pos += 8;
  const metadataEnd = pos + metadataLen;
  const metadataCount = Number(view.getBigUint64(pos, true));
  pos += 8;

  const sngMeta: Record<string, string> = {};
  const utf8 = new TextDecoder('utf-8');
  const safeMetaCount = Math.min(2000, metadataCount);

  for (let i = 0; i < safeMetaCount && pos + 8 <= metadataEnd && pos + 8 <= bytes.length; i += 1) {
    const keyLen = view.getInt32(pos, true);
    pos += 4;
    if (keyLen < 0 || pos + keyLen + 4 > bytes.length) break;
    const key = utf8.decode(bytes.subarray(pos, pos + keyLen)).trim().toLowerCase();
    pos += keyLen;

    const valLen = view.getInt32(pos, true);
    pos += 4;
    if (valLen < 0 || pos + valLen > bytes.length) break;
    const val = utf8.decode(bytes.subarray(pos, pos + valLen)).trim();
    pos += valLen;

    if (key && val) sngMeta[key] = val;
  }

  // Advance cleanly past metadata block
  pos = Math.min(bytes.length, metadataEnd);
  if (pos + 16 > bytes.length) {
    throw new Error('Tabela de arquivos do pacote .sng não encontrada.');
  }

  const fileMetaLen = Number(view.getBigUint64(pos, true));
  pos += 8;
  const fileMetaEnd = pos + fileMetaLen;
  const fileCount = Number(view.getBigUint64(pos, true));
  pos += 8;

  interface SngEntry {
    path: string;
    name: string;
    length: number;
    index: number;
  }

  const entries: SngEntry[] = [];
  const safeFileCount = Math.min(MAX_ZIP_FILES, fileCount);

  for (let i = 0; i < safeFileCount && pos + 17 <= fileMetaEnd && pos + 17 <= bytes.length; i += 1) {
    const nameLen = bytes[pos++];
    if (pos + nameLen + 16 > bytes.length) break;
    const relPath = utf8.decode(bytes.subarray(pos, pos + nameLen));
    pos += nameLen;
    const contentsLen = Number(view.getBigUint64(pos, true));
    pos += 8;
    const contentsIndex = Number(view.getBigUint64(pos, true));
    pos += 8;

    if (
      contentsLen > 0 &&
      contentsLen <= MAX_SINGLE_FILE_BYTES &&
      contentsIndex >= 0 &&
      contentsIndex + contentsLen <= bytes.length
    ) {
      entries.push({
        path: relPath,
        name: baseFilename(relPath),
        length: contentsLen,
        index: contentsIndex,
      });
    }
  }

  // Classify only needed assets (skip heavy video.mp4, etc.)
  const chartEntry =
    entries.find((e) => e.name.toLowerCase() === 'notes.chart') ||
    entries.find((e) => e.name.toLowerCase().endsWith('.chart')) ||
    null;

  const midiEntry =
    entries.find((e) => e.name.toLowerCase() === 'notes.mid') ||
    entries.find((e) => /\.(mid|midi)$/i.test(e.name)) ||
    null;

  const iniEntry =
    entries.find((e) => e.name.toLowerCase() === 'song.ini') ||
    entries.find((e) => e.name.toLowerCase().endsWith('.ini')) ||
    null;

  const audioCandidates = entries
    .filter((e) => AUDIO_EXT_RE.test(e.name))
    .sort((a, b) => rankAudioName(a.name) - rankAudioName(b.name));
  const nonPreviewAudio = audioCandidates.filter((e) => rankAudioName(e.name) < 90);
  const chosenAudio = nonPreviewAudio[0] || audioCandidates[0] || null;

  const coverEntry =
    entries.find((e) => /^album\.(jpg|jpeg|png|webp)$/i.test(e.name) && e.length <= 5 * 1024 * 1024) ||
    entries.find((e) => IMAGE_EXT_RE.test(e.name) && !/background/i.test(e.name) && e.length <= 5 * 1024 * 1024) ||
    null;

  let iniMeta: CloneHeroIniMeta = {
    name: sngMeta.name,
    artist: sngMeta.artist,
    genre: sngMeta.genre,
    charter: sngMeta.charter || sngMeta.frets,
    ...(Number.isFinite(Number(sngMeta.delay)) ? { delayMs: Math.round(Number(sngMeta.delay)) } : {}),
    ...(Number.isFinite(Number(sngMeta.song_length)) && Number(sngMeta.song_length) > 0
      ? { songLengthMs: Math.round(Number(sngMeta.song_length)) }
      : {}),
  };

  let iniFileName = '';
  if (iniEntry && iniEntry.length <= MAX_TEXT_BYTES) {
    const unmaskedIni = unmaskSngFileBytes(bytes, iniEntry.index, iniEntry.length, xorMask);
    const parsedIni = parseSongIni(decodeTextFlexible(unmaskedIni));
    iniMeta = { ...iniMeta, ...parsedIni };
    iniFileName = iniEntry.name;
  } else if (Object.keys(sngMeta).length > 0) {
    iniFileName = 'Metadados .sng';
  }

  let chartText: string | null = null;
  let chartFileName = '';
  if (chartEntry && chartEntry.length <= MAX_TEXT_BYTES) {
    const unmaskedChart = unmaskSngFileBytes(bytes, chartEntry.index, chartEntry.length, xorMask);
    chartText = decodeTextFlexible(unmaskedChart);
    chartFileName = chartEntry.name;
  }

  let midiBuffer: ArrayBuffer | null = null;
  let midiFileName = '';
  if (!chartText && midiEntry && midiEntry.length <= MAX_TEXT_BYTES) {
    const unmaskedMidi = unmaskSngFileBytes(bytes, midiEntry.index, midiEntry.length, xorMask);
    midiBuffer = toArrayBuffer(unmaskedMidi);
    midiFileName = midiEntry.name;
  }

  let audioFile: File | null = null;
  if (chosenAudio) {
    const unmaskedAudio = unmaskSngFileBytes(bytes, chosenAudio.index, chosenAudio.length, xorMask);
    audioFile = new File([toArrayBuffer(unmaskedAudio)], chosenAudio.name, {
      type: mimeForAudioName(chosenAudio.name),
    });
  }

  let coverObjectUrl: string | null = null;
  if (coverEntry) {
    const unmaskedImg = unmaskSngFileBytes(bytes, coverEntry.index, coverEntry.length, xorMask);
    coverObjectUrl = URL.createObjectURL(
      new Blob([toArrayBuffer(unmaskedImg)], { type: mimeForImageName(coverEntry.name) }),
    );
  }

  return {
    containerType: 'sng',
    iniMeta,
    iniFileName,
    chartText,
    chartFileName,
    midiBuffer,
    midiFileName,
    audioFile,
    extraAudioCount: Math.max(0, audioCandidates.length - (audioFile ? 1 : 0)),
    coverObjectUrl,
  };
}

/**
 * Unpacks a Clone Hero .zip song package locally in the browser using fflate.
 */
export async function unpackZipFile(file: File): Promise<ExtractedSongPackage> {
  if (file.size > MAX_ARCHIVE_BYTES) {
    throw new Error('O arquivo .zip excede o limite de 220 MB para leitura segura no navegador.');
  }

  const buffer = await file.arrayBuffer();
  const rawBytes = new Uint8Array(buffer);

  let entryCount = 0;
  let totalUnpacked = 0;

  const unzipped = await new Promise<Record<string, Uint8Array>>((resolve, reject) => {
    unzip(
      rawBytes,
      {
        filter: (info) => {
          const lower = info.name.toLowerCase();
          if (lower.endsWith('/') || lower.includes('__macosx/') || info.name.includes('..')) {
            return false;
          }
          entryCount += 1;
          if (entryCount > MAX_ZIP_FILES) return false;
          if (info.originalSize > MAX_SINGLE_FILE_BYTES) return false;
          totalUnpacked += info.originalSize;
          if (totalUnpacked > MAX_ARCHIVE_BYTES * 2) return false;

          const name = baseFilename(info.name).toLowerCase();
          // Only decompress files we actually use (skip video backgrounds)
          return (
            name.endsWith('.chart') ||
            name.endsWith('.mid') ||
            name.endsWith('.midi') ||
            name.endsWith('.ini') ||
            AUDIO_EXT_RE.test(name) ||
            (IMAGE_EXT_RE.test(name) && !/background/i.test(name) && info.originalSize <= 5 * 1024 * 1024)
          );
        },
      },
      (err, files) => {
        if (err) reject(err);
        else resolve(files);
      },
    );
  });

  const entries = Object.entries(unzipped).map(([fullPath, data]) => ({
    path: fullPath,
    name: baseFilename(fullPath),
    data,
  }));

  if (entries.length === 0) {
    throw new Error('O arquivo .zip não contém arquivos de música Clone Hero compatíveis.');
  }

  const chartEntry =
    entries.find((e) => e.name.toLowerCase() === 'notes.chart') ||
    entries.find((e) => e.name.toLowerCase().endsWith('.chart')) ||
    null;

  const midiEntry =
    entries.find((e) => e.name.toLowerCase() === 'notes.mid') ||
    entries.find((e) => /\.(mid|midi)$/i.test(e.name)) ||
    null;

  const iniEntry =
    entries.find((e) => e.name.toLowerCase() === 'song.ini') ||
    entries.find((e) => e.name.toLowerCase().endsWith('.ini')) ||
    null;

  const audioCandidates = entries
    .filter((e) => AUDIO_EXT_RE.test(e.name))
    .sort((a, b) => rankAudioName(a.name) - rankAudioName(b.name));
  const nonPreviewAudio = audioCandidates.filter((e) => rankAudioName(e.name) < 90);
  const chosenAudio = nonPreviewAudio[0] || audioCandidates[0] || null;

  const coverEntry =
    entries.find((e) => /^album\.(jpg|jpeg|png|webp)$/i.test(e.name)) ||
    entries.find((e) => IMAGE_EXT_RE.test(e.name)) ||
    null;

  let iniMeta: CloneHeroIniMeta = {};
  let iniFileName = '';
  if (iniEntry && iniEntry.data.byteLength <= MAX_TEXT_BYTES) {
    iniMeta = parseSongIni(decodeTextFlexible(iniEntry.data));
    iniFileName = iniEntry.name;
  }

  let chartText: string | null = null;
  let chartFileName = '';
  if (chartEntry && chartEntry.data.byteLength <= MAX_TEXT_BYTES) {
    chartText = decodeTextFlexible(chartEntry.data);
    chartFileName = chartEntry.name;
  }

  let midiBuffer: ArrayBuffer | null = null;
  let midiFileName = '';
  if (!chartText && midiEntry && midiEntry.data.byteLength <= MAX_TEXT_BYTES) {
    midiBuffer = toArrayBuffer(midiEntry.data);
    midiFileName = midiEntry.name;
  }

  const audioFile = chosenAudio
    ? new File([toArrayBuffer(chosenAudio.data)], chosenAudio.name, {
        type: mimeForAudioName(chosenAudio.name),
      })
    : null;

  const coverObjectUrl = coverEntry
    ? URL.createObjectURL(new Blob([toArrayBuffer(coverEntry.data)], { type: mimeForImageName(coverEntry.name) }))
    : null;

  return {
    containerType: 'zip',
    iniMeta,
    iniFileName,
    chartText,
    chartFileName,
    midiBuffer,
    midiFileName,
    audioFile,
    extraAudioCount: Math.max(0, audioCandidates.length - (audioFile ? 1 : 0)),
    coverObjectUrl,
  };
}
