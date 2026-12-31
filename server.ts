import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import express from 'express';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const app = express();
app.use(express.json({ limit: '4mb' }));

interface MidiSegmentSummary {
  startMs: number;
  endMs: number;
  noteCount: number;
  avgPitch: number;
  minPitch: number;
  maxPitch: number;
  chordRatio: number;
  densityPerSec: number;
}

interface GenerateChartRequest {
  title: string;
  artist?: string;
  bpm: number;
  durationSec: number;
  trackName?: string;
  segments: MidiSegmentSummary[];
  totalNotes: number;
  styleHint?: string;
}

interface SectionPlan {
  name: string;
  startMs: number;
  endMs: number;
  energy: number;
  pattern: string;
  chordAllowance: number;
  starPower: boolean;
}

interface ChartAiPlan {
  genre: string;
  difficultyRating: number;
  summary: string;
  laneBias: string;
  hopoSensitivity: number;
  sections: SectionPlan[];
}

app.post('/api/ai/generate-chart', async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY não configurada no servidor. Configure a chave em Settings > Secrets.',
      });
      return;
    }

    const body = req.body as GenerateChartRequest;
    if (!body || !Array.isArray(body.segments) || body.segments.length === 0) {
      res.status(400).json({ error: 'Resumo MIDI inválido: envie ao menos um segmento musical.' });
      return;
    }

    const safeTitle = String(body.title || 'Faixa Importada').slice(0, 120);
    const safeArtist = String(body.artist || 'Artista Desconhecido').slice(0, 100);
    const safeBpm = Math.max(40, Math.min(320, Number(body.bpm) || 120));
    const safeDuration = Math.max(5, Math.min(900, Number(body.durationSec) || 60));
    const safeTrack = String(body.trackName || 'Principal').slice(0, 80);
    const safeTotalNotes = Math.max(1, Math.min(50000, Number(body.totalNotes) || 1));
    const safeStyle = String(body.styleHint || 'Rock Clássico').slice(0, 60);
    const clippedSegments = body.segments.slice(0, 48).map((s) => ({
      startMs: Math.max(0, Math.round(Number(s.startMs) || 0)),
      endMs: Math.max(0, Math.round(Number(s.endMs) || 0)),
      noteCount: Math.max(0, Math.round(Number(s.noteCount) || 0)),
      avgPitch: Math.round(Number(s.avgPitch) || 60),
      minPitch: Math.round(Number(s.minPitch) || 48),
      maxPitch: Math.round(Number(s.maxPitch) || 72),
      chordRatio: Number(Math.max(0, Math.min(1, Number(s.chordRatio) || 0)).toFixed(2)),
      densityPerSec: Number(Math.max(0, Math.min(40, Number(s.densityPerSec) || 0)).toFixed(2)),
    }));

    const prompt = [
      `Você é um charter profissional de Guitar Hero / Clone Hero.`,
      `Analise o resumo estrutural deste arquivo MIDI e crie um plano de mapeamento rítmico musical e ergonômico para 5 trastes (Verde, Vermelho, Amarelo, Azul, Laranja).`,
      `Faixa: "${safeTitle}" — ${safeArtist}`,
      `Trilha MIDI selecionada: ${safeTrack} | Estilo desejado: ${safeStyle}`,
      `BPM: ${safeBpm} | Duração: ${safeDuration.toFixed(1)}s | Total de notas MIDI: ${safeTotalNotes}`,
      `Segmentos temporais (JSON): ${JSON.stringify(clippedSegments)}`,
      `Regras:`,
      `- Agrupe segmentos consecutivos em seções musicais nomeadas em português (ex.: Intro, Riff Principal, Verso, Pré-Refrão, Refrão, Ponte, Solo, Final).`,
      `- As seções devem cobrir de 0 até ${Math.round(safeDuration * 1000)} ms sem buracos.`,
      `- Defina energy de 1 a 10 conforme densidade e altura das notas.`,
      `- Defina pattern como um dos valores: "riff", "chords", "lead", "arpeggio", "gallop", "breakdown", "solo".`,
      `- Defina chordAllowance de 0 (sem acordes) a 1 (muitos power chords).`,
      `- Marque 2 ou 3 seções de maior impacto com starPower: true.`,
      `- Retorne difficultyRating de 1 a 10 e hopoSensitivity de 0.2 a 0.9.`,
      `- Escreva summary em português (máximo 2 frases objetivas).`,
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: prompt,
      system_instruction:
        'Responda exclusivamente com JSON válido seguindo exatamente o schema solicitado, sem markdown.',
      generation_config: {
        thinking_level: 'minimal',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            genre: { type: 'string' },
            difficultyRating: { type: 'integer' },
            summary: { type: 'string' },
            laneBias: { type: 'string', enum: ['balanced', 'low', 'mid', 'high', 'wide'] },
            hopoSensitivity: { type: 'number' },
            sections: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  startMs: { type: 'integer' },
                  endMs: { type: 'integer' },
                  energy: { type: 'integer' },
                  pattern: {
                    type: 'string',
                    enum: ['riff', 'chords', 'lead', 'arpeggio', 'gallop', 'breakdown', 'solo'],
                  },
                  chordAllowance: { type: 'number' },
                  starPower: { type: 'boolean' },
                },
                required: ['name', 'startMs', 'endMs', 'energy', 'pattern', 'chordAllowance', 'starPower'],
              },
            },
          },
          required: ['genre', 'difficultyRating', 'summary', 'laneBias', 'hopoSensitivity', 'sections'],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Resposta vazia do modelo de IA.' });
      return;
    }

    const plan = JSON.parse(raw) as ChartAiPlan;
    res.json({ plan });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[AI Generate Chart Error]', message);
    const isAuth = /PERMISSION_DENIED|API_KEY_INVALID|403|401/i.test(message);
    const isQuota = /RESOURCE_EXHAUSTED|429/i.test(message);
    const status = isAuth ? 403 : isQuota ? 429 : 500;
    res.status(status).json({
      error: isAuth
        ? 'Chave da API Gemini inválida ou sem permissão. Verifique em Settings > Secrets.'
        : isQuota
          ? 'Cota da API Gemini atingida. Aguarde ou verifique sua chave em Settings > Secrets.'
          : `Erro ao gerar chart com IA: ${message}`,
    });
  }
});

// ----- YouTube Metadata & AI Chart Planning Endpoints -----

function extractYoutubeVideoIdServer(raw: string): string | null {
  const input = raw.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(input)) return input;
  const patterns = [
    /(?:youtube\.com|music\.youtube\.com)\/watch\?(?:.*&)?v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = input.match(re);
    if (m && m[1]) return m[1];
  }
  return null;
}

function cleanYoutubeTitle(rawTitle: string, fallbackArtist: string): { title: string; artist: string } {
  const stripped = rawTitle
    .replace(/\s*[\(\[](official|oficial|video|vídeo|music video|lyric video|lyrics|audio|áudio|hd|4k|remastered|remaster|live|ao vivo|clipe).*?[\)\]]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const sepIdx = stripped.indexOf(' - ');
  if (sepIdx > 1 && sepIdx < stripped.length - 3) {
    return {
      artist: stripped.slice(0, sepIdx).trim().slice(0, 100),
      title: stripped.slice(sepIdx + 3).trim().slice(0, 120),
    };
  }
  return {
    title: (stripped || rawTitle || 'Música do YouTube').slice(0, 120),
    artist: (fallbackArtist.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim() || 'Artista').slice(0, 100),
  };
}

function parseIsoDurationToSec(iso: string): number | null {
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return null;
  const h = Number(m[1] || 0);
  const min = Number(m[2] || 0);
  const s = Number(m[3] || 0);
  const total = h * 3600 + min * 60 + s;
  return total >= 10 && total <= 900 ? total : null;
}

async function fetchYoutubeDurationSec(videoId: string): Promise<number | undefined> {
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}&hl=en`;
    const resp = await fetch(watchUrl, {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) return undefined;
    const html = await resp.text();

    const lenMatch = html.match(/"lengthSeconds"\s*:\s*"(\d+)"/);
    if (lenMatch && lenMatch[1]) {
      const secs = Number(lenMatch[1]);
      if (Number.isFinite(secs) && secs >= 10 && secs <= 900) return Math.round(secs);
    }

    const approxMatch = html.match(/"approxDurationMs"\s*:\s*"(\d+)"/);
    if (approxMatch && approxMatch[1]) {
      const secs = Math.round(Number(approxMatch[1]) / 1000);
      if (Number.isFinite(secs) && secs >= 10 && secs <= 900) return secs;
    }

    const isoMatch = html.match(/itemprop="duration"\s+content="(PT[^"]+)"/i);
    if (isoMatch && isoMatch[1]) {
      const secs = parseIsoDurationToSec(isoMatch[1]);
      if (secs !== null) return secs;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

interface DeezerTrackInfo {
  bpm?: number;
  durationSec?: number;
  genre?: string;
  sourceUrl?: string;
  title?: string;
}

async function fetchDeezerTrackInfo(artist: string, title: string): Promise<DeezerTrackInfo | null> {
  try {
    const cleanQ = `${artist} ${title}`.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim();
    if (cleanQ.length < 2) return null;
    const searchUrl = `https://api.deezer.com/search?q=${encodeURIComponent(cleanQ)}&limit=3`;
    const searchResp = await fetch(searchUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'RiffForge/1.0' },
      signal: AbortSignal.timeout(5000),
    });
    if (!searchResp.ok) return null;
    const searchData = (await searchResp.json()) as {
      data?: Array<{ id?: number; title?: string; duration?: number; link?: string; artist?: { name?: string } }>;
    };
    const list = searchData.data || [];
    if (list.length === 0) return null;

    const normArtist = artist.toLowerCase();
    const normTitle = title.toLowerCase();
    const best =
      list.find(
        (t) =>
          (t.title || '').toLowerCase().includes(normTitle.slice(0, 12)) &&
          (t.artist?.name || '').toLowerCase().includes(normArtist.slice(0, 8)),
      ) || list[0];

    if (!best?.id) return null;

    const trackResp = await fetch(`https://api.deezer.com/track/${best.id}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'RiffForge/1.0' },
      signal: AbortSignal.timeout(5000),
    });
    if (!trackResp.ok) {
      return {
        durationSec: best.duration && best.duration >= 15 && best.duration <= 900 ? Math.round(best.duration) : undefined,
        sourceUrl: best.link && best.link.startsWith('https://') ? best.link : undefined,
        title: best.title ? `Deezer · ${best.title}` : 'Deezer',
      };
    }

    const track = (await trackResp.json()) as {
      bpm?: number;
      duration?: number;
      link?: string;
      title?: string;
      artist?: { name?: string };
    };
    const bpm =
      typeof track.bpm === 'number' && track.bpm >= 40 && track.bpm <= 320 ? Math.round(track.bpm) : undefined;
    const durationSec =
      typeof track.duration === 'number' && track.duration >= 15 && track.duration <= 900
        ? Math.round(track.duration)
        : best.duration && best.duration >= 15 && best.duration <= 900
          ? Math.round(best.duration)
          : undefined;

    return {
      bpm,
      durationSec,
      sourceUrl: track.link && track.link.startsWith('https://') ? track.link : undefined,
      title: track.title ? `Deezer · ${track.artist?.name || artist} - ${track.title}` : 'Deezer',
    };
  } catch {
    return null;
  }
}

const VALID_PRESET_IDS = [
  'Hard Rock',
  'Heavy Metal',
  'Classic Rock',
  'Blues Rock',
  'Punk / Alternativo',
  'Pop Rock',
  'Solo Técnico',
] as const;

const VALID_PATTERNS = ['riff', 'chords', 'lead', 'arpeggio', 'gallop', 'breakdown', 'solo'] as const;
const VALID_LANE_BIASES = ['balanced', 'low', 'mid', 'high', 'wide'] as const;

app.get('/api/youtube/metadata', async (req, res) => {
  try {
    const rawUrl = String(req.query.url || '').trim();
    const videoId = extractYoutubeVideoIdServer(rawUrl);
    if (!videoId) {
      res.status(400).json({
        error: 'Link do YouTube inválido. Cole um endereço como youtube.com/watch?v=... ou youtu.be/...',
      });
      return;
    }

    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`,
    )}&format=json`;

    const [oembedRes, durationRes] = await Promise.allSettled([
      fetch(oembedUrl, {
        headers: { Accept: 'application/json', 'User-Agent': 'RiffForge/1.0' },
        signal: AbortSignal.timeout(8000),
      }),
      fetchYoutubeDurationSec(videoId),
    ]);

    if (oembedRes.status !== 'fulfilled' || !oembedRes.value.ok) {
      res.status(404).json({
        error: 'Não foi possível carregar este vídeo. Ele pode ser privado, removido ou bloquear incorporação.',
      });
      return;
    }

    const data = (await oembedRes.value.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };

    const authorName = String(data.author_name || 'YouTube').slice(0, 100);
    const parsed = cleanYoutubeTitle(String(data.title || 'Música do YouTube'), authorName);
    const safeThumb =
      typeof data.thumbnail_url === 'string' && data.thumbnail_url.startsWith('https://')
        ? data.thumbnail_url.slice(0, 512)
        : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    // Enrich with real BPM & duration from public Deezer catalog (0 API key, 0 quota)
    const deezer = await fetchDeezerTrackInfo(parsed.artist, parsed.title);
    const ytDuration = durationRes.status === 'fulfilled' ? durationRes.value : undefined;
    const durationSec = ytDuration ?? deezer?.durationSec;

    res.json({
      video: {
        videoId,
        title: parsed.title,
        artist: parsed.artist,
        authorName,
        thumbnailUrl: safeThumb,
        ...(durationSec ? { durationSec } : {}),
        ...(deezer?.bpm ? { bpm: deezer.bpm } : {}),
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[YouTube Metadata Error]', message);
    res.status(502).json({ error: 'Falha ao consultar dados públicos do YouTube. Tente novamente.' });
  }
});

app.post('/api/ai/detect-youtube-profile', async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY não configurada no servidor. Configure a chave em Settings > Secrets.',
      });
      return;
    }

    const body = req.body as {
      videoId?: string;
      title?: string;
      artist?: string;
      durationSec?: number;
      bpm?: number;
    };
    const videoId = extractYoutubeVideoIdServer(String(body?.videoId || ''));
    if (!videoId) {
      res.status(400).json({ error: 'videoId do YouTube inválido.' });
      return;
    }

    const safeTitle = String(body.title || 'Música do YouTube').trim().slice(0, 120);
    const safeArtist = String(body.artist || 'Artista').trim().slice(0, 100);
    const providedDuration =
      Number.isFinite(Number(body.durationSec)) && Number(body.durationSec) >= 15 && Number(body.durationSec) <= 900
        ? Math.round(Number(body.durationSec))
        : null;
    const providedBpm =
      Number.isFinite(Number(body.bpm)) && Number(body.bpm) >= 40 && Number(body.bpm) <= 320
        ? Math.round(Number(body.bpm))
        : null;

    // Ground real BPM & duration from public Deezer catalog + YouTube duration in parallel (0 Gemini quota)
    const [ytDurationRes, deezerRes] = await Promise.allSettled([
      providedDuration ? Promise.resolve(providedDuration) : fetchYoutubeDurationSec(videoId),
      fetchDeezerTrackInfo(safeArtist, safeTitle),
    ]);

    const deezer = deezerRes.status === 'fulfilled' ? deezerRes.value : null;
    const ytDuration = ytDurationRes.status === 'fulfilled' ? ytDurationRes.value : undefined;
    const verifiedBpm = deezer?.bpm ?? providedBpm ?? null;
    const verifiedDuration = ytDuration ?? providedDuration ?? deezer?.durationSec ?? null;

    const sources: Array<{ url: string; title?: string }> = [];
    if (deezer?.sourceUrl) {
      sources.push({ url: deezer.sourceUrl, title: deezer.title || 'Deezer' });
    }

    // Single lightweight JSON call using gemini-3.5-flash-lite (high quota & fast latency)
    const prompt = [
      `Você é um charter profissional de Guitar Hero 3 / Clone Hero.`,
      `Monte automaticamente a configuração musical e o mapa de seções para este vídeo oficial do YouTube:`,
      `Música: "${safeTitle}" — Artista: "${safeArtist}" (YouTube ID: ${videoId})`,
      verifiedBpm
        ? `BPM REAL já verificado em catálogo musical: ${verifiedBpm} BPM (use exatamente ${verifiedBpm}).`
        : `Informe o BPM real conhecido desta música (entre 60 e 210 se desconhecida).`,
      verifiedDuration
        ? `Duração REAL já verificada: ${verifiedDuration} segundos (use exatamente ${verifiedDuration}).`
        : `Informe a duração real aproximada em segundos.`,
      `Regras:`,
      `- Escolha presetId exatamente dentre: "Hard Rock", "Heavy Metal", "Classic Rock", "Blues Rock", "Punk / Alternativo", "Pop Rock", "Solo Técnico".`,
      `- Estime firstBeatMs (0 a 30000): milissegundos aproximados até o primeiro riff ou batida principal começar no clipe oficial (ex.: 200 se entra imediato, 1500-4500 se há fade/intro ambiente).`,
      `- Crie de 7 a 11 seções musicais realistas em português cobrindo de 0 até durationSec * 1000 ms sem buracos nem sobreposição.`,
      `- Marque 2 ou 3 seções de pico (Refrão/Solo) com starPower: true.`,
      `- Escreva summary objetivo em português (máx 2 frases) citando o BPM e o início da música.`,
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: prompt,
      system_instruction:
        'Responda exclusivamente com JSON válido seguindo exatamente o schema solicitado, sem markdown.',
      generation_config: {
        thinking_level: 'minimal',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            genre: { type: 'string' },
            presetId: { type: 'string', enum: [...VALID_PRESET_IDS] },
            bpm: { type: 'integer' },
            durationSec: { type: 'integer' },
            firstBeatMs: { type: 'integer' },
            difficultyRating: { type: 'integer' },
            summary: { type: 'string' },
            laneBias: { type: 'string', enum: [...VALID_LANE_BIASES] },
            hopoSensitivity: { type: 'number' },
            sections: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  startMs: { type: 'integer' },
                  endMs: { type: 'integer' },
                  energy: { type: 'integer' },
                  pattern: { type: 'string', enum: [...VALID_PATTERNS] },
                  chordAllowance: { type: 'number' },
                  starPower: { type: 'boolean' },
                },
                required: ['name', 'startMs', 'endMs', 'energy', 'pattern', 'chordAllowance', 'starPower'],
              },
            },
          },
          required: [
            'genre',
            'presetId',
            'bpm',
            'durationSec',
            'firstBeatMs',
            'difficultyRating',
            'summary',
            'laneBias',
            'hopoSensitivity',
            'sections',
          ],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Resposta vazia do modelo de IA.' });
      return;
    }

    const obj = JSON.parse(raw) as Record<string, unknown>;
    const finalBpm = verifiedBpm ?? Math.max(40, Math.min(320, Math.round(Number(obj.bpm) || 120)));
    const finalDuration =
      verifiedDuration ?? Math.max(15, Math.min(900, Math.round(Number(obj.durationSec) || 210)));
    const firstBeatMs = Math.max(0, Math.min(30000, Math.round(Number(obj.firstBeatMs) || 0)));
    const presetId = VALID_PRESET_IDS.includes(obj.presetId as (typeof VALID_PRESET_IDS)[number])
      ? String(obj.presetId)
      : 'Hard Rock';
    const laneBias = VALID_LANE_BIASES.includes(obj.laneBias as (typeof VALID_LANE_BIASES)[number])
      ? (obj.laneBias as ChartAiPlan['laneBias'])
      : 'balanced';
    const difficultyRating = Math.max(1, Math.min(10, Math.round(Number(obj.difficultyRating) || 7)));
    const hopoSensitivity = Math.max(0.2, Math.min(0.9, Number(obj.hopoSensitivity) || 0.55));
    const totalMs = finalDuration * 1000;

    const rawSecs = Array.isArray(obj.sections) ? obj.sections : [];
    const cleanSections: SectionPlan[] = rawSecs
      .map((item) => {
        const s = item as Record<string, unknown>;
        const pat = String(s.pattern || 'riff');
        return {
          name: String(s.name || 'Seção').slice(0, 48),
          startMs: Math.max(0, Math.min(totalMs, Math.round(Number(s.startMs) || 0))),
          endMs: Math.max(0, Math.min(totalMs, Math.round(Number(s.endMs) || 0))),
          energy: Math.max(1, Math.min(10, Math.round(Number(s.energy) || 6))),
          pattern: VALID_PATTERNS.includes(pat as (typeof VALID_PATTERNS)[number]) ? pat : 'riff',
          chordAllowance: Math.max(0, Math.min(1, Number(s.chordAllowance) || 0.4)),
          starPower: Boolean(s.starPower),
        };
      })
      .filter((s) => s.endMs > s.startMs)
      .sort((a, b) => a.startMs - b.startMs);

    res.json({
      plan: {
        genre: String(obj.genre || presetId).slice(0, 40),
        presetId,
        bpm: finalBpm,
        durationSec: finalDuration,
        firstBeatMs,
        difficultyRating,
        summary: String(obj.summary || `Detectado automaticamente: ${finalBpm} BPM · ${finalDuration}s.`).slice(0, 280),
        laneBias,
        hopoSensitivity,
        detectedBy: 'auto-web',
        sources,
        sections: cleanSections,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[AI Detect YouTube Profile Error]', message);
    const isAuth = /PERMISSION_DENIED|API_KEY_INVALID|403|401/i.test(message);
    const isQuota = /RESOURCE_EXHAUSTED|429/i.test(message);
    const status = isAuth ? 403 : isQuota ? 429 : 500;
    res.status(status).json({
      error: isAuth
        ? 'Chave da API Gemini inválida ou sem permissão. Verifique em Settings > Secrets.'
        : isQuota
          ? 'Cota da API Gemini atingida. Aguarde ou use o modo Local Ilimitado.'
          : `Erro ao detectar dados da música: ${message}`,
    });
  }
});

interface GenerateYoutubeChartRequest {
  videoId: string;
  title: string;
  artist?: string;
  styleHint?: string;
  bpmOverride?: number;
  durationSecOverride?: number;
}

app.post('/api/ai/generate-youtube-chart', async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY não configurada no servidor. Configure a chave em Settings > Secrets.',
      });
      return;
    }

    const body = req.body as GenerateYoutubeChartRequest;
    const videoId = extractYoutubeVideoIdServer(String(body?.videoId || ''));
    if (!videoId) {
      res.status(400).json({ error: 'videoId do YouTube inválido.' });
      return;
    }

    const safeTitle = String(body.title || 'Música do YouTube').trim().slice(0, 120);
    const safeArtist = String(body.artist || 'Artista').trim().slice(0, 100);
    const safeStyle = String(body.styleHint || 'Rock Clássico').trim().slice(0, 60);
    const bpmOverride =
      Number.isFinite(Number(body.bpmOverride)) && Number(body.bpmOverride) >= 40 && Number(body.bpmOverride) <= 320
        ? Math.round(Number(body.bpmOverride))
        : null;
    const durationOverride =
      Number.isFinite(Number(body.durationSecOverride)) &&
      Number(body.durationSecOverride) >= 15 &&
      Number(body.durationSecOverride) <= 900
        ? Math.round(Number(body.durationSecOverride))
        : null;

    // Single lightweight JSON call using gemini-3.5-flash-lite (maximal quota & minimal latency)
    const planPrompt = [
      `Você é um charter profissional de Guitar Hero 3 / Clone Hero.`,
      `Crie um plano completo de chart rítmico e energético para tocar junto com o clipe do YouTube:`,
      `Música: "${safeTitle}" — Artista: "${safeArtist}" | Estilo preferido: ${safeStyle}`,
      bpmOverride ? `BPM obrigatório definido pelo usuário: ${bpmOverride}` : `Use o BPM real conhecido desta música (ou entre 95 e 160 se desconhecida).`,
      durationOverride
        ? `Duração obrigatória definida pelo usuário: ${durationOverride} segundos.`
        : `Use a duração real aproximada da música (ou entre 180 e 240 segundos se desconhecida).`,
      `Regras obrigatórias:`,
      `- Estime firstBeatMs (0 a 30000): milissegundos aproximados até o primeiro riff ou batida real começar no clipe.`,
      `- Crie entre 6 e 12 seções musicais realistas em português (Intro, Riff Principal, Verso 1, Pré-Refrão, Refrão, Verso 2, Ponte, Solo, Refrão Final, Outro).`,
      `- As seções devem cobrir exatamente de 0 ms até durationSec * 1000 sem buracos nem sobreposição.`,
      `- energy de 1 a 10 (versos mais moderados, refrões e solos mais intensos).`,
      `- pattern deve ser um dos valores: "riff", "chords", "lead", "arpeggio", "gallop", "breakdown", "solo".`,
      `- chordAllowance de 0 (notas simples) a 1 (muitos power chords).`,
      `- Marque 2 ou 3 seções de pico com starPower: true.`,
      `- Retorne difficultyRating (1 a 10), hopoSensitivity (0.2 a 0.9) e summary objetivo em português (máx 2 frases).`,
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: planPrompt,
      system_instruction:
        'Responda exclusivamente com JSON válido seguindo exatamente o schema solicitado, sem markdown.',
      generation_config: {
        thinking_level: 'minimal',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            genre: { type: 'string' },
            bpm: { type: 'integer' },
            durationSec: { type: 'integer' },
            firstBeatMs: { type: 'integer' },
            difficultyRating: { type: 'integer' },
            summary: { type: 'string' },
            laneBias: { type: 'string', enum: ['balanced', 'low', 'mid', 'high', 'wide'] },
            hopoSensitivity: { type: 'number' },
            sections: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  startMs: { type: 'integer' },
                  endMs: { type: 'integer' },
                  energy: { type: 'integer' },
                  pattern: {
                    type: 'string',
                    enum: ['riff', 'chords', 'lead', 'arpeggio', 'gallop', 'breakdown', 'solo'],
                  },
                  chordAllowance: { type: 'number' },
                  starPower: { type: 'boolean' },
                },
                required: ['name', 'startMs', 'endMs', 'energy', 'pattern', 'chordAllowance', 'starPower'],
              },
            },
          },
          required: [
            'genre',
            'bpm',
            'durationSec',
            'firstBeatMs',
            'difficultyRating',
            'summary',
            'laneBias',
            'hopoSensitivity',
            'sections',
          ],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Resposta vazia do modelo de IA.' });
      return;
    }

    const parsedPlan = JSON.parse(raw) as ChartAiPlan & {
      bpm?: number;
      durationSec?: number;
      firstBeatMs?: number;
    };
    const finalBpm = bpmOverride ?? Math.max(40, Math.min(320, Math.round(Number(parsedPlan.bpm) || 120)));
    const finalDuration =
      durationOverride ?? Math.max(30, Math.min(900, Math.round(Number(parsedPlan.durationSec) || 180)));
    const finalFirstBeatMs = Math.max(0, Math.min(45000, Math.round(Number(parsedPlan.firstBeatMs) || 0)));

    res.json({
      plan: {
        ...parsedPlan,
        bpm: finalBpm,
        durationSec: finalDuration,
        firstBeatMs: finalFirstBeatMs,
        detectedBy: 'auto-web',
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[AI Generate YouTube Chart Error]', message);
    const isAuth = /PERMISSION_DENIED|API_KEY_INVALID|403|401/i.test(message);
    const isQuota = /RESOURCE_EXHAUSTED|429/i.test(message);
    const status = isAuth ? 403 : isQuota ? 429 : 500;
    res.status(status).json({
      error: isAuth
        ? 'Chave da API Gemini inválida ou sem permissão. Verifique em Settings > Secrets.'
        : isQuota
          ? 'Cota da API Gemini atingida. Aguarde ou verifique sua chave em Settings > Secrets.'
          : `Erro ao gerar chart do YouTube com IA: ${message}`,
    });
  }
});

// ----- On-Demand enchor.us Catalog Search Proxy (Cached & Rate-Limited) -----

interface EnchorSearchCacheEntry {
  expiresAt: number;
  payload: unknown;
}

const ENCHOR_CACHE_TTL_MS = 5 * 60 * 1000;
const ENCHOR_MIN_INTERVAL_MS = 650;
const enchorSearchCache = new Map<string, EnchorSearchCacheEntry>();
let lastEnchorRequestAt = 0;

const VALID_HEX32_RE = /^[a-f0-9]{32}$/i;

app.post('/api/enchor/search', async (req, res) => {
  try {
    const body = (req.body || {}) as {
      search?: string;
      page?: number;
      per_page?: number;
      difficulty?: string | null;
    };

    const search = String(body.search || '').trim().slice(0, 120);
    if (search.length < 2) {
      res.status(400).json({ error: 'Digite pelo menos 2 caracteres para buscar no catálogo do enchor.us.' });
      return;
    }

    const page = Math.max(1, Math.min(50, Math.round(Number(body.page) || 1)));
    const perPage = Math.max(1, Math.min(20, Math.round(Number(body.per_page) || 12)));
    const diffRaw = typeof body.difficulty === 'string' ? body.difficulty.toLowerCase() : null;
    const difficulty =
      diffRaw && ['easy', 'medium', 'hard', 'expert'].includes(diffRaw) ? diffRaw : null;

    const cacheKey = `${search.toLowerCase()}|${page}|${perPage}|${difficulty || 'all'}`;
    const now = Date.now();
    const cached = enchorSearchCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.json(cached.payload);
      return;
    }

    // Gentle rate limit so we never flood api.enchor.us
    const elapsed = now - lastEnchorRequestAt;
    if (elapsed < ENCHOR_MIN_INTERVAL_MS) {
      await new Promise((r) => setTimeout(r, ENCHOR_MIN_INTERVAL_MS - elapsed));
    }
    lastEnchorRequestAt = Date.now();

    const upstreamResp = await fetch('https://api.enchor.us/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'RiffForge/1.0',
      },
      body: JSON.stringify({
        search,
        page,
        per_page: perPage,
        instrument: 'guitar',
        difficulty,
        drumType: null,
      }),
      signal: AbortSignal.timeout(8500),
    });

    if (!upstreamResp.ok) {
      const status = upstreamResp.status === 429 ? 429 : 502;
      res.status(status).json({
        error:
          upstreamResp.status === 429
            ? 'O servidor do enchor.us pediu para aguardar alguns segundos antes de nova busca.'
            : `O catálogo do enchor.us respondeu com erro (${upstreamResp.status}). Tente novamente em instantes.`,
      });
      return;
    }

    const raw = (await upstreamResp.json()) as {
      found?: number;
      out_of?: number;
      page?: number;
      data?: Array<Record<string, unknown>>;
    };

    const rawItems = Array.isArray(raw.data) ? raw.data : [];
    const items = rawItems.slice(0, perPage).map((item) => {
      const md5Raw = typeof item.md5 === 'string' ? item.md5.trim() : '';
      const validMd5 = VALID_HEX32_RE.test(md5Raw) ? md5Raw.toLowerCase() : '';
      const artRaw = typeof item.albumArtMd5 === 'string' ? item.albumArtMd5.trim() : '';
      const validArt = VALID_HEX32_RE.test(artRaw) ? artRaw.toLowerCase() : '';

      const name = String(item.name || 'Sem Título').slice(0, 140);
      const artist = String(item.artist || 'Artista Desconhecido').slice(0, 120);
      const album = typeof item.album === 'string' ? item.album.slice(0, 120) : '';
      const genre = typeof item.genre === 'string' && item.genre.trim() ? item.genre.slice(0, 48) : 'Rock';
      const year = typeof item.year === 'string' ? item.year.slice(0, 12) : '';
      const charter = typeof item.charter === 'string' && item.charter.trim() ? item.charter.slice(0, 64) : 'Comunidade';
      const songLenMs = Number(item.song_length) || 0;
      const durationSec = songLenMs > 0 ? Math.max(10, Math.min(1800, Math.round(songLenMs / 1000))) : 0;

      const notesData = item.notesData as {
        noteCounts?: Array<{ instrument?: string; difficulty?: string; count?: number }>;
      } | null;
      const guitarDiffs: string[] = [];
      const noteCounts: Record<string, number> = {};
      if (notesData && Array.isArray(notesData.noteCounts)) {
        for (const nc of notesData.noteCounts) {
          if (nc.instrument === 'guitar' && nc.difficulty && ['easy', 'medium', 'hard', 'expert'].includes(nc.difficulty)) {
            if (!guitarDiffs.includes(nc.difficulty)) guitarDiffs.push(nc.difficulty);
            noteCounts[nc.difficulty] = Number(nc.count) || 0;
          }
        }
      }

      const searchQueryUrl = `https://www.enchor.us/?search=${encodeURIComponent(`${artist} ${name}`.trim())}`;

      return {
        chartId: Number(item.chartId) || 0,
        md5: validMd5,
        name,
        artist,
        album,
        genre,
        year,
        charter,
        durationSec,
        difficulties: guitarDiffs.length > 0 ? guitarDiffs : ['expert'],
        noteCounts,
        albumArtUrl: validArt ? `https://files.enchor.us/${validArt}.jpg` : null,
        downloadSngUrl: validMd5 ? `https://files.enchor.us/${validMd5}.sng` : null,
        enchorPageUrl: searchQueryUrl,
      };
    });

    const payload = {
      found: Number(raw.found) || items.length,
      page: Number(raw.page) || page,
      perPage,
      items,
    };

    if (enchorSearchCache.size >= 80) {
      const oldestKey = enchorSearchCache.keys().next().value;
      if (oldestKey) enchorSearchCache.delete(oldestKey);
    }
    enchorSearchCache.set(cacheKey, { expiresAt: Date.now() + ENCHOR_CACHE_TTL_MS, payload });

    res.json(payload);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[Enchor Search Error]', message);
    res.status(502).json({
      error: 'Não foi possível consultar o catálogo do enchor.us agora. Você ainda pode importar seus arquivos .sng ou .zip locais normalmente.',
    });
  }
});

// ----- Streaming enchor.us .sng Download Proxy (No Disk Storage, Strict Allowlist) -----

const MAX_SNG_PROXY_BYTES = 150 * 1024 * 1024; // 150 MB hard cap
let activeSngStreams = 0;
const MAX_CONCURRENT_SNG_STREAMS = 4;

app.get('/api/enchor/sng/:md5', async (req, res) => {
  const md5 = String(req.params.md5 || '').trim().toLowerCase();
  if (!VALID_HEX32_RE.test(md5)) {
    res.status(400).json({ error: 'Identificador MD5 inválido para pacote .sng.' });
    return;
  }

  if (activeSngStreams >= MAX_CONCURRENT_SNG_STREAMS) {
    res.status(429).json({ error: 'Muitos downloads simultâneos em andamento. Tente novamente em alguns segundos.' });
    return;
  }

  activeSngStreams += 1;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    clearTimeout(timeout);
    activeSngStreams = Math.max(0, activeSngStreams - 1);
  };

  req.on('close', () => {
    if (!res.writableEnded) controller.abort();
    release();
  });

  try {
    // Hardcoded HTTPS origin & strictly validated 32-char hex MD5 (zero SSRF)
    const upstreamResp = await fetch(`https://files.enchor.us/${md5}.sng`, {
      method: 'GET',
      headers: {
        'User-Agent': 'RiffForge/1.0',
      },
      signal: controller.signal,
    });

    if (!upstreamResp.ok || !upstreamResp.body) {
      res.status(upstreamResp.status === 404 ? 404 : 502).json({
        error:
          upstreamResp.status === 404
            ? 'Arquivo .sng não encontrado no servidor do enchor.us.'
            : `Falha ao baixar o arquivo .sng (${upstreamResp.status}).`,
      });
      release();
      return;
    }

    const lenHeader = upstreamResp.headers.get('content-length');
    const contentLength = lenHeader ? Number(lenHeader) : 0;
    if (Number.isFinite(contentLength) && contentLength > MAX_SNG_PROXY_BYTES) {
      controller.abort();
      res.status(413).json({ error: 'Este pacote .sng excede o limite de segurança de 150 MB.' });
      release();
      return;
    }

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${md5}.sng"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (Number.isFinite(contentLength) && contentLength > 0) {
      res.setHeader('Content-Length', String(Math.floor(contentLength)));
    }

    const nodeStream = Readable.fromWeb(upstreamResp.body as unknown as NodeWebReadableStream<Uint8Array>);
    let streamedBytes = 0;

    nodeStream.on('data', (chunk: Buffer) => {
      streamedBytes += chunk.byteLength;
      if (streamedBytes > MAX_SNG_PROXY_BYTES) {
        nodeStream.destroy(new Error('SNG stream size cap exceeded'));
        controller.abort();
      }
    });

    nodeStream.on('error', (streamErr) => {
      console.error('[Enchor SNG Stream Error]', streamErr instanceof Error ? streamErr.message : String(streamErr));
      if (!res.headersSent) {
        res.status(502).json({ error: 'A transferência do arquivo .sng foi interrompida.' });
      } else if (!res.writableEnded) {
        res.destroy();
      }
      release();
    });

    res.on('finish', release);
    nodeStream.pipe(res);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (!controller.signal.aborted) {
      console.error('[Enchor SNG Proxy Error]', message);
    }
    if (!res.headersSent) {
      res.status(502).json({ error: 'Não foi possível baixar o arquivo .sng agora. Tente novamente.' });
    }
    release();
  }
});

// ----- Authoritative Multiplayer Duel Server (WebSocket) -----

interface DuelPlayer {
  clientId: string;
  uid: string;
  displayName: string;
  difficulty: 'easy' | 'medium' | 'hard' | 'expert';
  ready: boolean;
  hasTrack: boolean;
  score: number;
  combo: number;
  maxCombo: number;
  accuracy: number;
  rockMeter: number;
  starPowerActive: boolean;
  finished: boolean;
  character?: Record<string, string>;
  ws: WebSocket;
}

interface DuelRoom {
  code: string;
  hostClientId: string;
  mode: 'duel' | 'party';
  maxPlayers: number;
  status: 'lobby' | 'countdown' | 'playing' | 'finished';
  songId: string;
  songTitle: string;
  songArtist: string;
  bpm: number;
  durationSec: number;
  enchorMd5?: string;
  songCoverUrl?: string;
  difficulties?: ('easy' | 'medium' | 'hard' | 'expert')[];
  startTimestamp: number | null;
  paused: boolean;
  pausedBy?: string;
  pausedElapsedMs: number;
  resumeTimestamp: number | null;
  createdAt: number;
  players: Map<string, DuelPlayer>;
  processedEvents: Set<string>;
}

const rooms = new Map<string, DuelRoom>();

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function sanitizeRoomDiffs(raw: unknown): ('easy' | 'medium' | 'hard' | 'expert')[] {
  if (!Array.isArray(raw)) return ['easy', 'medium', 'hard', 'expert'];
  const allowed = raw.filter((d): d is 'easy' | 'medium' | 'hard' | 'expert' =>
    typeof d === 'string' && ['easy', 'medium', 'hard', 'expert'].includes(d),
  );
  return allowed.length > 0 ? Array.from(new Set(allowed)) : ['easy', 'medium', 'hard', 'expert'];
}

function sanitizeEnchorMd5(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().toLowerCase();
  return VALID_HEX32_RE.test(trimmed) ? trimmed : undefined;
}

function sanitizeHttpsCover(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, 512);
  return /^https:\/\/.+/.test(trimmed) ? trimmed : undefined;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizePlayerCharacter(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const s = raw as Record<string, unknown>;
  const pickEnum = (key: string, allowed: string[], fallback: string) =>
    typeof s[key] === 'string' && allowed.includes(String(s[key])) ? String(s[key]) : fallback;
  const pickHex = (key: string, fallback: string) =>
    typeof s[key] === 'string' && HEX_COLOR_RE.test(String(s[key])) ? String(s[key]) : fallback;

  return {
    bodyType: pickEnum('bodyType', ['slim', 'athletic', 'heavy'], 'athletic'),
    skinTone: pickHex('skinTone', '#e5b592'),
    faceStyle: pickEnum('faceStyle', ['clean', 'corpse', 'glam', 'scar'], 'clean'),
    hairStyle: pickEnum('hairStyle', ['spiky', 'long', 'mohawk', 'pompadour', 'dreads', 'bandana'], 'long'),
    hairColor: pickHex('hairColor', '#151315'),
    hairHighlight: pickHex('hairHighlight', '#3b2416'),
    outfitStyle: pickEnum('outfitStyle', ['leather_jacket', 'denim_vest', 'gothic_coat', 'grunge_tank', 'glam_coat'], 'leather_jacket'),
    outfitPrimary: pickHex('outfitPrimary', '#16171c'),
    outfitSecondary: pickHex('outfitSecondary', '#7f1d1d'),
    pantsColor: pickHex('pantsColor', '#18181b'),
    bootColor: pickHex('bootColor', '#111113'),
    eyewear: pickEnum('eyewear', ['none', 'aviator', 'round', 'visor'], 'none'),
    headwear: pickEnum('headwear', ['none', 'tophat', 'cowboy', 'beanie', 'crown'], 'none'),
    gearStyle: pickEnum('gearStyle', ['none', 'wristbands', 'bullet_belt', 'chains'], 'bullet_belt'),
    metalTone: pickEnum('metalTone', ['silver', 'gold', 'dark'], 'silver'),
    guitarShape: pickEnum('guitarShape', ['singlecut', 'flying_v', 'explorer', 'doublecut', 'radical'], 'flying_v'),
    guitarBodyColor: pickHex('guitarBodyColor', '#b91c1c'),
    guitarAccentColor: pickHex('guitarAccentColor', '#18181b'),
    guitarFinish: pickEnum('guitarFinish', ['matte', 'gloss', 'metallic'], 'metallic'),
    strapColor: pickHex('strapColor', '#18181b'),
  };
}

function serializeRoom(room: DuelRoom) {
  return {
    code: room.code,
    hostClientId: room.hostClientId,
    mode: room.mode,
    maxPlayers: room.maxPlayers,
    status: room.status,
    songId: room.songId,
    songTitle: room.songTitle,
    songArtist: room.songArtist,
    bpm: room.bpm,
    durationSec: room.durationSec,
    ...(room.enchorMd5 ? { enchorMd5: room.enchorMd5 } : {}),
    ...(room.songCoverUrl ? { songCoverUrl: room.songCoverUrl } : {}),
    ...(room.difficulties ? { difficulties: room.difficulties } : {}),
    startTimestamp: room.startTimestamp,
    paused: room.paused,
    ...(room.pausedBy ? { pausedBy: room.pausedBy } : {}),
    pausedElapsedMs: room.pausedElapsedMs,
    resumeTimestamp: room.resumeTimestamp,
    serverNow: Date.now(),
    players: Array.from(room.players.values()).map((p) => ({
      clientId: p.clientId,
      uid: p.uid,
      displayName: p.displayName,
      difficulty: p.difficulty,
      ready: p.ready,
      hasTrack: p.hasTrack,
      score: p.score,
      combo: p.combo,
      maxCombo: p.maxCombo,
      accuracy: p.accuracy,
      rockMeter: p.rockMeter,
      starPowerActive: p.starPowerActive,
      finished: p.finished,
      ...(p.character ? { character: p.character } : {}),
    })),
  };
}

function broadcastRoom(room: DuelRoom, payload: Record<string, unknown>) {
  const data = JSON.stringify(payload);
  for (const player of room.players.values()) {
    if (player.ws.readyState === WebSocket.OPEN) {
      player.ws.send(data);
    }
  }
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

app.get('/api/rooms', (_req, res) => {
  const list = Array.from(rooms.values())
    .filter((r) => r.status === 'lobby' && r.players.size < r.maxPlayers)
    .map((r) => ({
      code: r.code,
      mode: r.mode,
      maxPlayers: r.maxPlayers,
      songId: r.songId,
      songTitle: r.songTitle,
      songArtist: r.songArtist,
      playerCount: r.players.size,
      hostName: Array.from(r.players.values()).find((p) => p.clientId === r.hostClientId)?.displayName || 'Host',
      hasSng: Boolean(r.enchorMd5),
      createdAt: r.createdAt,
    }))
    .slice(0, 30);
  res.json({ rooms: list });
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', rooms: rooms.size });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws: WebSocket) => {
  let boundClientId = '';
  let boundRoomCode = '';

  const removeFromRoom = () => {
    if (!boundRoomCode || !boundClientId) return;
    const room = rooms.get(boundRoomCode);
    if (!room) return;
    room.players.delete(boundClientId);
    if (room.players.size === 0) {
      rooms.delete(boundRoomCode);
    } else {
      if (room.hostClientId === boundClientId) {
        const nextHost = room.players.values().next().value as DuelPlayer | undefined;
        if (nextHost) room.hostClientId = nextHost.clientId;
      }
      if (room.status === 'playing' && Array.from(room.players.values()).every((p) => p.finished)) {
        room.status = 'finished';
      }
      broadcastRoom(room, { type: 'room:state', room: serializeRoom(room) });
    }
    boundRoomCode = '';
  };

  ws.on('message', (rawData) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(String(rawData)) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = String(msg.type || '');
    const eventId = typeof msg.eventId === 'string' ? msg.eventId : '';

    if (type === 'room:create') {
      removeFromRoom();
      const code = generateRoomCode();
      const clientId = String(msg.clientId || crypto.randomUUID()).slice(0, 64);
      boundClientId = clientId;
      boundRoomCode = code;

      const enchorMd5 = sanitizeEnchorMd5(msg.enchorMd5);
      const songCoverUrl = sanitizeHttpsCover(msg.songCoverUrl);
      const difficulties = sanitizeRoomDiffs(msg.difficulties);

      const charAppearance = sanitizePlayerCharacter(msg.character);

      const player: DuelPlayer = {
        clientId,
        uid: String(msg.uid || clientId).slice(0, 128),
        displayName: String(msg.displayName || 'Guitarrista').slice(0, 40),
        difficulty: ['easy', 'medium', 'hard', 'expert'].includes(String(msg.difficulty))
          ? (String(msg.difficulty) as DuelPlayer['difficulty'])
          : 'medium',
        ready: false,
        hasTrack: enchorMd5 ? Boolean(msg.hasTrack) : true,
        score: 0,
        combo: 0,
        maxCombo: 0,
        accuracy: 100,
        rockMeter: 50,
        starPowerActive: false,
        finished: false,
        ...(charAppearance ? { character: charAppearance } : {}),
        ws,
      };

      const mode: 'duel' | 'party' = msg.mode === 'duel' ? 'duel' : 'party';
      const maxPlayers = mode === 'duel' ? 2 : 4;

      const room: DuelRoom = {
        code,
        hostClientId: clientId,
        mode,
        maxPlayers,
        status: 'lobby',
        songId: String(msg.songId || 'builtin-iron-horizon').slice(0, 128),
        songTitle: String(msg.songTitle || 'Iron Horizon').slice(0, 120),
        songArtist: String(msg.songArtist || 'RiffForge Originals').slice(0, 100),
        bpm: Math.max(40, Math.min(320, Number(msg.bpm) || 128)),
        durationSec: Math.max(5, Math.min(1800, Number(msg.durationSec) || 60)),
        ...(enchorMd5 ? { enchorMd5 } : {}),
        ...(songCoverUrl ? { songCoverUrl } : {}),
        difficulties,
        startTimestamp: null,
        paused: false,
        pausedElapsedMs: 0,
        resumeTimestamp: null,
        createdAt: Date.now(),
        players: new Map([[clientId, player]]),
        processedEvents: new Set(),
      };

      rooms.set(code, room);
      sendJson(ws, { type: 'room:state', room: serializeRoom(room) });
      return;
    }

    if (type === 'room:join') {
      const code = String(msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        sendJson(ws, { type: 'room:error', error: `Sala "${code}" não encontrada.` });
        return;
      }

      const clientId = String(msg.clientId || crypto.randomUUID()).slice(0, 64);
      const isReconnect = room.players.has(clientId);

      if (!isReconnect && room.players.size >= room.maxPlayers) {
        sendJson(ws, {
          type: 'room:error',
          error: `Esta sala já está cheia (máximo ${room.maxPlayers} jogadores).`,
        });
        return;
      }

      if (!isReconnect && room.status !== 'lobby') {
        sendJson(ws, { type: 'room:error', error: 'A partida já está em andamento.' });
        return;
      }

      if (boundRoomCode && boundRoomCode !== code) {
        removeFromRoom();
      }
      boundClientId = clientId;
      boundRoomCode = code;

      if (isReconnect) {
        const existingPlayer = room.players.get(clientId)!;
        existingPlayer.ws = ws;
        const nextChar = sanitizePlayerCharacter(msg.character);
        if (nextChar) existingPlayer.character = nextChar;
      } else {
        const charAppearance = sanitizePlayerCharacter(msg.character);
        room.players.set(clientId, {
          clientId,
          uid: String(msg.uid || clientId).slice(0, 128),
          displayName: String(msg.displayName || 'Desafiante').slice(0, 40),
          difficulty: ['easy', 'medium', 'hard', 'expert'].includes(String(msg.difficulty))
            ? (String(msg.difficulty) as DuelPlayer['difficulty'])
            : 'medium',
          ready: false,
          hasTrack: room.enchorMd5 ? Boolean(msg.hasTrack) : true,
          score: 0,
          combo: 0,
          maxCombo: 0,
          accuracy: 100,
          rockMeter: 50,
          starPowerActive: false,
          finished: false,
          ...(charAppearance ? { character: charAppearance } : {}),
          ws,
        });
      }

      broadcastRoom(room, { type: 'room:state', room: serializeRoom(room) });
      return;
    }

    if (type === 'room:leave') {
      removeFromRoom();
      return;
    }

    const room = boundRoomCode ? rooms.get(boundRoomCode) : undefined;
    if (!room) return;
    const player = room.players.get(boundClientId);
    if (!player) return;

    if (eventId) {
      if (room.processedEvents.has(eventId)) return;
      room.processedEvents.add(eventId);
      if (room.processedEvents.size > 1000) {
        const first = room.processedEvents.values().next().value;
        if (first) room.processedEvents.delete(first);
      }
    }

    if (type === 'room:song') {
      if (room.hostClientId !== boundClientId || room.status !== 'lobby') return;
      const nextMd5 = sanitizeEnchorMd5(msg.enchorMd5);
      room.songId = String(msg.songId || room.songId).slice(0, 128);
      room.songTitle = String(msg.songTitle || room.songTitle).slice(0, 120);
      room.songArtist = String(msg.songArtist || room.songArtist).slice(0, 100);
      room.bpm = Math.max(40, Math.min(320, Number(msg.bpm) || room.bpm));
      room.durationSec = Math.max(5, Math.min(1800, Number(msg.durationSec) || room.durationSec));
      room.enchorMd5 = nextMd5;
      room.songCoverUrl = sanitizeHttpsCover(msg.songCoverUrl);
      room.difficulties = sanitizeRoomDiffs(msg.difficulties);
      for (const p of room.players.values()) {
        p.ready = false;
        p.hasTrack = nextMd5 ? (p.clientId === boundClientId ? Boolean(msg.hasTrack) : false) : true;
      }
      broadcastRoom(room, { type: 'room:state', room: serializeRoom(room) });
      return;
    }

    if (type === 'player:update') {
      if (room.status === 'lobby') {
        if (['easy', 'medium', 'hard', 'expert'].includes(String(msg.difficulty))) {
          player.difficulty = String(msg.difficulty) as DuelPlayer['difficulty'];
        }
        if (typeof msg.ready === 'boolean') {
          player.ready = msg.ready;
        }
        if (typeof msg.hasTrack === 'boolean') {
          player.hasTrack = room.enchorMd5 ? msg.hasTrack : true;
        }
        if (typeof msg.displayName === 'string' && msg.displayName.trim()) {
          player.displayName = msg.displayName.trim().slice(0, 40);
        }
        if (msg.character) {
          const nextChar = sanitizePlayerCharacter(msg.character);
          if (nextChar) player.character = nextChar;
        }
        broadcastRoom(room, { type: 'room:state', room: serializeRoom(room) });
      }
      return;
    }

    if (type === 'room:pause') {
      if (room.hostClientId !== boundClientId) return;
      if (room.status !== 'playing' || room.paused) return;
      room.paused = true;
      room.pausedBy = player.displayName;
      room.pausedElapsedMs = Math.max(
        0,
        Math.min(room.durationSec * 1000, Math.round(Number(msg.elapsedMs) || 0)),
      );
      room.resumeTimestamp = null;
      broadcastRoom(room, { type: 'room:state', room: serializeRoom(room) });
      return;
    }

    if (type === 'room:resume') {
      if (room.hostClientId !== boundClientId) return;
      if (room.status !== 'playing' || !room.paused) return;
      const resumeAt = Date.now() + 2000;
      room.paused = false;
      room.resumeTimestamp = resumeAt;
      broadcastRoom(room, { type: 'room:state', room: serializeRoom(room) });
      setTimeout(() => {
        const live = rooms.get(room.code);
        if (live && !live.paused && live.resumeTimestamp === resumeAt) {
          live.resumeTimestamp = null;
          broadcastRoom(live, { type: 'room:state', room: serializeRoom(live) });
        }
      }, 2100);
      return;
    }

    if (type === 'room:start') {
      if (room.hostClientId !== boundClientId) return;
      if (room.status !== 'lobby' && room.status !== 'finished') return;
      if (room.enchorMd5) {
        const missing = Array.from(room.players.values()).filter((p) => !p.hasTrack);
        if (missing.length > 0) {
          sendJson(ws, {
            type: 'room:error',
            error: `Aguardando download da música .sng por: ${missing.map((m) => m.displayName).join(', ')}.`,
          });
          return;
        }
      }
      const startAt = Date.now() + 3500;
      room.status = 'countdown';
      room.startTimestamp = startAt;
      room.paused = false;
      room.pausedBy = undefined;
      room.pausedElapsedMs = 0;
      room.resumeTimestamp = null;
      for (const p of room.players.values()) {
        p.score = 0;
        p.combo = 0;
        p.maxCombo = 0;
        p.accuracy = 100;
        p.rockMeter = 50;
        p.starPowerActive = false;
        p.finished = false;
        p.ready = true;
      }
      broadcastRoom(room, { type: 'room:state', room: serializeRoom(room) });
      setTimeout(() => {
        const live = rooms.get(room.code);
        if (live && live.status === 'countdown' && live.startTimestamp === startAt) {
          live.status = 'playing';
          broadcastRoom(live, { type: 'room:state', room: serializeRoom(live) });
        }
      }, 3500);
      return;
    }

    if (type === 'score:update') {
      if (room.status !== 'playing' && room.status !== 'countdown') return;
      const nextScore = Math.max(0, Math.min(5000000, Math.round(Number(msg.score) || 0)));
      const nextCombo = Math.max(0, Math.min(10000, Math.round(Number(msg.combo) || 0)));
      const nextMaxCombo = Math.max(player.maxCombo, Math.min(10000, Math.round(Number(msg.maxCombo) || 0)));
      const nextAcc = Math.max(0, Math.min(100, Number(msg.accuracy) || 0));
      const nextRock = Math.max(0, Math.min(100, Number(msg.rockMeter) || 50));
      player.score = nextScore;
      player.combo = nextCombo;
      player.maxCombo = nextMaxCombo;
      player.accuracy = Number(nextAcc.toFixed(1));
      player.rockMeter = Math.round(nextRock);
      player.starPowerActive = Boolean(msg.starPowerActive);
      broadcastRoom(room, { type: 'room:state', room: serializeRoom(room) });
      return;
    }

    if (type === 'song:finish') {
      player.score = Math.max(0, Math.min(5000000, Math.round(Number(msg.score) || player.score)));
      player.maxCombo = Math.max(player.maxCombo, Math.min(10000, Math.round(Number(msg.maxCombo) || 0)));
      player.accuracy = Number(Math.max(0, Math.min(100, Number(msg.accuracy) || player.accuracy)).toFixed(1));
      player.starPowerActive = false;
      player.finished = true;

      const allFinished = Array.from(room.players.values()).every((p) => p.finished);
      if (allFinished) {
        room.status = 'finished';
      }
      broadcastRoom(room, { type: 'room:state', room: serializeRoom(room) });
      return;
    }

    if (type === 'room:rematch') {
      if (room.hostClientId !== boundClientId) return;
      room.status = 'lobby';
      room.startTimestamp = null;
      room.paused = false;
      room.pausedBy = undefined;
      room.pausedElapsedMs = 0;
      room.resumeTimestamp = null;
      for (const p of room.players.values()) {
        p.ready = false;
        p.score = 0;
        p.combo = 0;
        p.maxCombo = 0;
        p.accuracy = 100;
        p.rockMeter = 50;
        p.starPowerActive = false;
        p.finished = false;
      }
      broadcastRoom(room, { type: 'room:state', room: serializeRoom(room) });
    }
  });

  ws.on('close', () => {
    removeFromRoom();
  });
});

async function bootstrap() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`RiffForge server listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
