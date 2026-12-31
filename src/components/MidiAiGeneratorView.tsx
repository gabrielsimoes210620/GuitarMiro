import React, { useEffect, useState } from 'react';
import {
  Upload,
  Sparkles,
  Play,
  Edit3,
  CloudUpload,
  Music,
  Youtube,
  Link2,
  Zap,
  AudioWaveform,
  Radar,
  ExternalLink,
  FolderOpen,
  Search,
  Disc3,
  ChevronLeft,
  ChevronRight,
  BookmarkPlus,
  Check,
  Loader2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  ChartAiPlan,
  Difficulty,
  MidiNoteEvent,
  NoteEvent,
  ParsedMidi,
  SectionMarker,
  SongChartData,
  SongMeta,
  YoutubeAiPlan,
  YoutubeVideoMeta,
} from '../types/game';
import { DIFFICULTY_LABELS } from '../types/game';
import { parseMidiArrayBuffer, summarizeMidiForAi } from '../lib/midiParser';
import { generateAllDifficulties } from '../lib/chartGenerator';
import {
  buildLocalYoutubePlan,
  buildYoutubeChartsFromPlan,
  extractYoutubeVideoId,
  inferYoutubePresetFromText,
  YOUTUBE_STYLE_PRESETS,
} from '../lib/youtubeChartGenerator';
import {
  analyzeAudioFile,
  buildChartsFromAnalyzedAudio,
  type AnalyzedAudioResult,
} from '../lib/audioChartGenerator';
import {
  parseCloneHeroChart,
  parseSongIni,
  readTextFlexible,
  selectCloneHeroFiles,
  synthesizeBackingFromNotes,
  type CloneHeroIniMeta,
  type ParsedCloneHeroChart,
} from '../lib/cloneHeroParser';
import {
  isSngMagic,
  unpackSngFile,
  unpackZipFile,
  type ExtractedSongPackage,
} from '../lib/packageExtractor';
import {
  downloadAndCacheSng,
  isValidMd5,
  listSavedSngSongs,
  loadOrDownloadSngForPlay,
  parseMidiFallbackForCloneHero,
  saveSngReference,
  type SngDownloadProgress,
} from '../lib/sngManager';
import { getCachedAiPlan, setCachedAiPlan } from '../lib/aiPlanCache';
import { saveLocalAudioBlob } from '../lib/localMediaStore';
import { publishSongWithCharts } from '../lib/songRepository';
import { AmpPanel } from './AmpUI';

interface MidiAiGeneratorViewProps {
  user: User | null;
  onPlayGenerated: (song: SongMeta, difficulty: Difficulty, chart: SongChartData, audioBlob: Blob | null) => void;
  onEditGenerated: (song: SongMeta, difficulty: Difficulty, chart: SongChartData, audioBlob: Blob | null) => void;
  onPublished: (song: SongMeta) => void;
}

type InputMode = 'youtube' | 'audio' | 'midi' | 'clonehero';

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
  noteCounts: Record<string, number>;
  albumArtUrl: string | null;
  downloadSngUrl: string | null;
  enchorPageUrl: string;
}

function isSafeHttpsUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function formatMMSS(sec: number): string {
  if (!sec || sec <= 0) return '--:--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const MidiAiGeneratorView: React.FC<MidiAiGeneratorViewProps> = ({
  user,
  onPlayGenerated,
  onEditGenerated,
  onPublished,
}) => {
  const [inputMode, setInputMode] = useState<InputMode>('youtube');

  // Shared metadata & output
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [styleHint, setStyleHint] = useState('Hard Rock');
  const [leadInMs, setLeadInMs] = useState(1500);
  const [generating, setGenerating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [engineBadge, setEngineBadge] = useState<'local' | 'gemini' | 'cache' | 'auto-web' | null>(null);
  const [aiPlan, setAiPlan] = useState<ChartAiPlan | null>(null);
  const [ytPlan, setYtPlan] = useState<YoutubeAiPlan | null>(null);
  const [generatedCharts, setGeneratedCharts] = useState<
    Record<Difficulty, { notes: NoteEvent[]; sections: SectionMarker[] }> | null
  >(null);
  const [previewDiff, setPreviewDiff] = useState<Difficulty>('hard');

  // Audio MP3/OGG/WAV analyzer state
  const [standaloneAudioFile, setStandaloneAudioFile] = useState<File | null>(null);
  const [analyzingAudio, setAnalyzingAudio] = useState(false);
  const [analyzedAudio, setAnalyzedAudio] = useState<AnalyzedAudioResult | null>(null);
  const [audioBpmInput, setAudioBpmInput] = useState('');

  // MIDI state
  const [parsedMidi, setParsedMidi] = useState<ParsedMidi | null>(null);
  const [selectedTrackIdx, setSelectedTrackIdx] = useState<number>(0);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [backingNotes, setBackingNotes] = useState<MidiNoteEvent[]>([]);

  // YouTube state
  const [ytUrlInput, setYtUrlInput] = useState('');
  const [ytLoadingMeta, setYtLoadingMeta] = useState(false);
  const [ytDetectingAuto, setYtDetectingAuto] = useState(false);
  const [ytMeta, setYtMeta] = useState<YoutubeVideoMeta | null>(null);
  const [ytBpmInput, setYtBpmInput] = useState('');
  const [ytDurationInput, setYtDurationInput] = useState('');
  const [ytFirstBeatInput, setYtFirstBeatInput] = useState('0');
  const [ytResolvedBpm, setYtResolvedBpm] = useState(128);
  const [ytResolvedDurationSec, setYtResolvedDurationSec] = useState(210);
  const [ytResolvedFirstBeatMs, setYtResolvedFirstBeatMs] = useState(0);

  // Clone Hero package state
  const [chParsed, setChParsed] = useState<ParsedCloneHeroChart | null>(null);
  const [chAudioFile, setChAudioFile] = useState<File | null>(null);
  const [chChartFileName, setChChartFileName] = useState('');
  const [chIniFileName, setChIniFileName] = useState('');
  const [chOffsetInput, setChOffsetInput] = useState('0');
  const [chDragging, setChDragging] = useState(false);
  const [chLoadingPkg, setChLoadingPkg] = useState(false);
  const [chCoverUrl, setChCoverUrl] = useState<string | null>(null);

  // enchor.us on-demand catalog search state
  const [enchorQuery, setEnchorQuery] = useState('');
  const [enchorDiffFilter, setEnchorDiffFilter] = useState<'all' | Difficulty>('all');
  const [enchorLoading, setEnchorLoading] = useState(false);
  const [enchorError, setEnchorError] = useState('');
  const [enchorResults, setEnchorResults] = useState<EnchorSearchItem[]>([]);
  const [enchorFound, setEnchorFound] = useState(0);
  const [enchorPage, setEnchorPage] = useState(1);
  const [enchorPerPage, setEnchorPerPage] = useState(10);
  const [enchorHasSearched, setEnchorHasSearched] = useState(false);
  const [savedSngMd5s, setSavedSngMd5s] = useState<Set<string>>(() => new Set());
  const [busySngMap, setBusySngMap] = useState<Record<string, { action: 'save' | 'play'; label: string }>>({});

  useEffect(() => {
    let active = true;
    listSavedSngSongs(user)
      .then((list) => {
        if (!active) return;
        setSavedSngMd5s(
          new Set(list.map((s) => (s.enchorMd5 || '').toLowerCase()).filter(Boolean)),
        );
      })
      .catch(() => {
        // Non-fatal
      });
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    return () => {
      if (chCoverUrl && chCoverUrl.startsWith('blob:')) {
        URL.revokeObjectURL(chCoverUrl);
      }
    };
  }, [chCoverUrl]);

  const resetOutput = () => {
    setErrorMsg('');
    setSuccessMsg('');
    setAiPlan(null);
    setYtPlan(null);
    setGeneratedCharts(null);
    setEngineBadge(null);
  };

  // ----- Clone Hero Package Importer (.sng / .zip / .chart + song.ini + audio) -----

  const applyCloneHeroResult = (
    parsed: ParsedCloneHeroChart,
    chartLabel: string,
    iniLabel: string,
    audio: File | null,
    coverUrl: string | null,
    containerNote = '',
  ) => {
    setChParsed(parsed);
    setChChartFileName(chartLabel);
    setChIniFileName(iniLabel);
    setChAudioFile(audio);
    setChCoverUrl(coverUrl);
    setChOffsetInput(String(parsed.offsetMs));
    setTitle(parsed.title);
    setArtist(parsed.artist);
    setStyleHint(parsed.genre);
    setGeneratedCharts(parsed.charts);

    const preferredDiff = parsed.availableDifficulties.includes('expert')
      ? 'expert'
      : parsed.availableDifficulties.includes('hard')
        ? 'hard'
        : parsed.availableDifficulties[0];
    setPreviewDiff(preferredDiff);
    setBackingNotes(
      audio
        ? []
        : synthesizeBackingFromNotes(parsed.charts[preferredDiff].notes, parsed.bpm, parsed.durationSec),
    );
    setEngineBadge('local');
    setSuccessMsg(
      audio
        ? `Pacote ${containerNote}pronto no navegador (${parsed.bpm} BPM · ${parsed.availableDifficulties.length} nível(is)) com áudio local "${audio.name}" na saída selecionada!`
        : `Chart ${containerNote}carregado no navegador (${parsed.bpm} BPM · ${parsed.availableDifficulties.length} nível(is)) sem áudio — tocará com trilha sintetizada na saída escolhida.`,
    );
  };

  const handleCloneHeroFiles = async (files: FileList | File[]) => {
    resetOutput();
    const list = Array.from(files);
    if (list.length === 0) return;

    setChLoadingPkg(true);
    try {
      // 1. Detect .sng or .zip archive first
      let sngCandidate = list.find((f) => f.name.toLowerCase().endsWith('.sng')) || null;
      if (!sngCandidate && list.length === 1) {
        const lower = list[0].name.toLowerCase();
        if (!lower.endsWith('.zip') && !lower.endsWith('.chart') && !lower.endsWith('.ini') && !lower.endsWith('.mid')) {
          const head = new Uint8Array(await list[0].slice(0, 32).arrayBuffer());
          if (isSngMagic(head)) sngCandidate = list[0];
        }
      }
      const zipCandidate = !sngCandidate ? list.find((f) => f.name.toLowerCase().endsWith('.zip')) || null : null;

      if (sngCandidate || zipCandidate) {
        const pkg: ExtractedSongPackage = sngCandidate
          ? await unpackSngFile(sngCandidate)
          : await unpackZipFile(zipCandidate!);

        let parsed: ParsedCloneHeroChart;
        let chartLabel = pkg.chartFileName;
        if (pkg.chartText) {
          parsed = parseCloneHeroChart(pkg.chartText, pkg.iniMeta);
        } else if (pkg.midiBuffer) {
          parsed = parseMidiFallbackForCloneHero(pkg.midiBuffer, pkg.iniMeta, pkg.midiFileName);
          chartLabel = pkg.midiFileName;
        } else {
          throw new Error('O pacote não contém notes.chart nem notes.mid compatível.');
        }

        applyCloneHeroResult(
          parsed,
          chartLabel || (sngCandidate ? sngCandidate.name : zipCandidate!.name),
          pkg.iniFileName,
          pkg.audioFile,
          pkg.coverObjectUrl,
          pkg.containerType === 'sng' ? '.sng ' : '.zip ',
        );
        return;
      }

      // 2. Fallback: loose folder files (.chart / .mid + song.ini + audio)
      const bundle = selectCloneHeroFiles(list);
      const looseMidi = !bundle.chartFile
        ? list.find((f) => /\.(mid|midi)$/i.test(f.name)) || null
        : null;

      if (!bundle.chartFile && !looseMidi) {
        setErrorMsg(
          'Nenhum .sng, .zip, .chart ou .mid encontrado. Arraste o arquivo .sng baixado do enchor.us ou selecione os arquivos da pasta.',
        );
        return;
      }

      let iniMeta: CloneHeroIniMeta = {};
      let iniName = '';
      if (bundle.iniFile) {
        const iniText = await readTextFlexible(bundle.iniFile);
        iniMeta = parseSongIni(iniText);
        iniName = bundle.iniFile.name;
      }

      if (bundle.chartFile) {
        const chartText = await readTextFlexible(bundle.chartFile);
        const parsed = parseCloneHeroChart(chartText, iniMeta);
        applyCloneHeroResult(parsed, bundle.chartFile.name, iniName, bundle.audioFile, null);
      } else if (looseMidi) {
        const midiBuf = await looseMidi.arrayBuffer();
        const parsed = parseMidiFallbackForCloneHero(midiBuf, iniMeta, looseMidi.name);
        applyCloneHeroResult(parsed, looseMidi.name, iniName, bundle.audioFile, null);
      }
    } catch (err) {
      setChParsed(null);
      setChCoverUrl(null);
      setErrorMsg(
        err instanceof Error
          ? `Não foi possível ler o pacote Clone Hero: ${err.message}`
          : 'Erro inesperado ao descompactar o pacote Clone Hero.',
      );
    } finally {
      setChLoadingPkg(false);
    }
  };

  const handleSearchEnchor = async (targetPage = 1) => {
    const q = enchorQuery.trim();
    if (q.length < 2) {
      setEnchorError('Digite pelo menos 2 caracteres (ex.: Metallica, Iron Maiden, DragonForce).');
      return;
    }
    setEnchorLoading(true);
    setEnchorError('');
    setEnchorHasSearched(true);
    try {
      const resp = await fetch('/api/enchor/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          search: q,
          page: targetPage,
          per_page: 10,
          difficulty: enchorDiffFilter === 'all' ? null : enchorDiffFilter,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Falha ao consultar o catálogo do enchor.us.');
      }
      setEnchorResults(Array.isArray(data.items) ? data.items : []);
      setEnchorFound(Number(data.found) || 0);
      setEnchorPage(Number(data.page) || targetPage);
      setEnchorPerPage(Number(data.perPage) || 10);
    } catch (err) {
      setEnchorError(
        err instanceof Error ? err.message : 'Não foi possível buscar no catálogo do enchor.us.',
      );
    } finally {
      setEnchorLoading(false);
    }
  };

  const formatSngProgress = (p: SngDownloadProgress): string => {
    if (p.phase === 'downloading') return p.percent !== null ? `Baixando ${p.percent}%` : 'Baixando...';
    if (p.phase === 'extracting') return 'Extraindo...';
    return 'Salvando...';
  };

  const handleSaveEnchorItem = async (item: EnchorSearchItem) => {
    if (!isValidMd5(item.md5)) {
      setEnchorError('Este chart não possui pacote .sng disponível para salvamento direto.');
      return;
    }
    const md5 = item.md5.toLowerCase();
    setEnchorError('');
    setBusySngMap((prev) => ({ ...prev, [md5]: { action: 'save', label: 'Baixando...' } }));
    try {
      const { bundle } = await downloadAndCacheSng(
        md5,
        {
          md5,
          name: item.name,
          artist: item.artist,
          genre: item.genre,
          charter: item.charter,
          durationSec: item.durationSec,
          difficulties: item.difficulties,
          albumArtUrl: item.albumArtUrl,
        },
        (progress) => {
          setBusySngMap((prev) => ({
            ...prev,
            [md5]: { action: 'save', label: formatSngProgress(progress) },
          }));
        },
      );

      const savedMeta = await saveSngReference(
        {
          md5,
          title: bundle.title || item.name,
          artist: bundle.artist || item.artist,
          genre: bundle.genre || item.genre,
          charter: bundle.charter || item.charter,
          bpm: bundle.bpm,
          durationSec: bundle.durationSec || item.durationSec,
          difficulties: bundle.difficulties,
          coverUrl: isSafeHttpsUrl(item.albumArtUrl) ? item.albumArtUrl : null,
        },
        user,
      );

      setSavedSngMd5s((prev) => {
        const next = new Set(prev);
        next.add(md5);
        return next;
      });
      onPublished(savedMeta);
      setSuccessMsg(
        user
          ? `"${savedMeta.title}" salva na aba Minhas (conta Google) com áudio pronto no cache deste navegador!`
          : `"${savedMeta.title}" salva no cache local deste navegador (aba Minhas). Entre com Google para sincronizar a lista!`,
      );
    } catch (err) {
      setEnchorError(
        err instanceof Error ? err.message : 'Não foi possível salvar esta música .sng agora.',
      );
    } finally {
      setBusySngMap((prev) => {
        const next = { ...prev };
        delete next[md5];
        return next;
      });
    }
  };

  const handlePlayEnchorDirect = async (item: EnchorSearchItem) => {
    if (!isValidMd5(item.md5)) {
      setEnchorError('Este chart não possui pacote .sng disponível.');
      return;
    }
    const md5 = item.md5.toLowerCase();
    const preferredDiff: Difficulty = item.difficulties.includes('expert')
      ? 'expert'
      : item.difficulties.includes('hard')
        ? 'hard'
        : ((item.difficulties[0] as Difficulty) || 'medium');

    setEnchorError('');
    setBusySngMap((prev) => ({ ...prev, [md5]: { action: 'play', label: 'Preparando...' } }));
    try {
      const ready = await loadOrDownloadSngForPlay(
        {
          md5,
          title: item.name,
          artist: item.artist,
          genre: item.genre,
          charter: item.charter,
          durationSec: item.durationSec,
          difficulties: item.difficulties,
          coverUrl: isSafeHttpsUrl(item.albumArtUrl) ? item.albumArtUrl : null,
          ownerUid: user?.uid || 'local',
        },
        preferredDiff,
        (progress) => {
          setBusySngMap((prev) => ({
            ...prev,
            [md5]: { action: 'play', label: formatSngProgress(progress) },
          }));
        },
      );
      onPlayGenerated(ready.song, ready.difficulty, ready.chart, ready.audioBlob);
    } catch (err) {
      setEnchorError(
        err instanceof Error ? err.message : 'Não foi possível baixar e abrir esta música .sng.',
      );
    } finally {
      setBusySngMap((prev) => {
        const next = { ...prev };
        delete next[md5];
        return next;
      });
    }
  };

  // ----- AUDIO (MP3/OGG/WAV) REAL LOCAL ANALYZER -----
  const handleAudioUploadAnalyze = async (file: File) => {
    resetOutput();
    setStandaloneAudioFile(file);
    setAnalyzedAudio(null);
    setAnalyzingAudio(true);

    const cleanName = file.name.replace(/\.(mp3|ogg|wav|m4a|flac)$/i, '').replace(/[_-]+/g, ' ').trim();
    const sep = cleanName.indexOf(' - ');
    if (sep > 1 && sep < cleanName.length - 3) {
      setArtist(cleanName.slice(0, sep).trim());
      setTitle(cleanName.slice(sep + 3).trim());
    } else {
      setTitle(cleanName || 'Áudio Local');
      setArtist('Importado MP3/OGG');
    }

    try {
      const analyzed = await analyzeAudioFile(file);
      setAnalyzedAudio(analyzed);
      setAudioBpmInput(String(analyzed.bpm));
      const charts = buildChartsFromAnalyzedAudio(analyzed, analyzed.bpm, 0);
      setGeneratedCharts(charts);
      setEngineBadge('local');
      setSuccessMsg(
        `Análise real concluída (ilimitado, 0 cota): ${analyzed.bpm} BPM, entrada em ${(analyzed.firstBeatMs / 1000).toFixed(1)}s e ${analyzed.peakCount} picos rítmicos.`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Não foi possível analisar este áudio: ${err.message}`
          : 'Erro ao decodificar arquivo de áudio no navegador.',
      );
    } finally {
      setAnalyzingAudio(false);
    }
  };

  const handleRegenerateAudioLocal = () => {
    if (!analyzedAudio) return;
    const bpmOverride = audioBpmInput.trim() ? Number(audioBpmInput) : undefined;
    const charts = buildChartsFromAnalyzedAudio(analyzedAudio, bpmOverride, 0);
    setGeneratedCharts(charts);
    setAiPlan(null);
    setEngineBadge('local');
    setErrorMsg('');
    setSuccessMsg(
      `Charts atualizados localmente (${bpmOverride || analyzedAudio.bpm} BPM) com as batidas reais detectadas no arquivo.`,
    );
  };

  // ----- MIDI Handlers -----
  const handleMidiUpload = async (file: File) => {
    resetOutput();
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseMidiArrayBuffer(buf);
      setParsedMidi(parsed);
      setBackingNotes(parsed.allNotes);
      const cleanName = file.name.replace(/\.(mid|midi)$/i, '').replace(/[_-]+/g, ' ').trim();
      setTitle(cleanName || 'Nova Faixa MIDI');
      setArtist('Importado MIDI');

      const bestTrack =
        parsed.tracks.filter((t) => !t.isDrum).sort((a, b) => b.noteCount - a.noteCount)[0] || parsed.tracks[0];
      setSelectedTrackIdx(bestTrack ? bestTrack.index : 0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao ler o arquivo MIDI.');
    }
  };

  const handleGenerateMidiLocal = () => {
    if (!parsedMidi) return;
    const track = parsedMidi.tracks.find((t) => t.index === selectedTrackIdx) || parsedMidi.tracks[0];
    if (!track) return;
    setErrorMsg('');
    setAiPlan(null);
    const charts = generateAllDifficulties(track.notes, parsedMidi.bpm, undefined, leadInMs);
    setGeneratedCharts(charts);
    setEngineBadge('local');
    setSuccessMsg('Charts gerados localmente (ilimitado, 0 cota) diretamente dos eventos MIDI.');
  };

  const handleGenerateMidiWithAi = async () => {
    if (!parsedMidi) return;
    const track = parsedMidi.tracks.find((t) => t.index === selectedTrackIdx) || parsedMidi.tracks[0];
    if (!track) return;

    const cacheKey = `midi:${title.trim().toLowerCase()}:${parsedMidi.bpm}:${track.noteCount}:${styleHint}`;
    const cached = getCachedAiPlan<ChartAiPlan>(cacheKey);
    if (cached) {
      setAiPlan(cached);
      setGeneratedCharts(generateAllDifficulties(track.notes, parsedMidi.bpm, cached, leadInMs));
      setEngineBadge('cache');
      setErrorMsg('');
      setSuccessMsg('Plano Gemini carregado do cache local (0 cota gasta!).');
      return;
    }

    setGenerating(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const segments = summarizeMidiForAi(track.notes, parsedMidi.durationSec);
      const resp = await fetch('/api/ai/generate-chart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title || 'Faixa Importada',
          artist: artist || 'Desconhecido',
          bpm: parsedMidi.bpm,
          durationSec: parsedMidi.durationSec,
          trackName: track.name,
          totalNotes: track.noteCount,
          styleHint,
          segments,
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Falha ao gerar o plano musical via Gemini.');
      }

      const plan = data.plan as ChartAiPlan;
      setCachedAiPlan(cacheKey, plan);
      setAiPlan(plan);
      setGeneratedCharts(generateAllDifficulties(track.notes, parsedMidi.bpm, plan, leadInMs));
      setEngineBadge('gemini');
      setSuccessMsg('Charts aprimorados com Gemini Flash Lite e salvos no cache local.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro inesperado ao consultar o Gemini.');
    } finally {
      setGenerating(false);
    }
  };

  // ----- YouTube Handlers (Auto-Detect Metadata + Real BPM + First Beat Sync) -----
  const applyYoutubePlan = (
    video: YoutubeVideoMeta,
    plan: YoutubeAiPlan,
    badge: 'local' | 'gemini' | 'cache' | 'auto-web',
    noteLeadMs = 0,
  ) => {
    const finalDuration = video.durationSec && badge === 'local' ? video.durationSec : plan.durationSec;
    const mergedPlan: YoutubeAiPlan = {
      ...plan,
      durationSec: finalDuration,
      firstBeatMs: Math.max(0, Math.round(plan.firstBeatMs ?? 0)),
    };
    setAiPlan(mergedPlan);
    setYtPlan(mergedPlan);
    if (mergedPlan.presetId && YOUTUBE_STYLE_PRESETS.some((p) => p.id === mergedPlan.presetId)) {
      setStyleHint(mergedPlan.presetId);
    }
    setYtBpmInput(String(mergedPlan.bpm));
    setYtDurationInput(String(mergedPlan.durationSec));
    setYtFirstBeatInput(String(mergedPlan.firstBeatMs ?? 0));
    setYtResolvedBpm(mergedPlan.bpm);
    setYtResolvedDurationSec(mergedPlan.durationSec);
    setYtResolvedFirstBeatMs(mergedPlan.firstBeatMs ?? 0);
    setGeneratedCharts(buildYoutubeChartsFromPlan(video.videoId, mergedPlan, noteLeadMs));
    setBackingNotes([]);
    setEngineBadge(badge);
  };

  const runAutoDetectYoutube = async (video: YoutubeVideoMeta) => {
    const autoCacheKey = `yt-auto:v1:${video.videoId}`;
    const cached = getCachedAiPlan<YoutubeAiPlan>(autoCacheKey);
    if (cached) {
      const enriched: YoutubeAiPlan = {
        ...cached,
        durationSec: video.durationSec || cached.durationSec,
      };
      applyYoutubePlan(video, enriched, 'cache', 0);
      setSuccessMsg(
        `Configuração carregada do cache local (0 cota): ${enriched.bpm} BPM · ${enriched.durationSec}s · início em ${((enriched.firstBeatMs ?? 0) / 1000).toFixed(1)}s.`,
      );
      return;
    }

    setYtDetectingAuto(true);
    setErrorMsg('');
    try {
      const resp = await fetch('/api/ai/detect-youtube-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId: video.videoId,
          title: video.title,
          artist: video.artist,
          durationSec: video.durationSec,
          bpm: video.bpm,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.plan) {
        throw new Error(data.error || 'Falha na detecção automática deste vídeo.');
      }
      const detected = data.plan as YoutubeAiPlan;
      if (video.durationSec) detected.durationSec = video.durationSec;
      setCachedAiPlan(autoCacheKey, detected);
      applyYoutubePlan(video, detected, 'auto-web', 0);
      setSuccessMsg(
        `Detecção automática concluída: ${detected.bpm} BPM · ${detected.durationSec}s · primeiro riff em ${((detected.firstBeatMs ?? 0) / 1000).toFixed(1)}s.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro na detecção automática.';
      setErrorMsg(
        `${msg} — Você pode gerar imediatamente no modo Local Ilimitado usando a duração real do vídeo.`,
      );
    } finally {
      setYtDetectingAuto(false);
    }
  };

  const handleLoadYoutubeMeta = async () => {
    resetOutput();
    const id = extractYoutubeVideoId(ytUrlInput);
    if (!id) {
      setErrorMsg('Cole um link válido do YouTube (ex.: youtube.com/watch?v=... ou youtu.be/...).');
      return;
    }

    setYtLoadingMeta(true);
    try {
      const resp = await fetch(`/api/youtube/metadata?url=${encodeURIComponent(ytUrlInput.trim())}`);
      const data = await resp.json();
      if (!resp.ok || !data.video) {
        throw new Error(data.error || 'Não foi possível carregar os dados do vídeo.');
      }
      const video = data.video as YoutubeVideoMeta;
      const inferredPreset = inferYoutubePresetFromText(video.title, video.artist);
      setYtMeta(video);
      setTitle(video.title);
      setArtist(video.artist);
      setStyleHint(inferredPreset);
      if (video.durationSec) {
        setYtDurationInput(String(video.durationSec));
        setYtResolvedDurationSec(video.durationSec);
      }
      if (video.bpm) {
        setYtBpmInput(String(video.bpm));
        setYtResolvedBpm(video.bpm);
      }
      setYtFirstBeatInput('0');
      setYtResolvedFirstBeatMs(0);

      // Immediately run automatic BPM / intro-sync / structure detection
      setYtLoadingMeta(false);
      await runAutoDetectYoutube(video);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao consultar o YouTube.');
      setYtMeta(null);
      setYtLoadingMeta(false);
    }
  };

  const handleGenerateYoutubeLocal = () => {
    if (!ytMeta) return;
    setErrorMsg('');
    const bpmOverride = ytBpmInput.trim() ? Number(ytBpmInput) : undefined;
    const durationOverride = ytDurationInput.trim() ? Number(ytDurationInput) : ytMeta.durationSec;
    const firstBeatOverride = ytFirstBeatInput.trim() ? Number(ytFirstBeatInput) : ytResolvedFirstBeatMs;
    const plan = buildLocalYoutubePlan(styleHint, bpmOverride, durationOverride, firstBeatOverride);

    applyYoutubePlan(ytMeta, plan, 'local', 0);
    setSuccessMsg(
      `Charts gerados localmente sem gastar cota (${plan.bpm} BPM · ${plan.durationSec}s · início ${((plan.firstBeatMs ?? 0) / 1000).toFixed(1)}s).`,
    );
  };

  const handleGenerateYoutubeWithAi = async () => {
    if (!ytMeta) return;
    const bpmOverride = ytBpmInput.trim() ? Number(ytBpmInput) : undefined;
    const durationSecOverride = ytDurationInput.trim() ? Number(ytDurationInput) : ytMeta.durationSec;
    const cacheKey = `yt:${ytMeta.videoId}:${styleHint}:${bpmOverride || 'auto'}:${durationSecOverride || 'auto'}`;
    const cached = getCachedAiPlan<YoutubeAiPlan>(cacheKey);
    if (cached) {
      applyYoutubePlan(ytMeta, cached, 'cache', 0);
      setErrorMsg('');
      setSuccessMsg(
        `Plano Gemini carregado do cache local (0 cota gasta · ${cached.bpm} BPM).`,
      );
      return;
    }

    setGenerating(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const resp = await fetch('/api/ai/generate-youtube-chart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId: ytMeta.videoId,
          title: title.trim() || ytMeta.title,
          artist: artist.trim() || ytMeta.artist,
          styleHint,
          bpmOverride,
          durationSecOverride,
        }),
      });

      const data = await resp.json();
      if (!resp.ok || !data.plan) {
        throw new Error(data.error || 'Falha ao gerar chart para este vídeo.');
      }

      const plan = data.plan as YoutubeAiPlan;
      if (ytMeta.durationSec && !durationSecOverride) plan.durationSec = ytMeta.durationSec;
      setCachedAiPlan(cacheKey, plan);
      applyYoutubePlan(ytMeta, plan, 'gemini', 0);
      setSuccessMsg(
        `Charts refinados com Gemini Flash Lite (${plan.bpm} BPM · início ${((plan.firstBeatMs ?? 0) / 1000).toFixed(1)}s) e salvos no cache local.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao consultar Gemini Flash Lite.');
    } finally {
      setGenerating(false);
    }
  };

  // ----- Shared Output Actions -----
  const activeBpm =
    inputMode === 'youtube'
      ? ytResolvedBpm
      : inputMode === 'audio'
        ? (audioBpmInput.trim() ? Number(audioBpmInput) : analyzedAudio?.bpm || 120)
        : inputMode === 'clonehero'
          ? chParsed?.bpm || 120
          : parsedMidi?.bpm || 120;

  const activeDurationSec =
    inputMode === 'youtube'
      ? ytResolvedDurationSec
      : inputMode === 'audio'
        ? analyzedAudio?.durationSec || 60
        : inputMode === 'clonehero'
          ? chParsed?.durationSec || 60
          : parsedMidi
            ? parsedMidi.durationSec + Math.ceil(leadInMs / 1000)
            : 60;

  const activeAudioBlob =
    inputMode === 'audio'
      ? standaloneAudioFile
      : inputMode === 'midi'
        ? audioFile
        : inputMode === 'clonehero'
          ? chAudioFile
          : null;

  const activeOffsetMs =
    inputMode === 'clonehero' ? Math.max(-2000, Math.min(2000, Math.round(Number(chOffsetInput) || 0))) : 0;

  const buildTempSongMeta = (idOverride?: string): SongMeta => ({
    id: idOverride || `ai-local-${Date.now()}`,
    title:
      title.trim() ||
      (inputMode === 'youtube'
        ? 'Música YouTube'
        : inputMode === 'audio'
          ? 'Áudio Local'
          : inputMode === 'clonehero'
            ? 'Faixa Clone Hero'
            : 'Faixa MIDI'),
    artist: artist.trim() || 'Desconhecido',
    genre: aiPlan?.genre || styleHint || 'Rock',
    bpm: activeBpm,
    durationSec: activeDurationSec,
    difficulties:
      inputMode === 'clonehero' && chParsed
        ? chParsed.availableDifficulties
        : ['easy', 'medium', 'hard', 'expert'],
    source: inputMode === 'clonehero' ? 'community' : 'ai',
    ownerUid: user?.uid || 'local',
    ownerName: user?.displayName || 'Você',
    playCount: 0,
    searchTitle: `${title} ${artist}`.toLowerCase(),
    ...(inputMode === 'youtube' && ytMeta
      ? { youtubeVideoId: ytMeta.videoId, coverUrl: ytMeta.thumbnailUrl }
      : {}),
  });

  const handlePlay = async () => {
    if (!generatedCharts) return;
    const meta = buildTempSongMeta();
    const isYt = inputMode === 'youtube' && Boolean(ytMeta);
    if (!isYt && activeAudioBlob) {
      try {
        await saveLocalAudioBlob(meta.id, activeAudioBlob);
      } catch {
        // Non-fatal
      }
    }
    const c = generatedCharts[previewDiff];
    const resolvedBacking =
      inputMode === 'midi'
        ? backingNotes
        : inputMode === 'clonehero' && !chAudioFile
          ? synthesizeBackingFromNotes(c.notes, activeBpm, activeDurationSec)
          : [];
    onPlayGenerated(
      meta,
      previewDiff,
      {
        songId: meta.id,
        difficulty: previewDiff,
        audioSyncOffsetMs: activeOffsetMs,
        notes: c.notes,
        sections: c.sections,
        backingNotes: resolvedBacking,
      },
      isYt ? null : activeAudioBlob,
    );
  };

  const handleOpenEditor = () => {
    if (!generatedCharts) return;
    const meta = buildTempSongMeta();
    const isYt = inputMode === 'youtube' && Boolean(ytMeta);
    const c = generatedCharts[previewDiff];
    const resolvedBacking =
      inputMode === 'midi'
        ? backingNotes
        : inputMode === 'clonehero' && !chAudioFile
          ? synthesizeBackingFromNotes(c.notes, activeBpm, activeDurationSec)
          : [];
    onEditGenerated(
      meta,
      previewDiff,
      {
        songId: meta.id,
        difficulty: previewDiff,
        audioSyncOffsetMs: activeOffsetMs,
        notes: c.notes,
        sections: c.sections,
        backingNotes: resolvedBacking,
      },
      isYt ? null : activeAudioBlob,
    );
  };

  const handlePublish = async () => {
    if (!generatedCharts) return;
    if (inputMode === 'clonehero') {
      setErrorMsg('Pacotes Clone Hero (.sng / .zip) são mantidos 100% locais no seu navegador.');
      return;
    }
    if (!user) {
      setErrorMsg('Entre com sua conta Google no Passe VIP para salvar no Setlist na nuvem.');
      return;
    }
    setPublishing(true);
    setErrorMsg('');
    try {
      const isYt = inputMode === 'youtube' && Boolean(ytMeta);
      const saved = await publishSongWithCharts({
        title: title.trim() || (isYt ? ytMeta!.title : 'Faixa Gerada'),
        artist: artist.trim() || user.displayName || 'Guitarrista',
        genre: aiPlan?.genre || styleHint || 'Rock',
        bpm: activeBpm,
        durationSec: activeDurationSec,
        source: 'ai',
        ...(isYt ? { youtubeVideoId: ytMeta!.videoId, coverUrl: ytMeta!.thumbnailUrl } : {}),
        charts: {
          easy: { ...generatedCharts.easy, audioSyncOffsetMs: activeOffsetMs },
          medium: { ...generatedCharts.medium, audioSyncOffsetMs: activeOffsetMs },
          hard: { ...generatedCharts.hard, audioSyncOffsetMs: activeOffsetMs },
          expert: { ...generatedCharts.expert, audioSyncOffsetMs: activeOffsetMs },
        },
      });
      if (!isYt && activeAudioBlob) {
        await saveLocalAudioBlob(saved.id, activeAudioBlob);
      }
      setSuccessMsg(`"${saved.title}" salva no Setlist na nuvem com ranking ativo!`);
      onPublished(saved);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar na nuvem.');
    } finally {
      setPublishing(false);
    }
  };

  const activePreset = YOUTUBE_STYLE_PRESETS.find((p) => p.id === styleHint);

  return (
    <div className="max-w-[1200px] mx-auto px-6 pt-16 pb-24">
      <div className="pb-6 border-b-2 border-[#a88234]/45 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight text-amber-100 uppercase">
            Gerador de Charts
          </h1>
          <p className="mt-1 text-sm text-neutral-400">
            Motor local 100% ilimitado para YouTube, MP3/OGG/WAV (análise real de batidas) e MIDI — com Gemini Flash Lite opcional e cache.
          </p>
        </div>

        {/* 3-Tab Input Source Switcher */}
        <div className="flex flex-wrap items-center gap-1 p-1 amp-tolex border border-[#a88234]/50 self-start">
          <button
            type="button"
            onClick={() => {
              setInputMode('youtube');
              resetOutput();
            }}
            className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-display font-bold uppercase tracking-wider transition-colors cursor-pointer ${
              inputMode === 'youtube'
                ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950'
                : 'text-neutral-300 hover:text-amber-100'
            }`}
          >
            <Youtube className="w-4 h-4" />
            YouTube
          </button>
          <button
            type="button"
            onClick={() => {
              setInputMode('audio');
              resetOutput();
            }}
            className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-display font-bold uppercase tracking-wider transition-colors cursor-pointer ${
              inputMode === 'audio'
                ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950'
                : 'text-neutral-300 hover:text-amber-100'
            }`}
          >
            <AudioWaveform className="w-4 h-4" />
            MP3 / OGG / WAV
          </button>
          <button
            type="button"
            onClick={() => {
              setInputMode('midi');
              resetOutput();
            }}
            className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-display font-bold uppercase tracking-wider transition-colors cursor-pointer ${
              inputMode === 'midi'
                ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950'
                : 'text-neutral-300 hover:text-amber-100'
            }`}
          >
            <Upload className="w-4 h-4" />
            MIDI
          </button>
          <button
            type="button"
            onClick={() => {
              setInputMode('clonehero');
              resetOutput();
            }}
            className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-display font-bold uppercase tracking-wider transition-colors cursor-pointer ${
              inputMode === 'clonehero'
                ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950'
                : 'text-neutral-300 hover:text-amber-100'
            }`}
          >
            <FolderOpen className="w-4 h-4" />
            Clone Hero
          </button>
        </div>
      </div>

      <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Input Controls */}
        <div className="lg:col-span-5 space-y-6">
          {inputMode === 'youtube' && (
            <AmpPanel title="1. Link do YouTube" subtitle="Preset Ilimitado" compactHeader>
              <div className="p-6 space-y-4">
                <div>
                  <label className="block text-xs text-neutral-300 mb-1.5">
                    Cole a URL do vídeo do YouTube
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Link2 className="w-4 h-4 text-amber-400/70 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="url"
                        value={ytUrlInput}
                        onChange={(e) => setYtUrlInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleLoadYoutubeMeta();
                          }
                        }}
                        placeholder="https://www.youtube.com/watch?v=..."
                        className="w-full pl-9 pr-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 placeholder:text-neutral-500 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleLoadYoutubeMeta()}
                      disabled={ytLoadingMeta}
                      className="px-4 py-2 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-display text-sm font-bold uppercase tracking-wider border border-[#7c5816] cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {ytLoadingMeta ? 'Lendo...' : 'Carregar'}
                    </button>
                  </div>
                </div>

                {ytDetectingAuto && (
                  <div className="amp-lcd border border-amber-500/50 p-3 flex items-center gap-2.5 text-xs text-amber-200">
                    <Radar className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
                    <span>Identificando BPM real, duração e início do riff automaticamente...</span>
                  </div>
                )}

                {ytMeta && (
                  <>
                    <div className="amp-lcd border border-[#3d3320] p-3 flex items-center gap-3">
                      <img
                        src={ytMeta.thumbnailUrl}
                        alt={ytMeta.title}
                        referrerPolicy="no-referrer"
                        className="w-24 aspect-video object-cover border border-[#3d3320] shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase tracking-wider text-amber-400 font-bold">
                          Vídeo pronto {ytMeta.durationSec ? `· ${Math.floor(ytMeta.durationSec / 60)}:${String(ytMeta.durationSec % 60).padStart(2, '0')}` : ''}
                        </div>
                        <div className="text-sm font-semibold text-white truncate">{ytMeta.title}</div>
                        <div className="text-xs text-neutral-400 truncate">{ytMeta.authorName}</div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">Título</label>
                        <input
                          type="text"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">Artista</label>
                        <input
                          type="text"
                          value={artist}
                          onChange={(e) => setArtist(e.target.value)}
                          className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs text-neutral-400 mb-1">Preset musical (detectado automaticamente)</label>
                      <select
                        value={styleHint}
                        onChange={(e) => setStyleHint(e.target.value)}
                        className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                      >
                        {YOUTUBE_STYLE_PRESETS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label} (~{p.defaultBpm} BPM)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">BPM (auto)</label>
                        <input
                          type="number"
                          min={40}
                          max={320}
                          value={ytBpmInput}
                          onChange={(e) => setYtBpmInput(e.target.value)}
                          placeholder={String(activePreset?.defaultBpm || 128)}
                          className="w-full px-2.5 py-2 text-sm font-mono-tabular amp-lcd border border-[#3d3320] text-amber-200 placeholder:text-neutral-500 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">Dur. (s)</label>
                        <input
                          type="number"
                          min={15}
                          max={900}
                          value={ytDurationInput}
                          onChange={(e) => setYtDurationInput(e.target.value)}
                          placeholder={String(ytMeta.durationSec || activePreset?.defaultDurationSec || 210)}
                          className="w-full px-2.5 py-2 text-sm font-mono-tabular amp-lcd border border-[#3d3320] text-amber-200 placeholder:text-neutral-500 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">Riff (ms)</label>
                        <input
                          type="number"
                          min={0}
                          max={45000}
                          step={100}
                          value={ytFirstBeatInput}
                          onChange={(e) => setYtFirstBeatInput(e.target.value)}
                          className="w-full px-2.5 py-2 text-sm font-mono-tabular amp-lcd border border-[#3d3320] text-amber-200 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="pt-1 flex flex-col gap-2.5">
                      <button
                        type="button"
                        onClick={handleGenerateYoutubeLocal}
                        disabled={generating || ytDetectingAuto}
                        className="w-full flex items-center justify-center gap-2 px-5 py-2.5 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-bold text-sm border border-[#7c5816] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Zap className="w-4 h-4 fill-current" />
                        Regerar Local (0 cota)
                      </button>
                      <button
                        type="button"
                        onClick={() => void runAutoDetectYoutube(ytMeta)}
                        disabled={generating || ytDetectingAuto}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-amber-200 amp-lcd border border-amber-500/50 hover:border-amber-400 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Radar className={`w-3.5 h-3.5 text-amber-400 ${ytDetectingAuto ? 'animate-spin' : ''}`} />
                        {ytDetectingAuto
                          ? 'Detectando BPM e sync...'
                          : 'Redetectar Auto (BPM + Início + Seções)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleGenerateYoutubeWithAi()}
                        disabled={generating || ytDetectingAuto}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-neutral-200 amp-lcd border border-[#3d3320] hover:border-amber-400 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                        {generating
                          ? 'Consultando Gemini Flash Lite...'
                          : 'Refinar Estrutura (Flash Lite · Cache)'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </AmpPanel>
          )}

          {inputMode === 'audio' && (
            <AmpPanel title="1. Áudio MP3 / OGG / WAV" subtitle="Detecção Real" compactHeader>
              <div className="p-6 space-y-4">
                <label className="block border border-dashed border-[#a88234]/55 hover:border-amber-400 amp-lcd p-6 text-center transition-colors cursor-pointer">
                  <AudioWaveform className="w-6 h-6 text-amber-400 mx-auto mb-2" />
                  <div className="text-sm font-medium text-white">
                    {analyzingAudio
                      ? 'Analisando batidas e energia...'
                      : standaloneAudioFile
                        ? standaloneAudioFile.name
                        : 'Selecionar MP3, OGG ou WAV'}
                  </div>
                  <div className="mt-1 text-xs text-neutral-400">
                    100% no navegador · zero limite · zero envio para servidor
                  </div>
                  <input
                    type="file"
                    accept="audio/mpeg,audio/ogg,audio/wav,.mp3,.ogg,.wav,.m4a,.flac"
                    className="hidden"
                    disabled={analyzingAudio}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleAudioUploadAnalyze(f);
                      e.target.value = '';
                    }}
                  />
                </label>

                {analyzedAudio && (
                  <>
                    <div className="grid grid-cols-3 gap-2 font-mono-tabular">
                      <div className="amp-lcd border border-[#3d3320] p-2.5 text-center">
                        <div className="text-[10px] text-neutral-400 uppercase">BPM</div>
                        <div className="text-lg font-bold text-amber-300">{analyzedAudio.bpm}</div>
                      </div>
                      <div className="amp-lcd border border-[#3d3320] p-2.5 text-center">
                        <div className="text-[10px] text-neutral-400 uppercase">Picos</div>
                        <div className="text-lg font-bold text-amber-300">{analyzedAudio.peakCount}</div>
                      </div>
                      <div className="amp-lcd border border-[#3d3320] p-2.5 text-center">
                        <div className="text-[10px] text-neutral-400 uppercase">Duração</div>
                        <div className="text-lg font-bold text-amber-300">{analyzedAudio.durationSec}s</div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">Título</label>
                        <input
                          type="text"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">Artista</label>
                        <input
                          type="text"
                          value={artist}
                          onChange={(e) => setArtist(e.target.value)}
                          className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">Ajustar BPM</label>
                        <input
                          type="number"
                          min={40}
                          max={320}
                          value={audioBpmInput}
                          onChange={(e) => setAudioBpmInput(e.target.value)}
                          className="w-full px-3 py-2 text-sm font-mono-tabular amp-lcd border border-[#3d3320] text-amber-200 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">Estilo</label>
                        <input
                          type="text"
                          value={styleHint}
                          onChange={(e) => setStyleHint(e.target.value)}
                          className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleRegenerateAudioLocal}
                      className="w-full flex items-center justify-center gap-2 px-5 py-2.5 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-bold text-sm border border-[#7c5816] transition-colors cursor-pointer"
                    >
                      <Zap className="w-4 h-4 fill-current" />
                      Recalcular Charts Reais (Local · 0 cota)
                    </button>
                  </>
                )}
              </div>
            </AmpPanel>
          )}

          {inputMode === 'midi' && (
            <AmpPanel title="1. Entrada MIDI" subtitle="Conversão Ilimitada" compactHeader>
              <div className="p-6">
                <label className="block border border-dashed border-[#a88234]/50 hover:border-amber-400 amp-lcd p-6 text-center transition-colors cursor-pointer">
                  <Upload className="w-6 h-6 text-amber-400 mx-auto mb-2" />
                  <div className="text-sm font-medium text-white">
                    {parsedMidi
                      ? `MIDI carregado · ${parsedMidi.bpm} BPM · ${parsedMidi.tracks.length} trilhas`
                      : 'Selecionar arquivo .mid ou .midi'}
                  </div>
                  <div className="mt-1 text-xs text-neutral-500">Leitura binária local com precisão de tempo</div>
                  <input
                    type="file"
                    accept=".mid,.midi,audio/midi,audio/x-midi"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleMidiUpload(f);
                      e.target.value = '';
                    }}
                  />
                </label>

                <label className="mt-3 flex items-center justify-between gap-3 border border-[#3d3320] hover:border-amber-400/60 amp-lcd px-4 py-3 cursor-pointer">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Music className="w-4 h-4 text-neutral-400 shrink-0" />
                    <span className="text-xs text-neutral-300 truncate">
                      {audioFile ? audioFile.name : 'Opcional: anexar áudio MP3/OGG'}
                    </span>
                  </div>
                  <span className="text-xs text-amber-400 shrink-0">{audioFile ? 'Trocar' : 'Escolher'}</span>
                  <input
                    type="file"
                    accept="audio/mpeg,audio/ogg,audio/wav,.mp3,.ogg,.wav"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) setAudioFile(f);
                      e.target.value = '';
                    }}
                  />
                </label>

                {parsedMidi && (
                  <div className="mt-5 space-y-4">
                    <div>
                      <label className="block text-xs text-neutral-400 mb-1">Trilha principal para guitarra</label>
                      <select
                        value={selectedTrackIdx}
                        onChange={(e) => setSelectedTrackIdx(Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                      >
                        {parsedMidi.tracks.map((t) => (
                          <option key={t.index} value={t.index}>
                            {t.name} ({t.noteCount} notas){t.isDrum ? ' — Percussão' : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">Título</label>
                        <input
                          type="text"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">Artista</label>
                        <input
                          type="text"
                          value={artist}
                          onChange={(e) => setArtist(e.target.value)}
                          className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">Estilo de chart</label>
                        <select
                          value={styleHint}
                          onChange={(e) => setStyleHint(e.target.value)}
                          className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                        >
                          {YOUTUBE_STYLE_PRESETS.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-neutral-400 mb-1">Abertura (ms)</label>
                        <input
                          type="number"
                          min={0}
                          max={4000}
                          step={100}
                          value={leadInMs}
                          onChange={(e) => setLeadInMs(Number(e.target.value))}
                          className="w-full px-3 py-2 text-sm font-mono-tabular amp-lcd border border-[#3d3320] text-amber-200 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="pt-2 flex flex-col gap-2.5">
                      <button
                        type="button"
                        onClick={handleGenerateMidiLocal}
                        disabled={generating}
                        className="w-full flex items-center justify-center gap-2 px-5 py-2.5 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-bold text-sm border border-[#7c5816] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Zap className="w-4 h-4 fill-current" />
                        Gerar Ilimitado (Local · 0 cota)
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleGenerateMidiWithAi()}
                        disabled={generating}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-amber-200 amp-lcd border border-[#a88234]/50 hover:border-amber-400 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                        {generating
                          ? 'Consultando Gemini Flash Lite...'
                          : 'Aprimorar com Gemini Flash Lite (Cache)'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </AmpPanel>
          )}

          {inputMode === 'clonehero' && (
            <>
              <AmpPanel title="1. Pacote Clone Hero" subtitle=".sng · .zip · .chart" compactHeader>
                <div className="p-6 space-y-4">
                  <label
                    onDragOver={(e) => {
                      e.preventDefault();
                      setChDragging(true);
                    }}
                    onDragLeave={() => setChDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setChDragging(false);
                      if (e.dataTransfer.files?.length) {
                        void handleCloneHeroFiles(e.dataTransfer.files);
                      }
                    }}
                    className={`block border border-dashed amp-lcd p-6 text-center transition-colors cursor-pointer ${
                      chDragging
                        ? 'border-amber-300 bg-amber-950/25'
                        : 'border-[#a88234]/55 hover:border-amber-400'
                    }`}
                  >
                    <FolderOpen className="w-6 h-6 text-amber-400 mx-auto mb-2" />
                    <div className="text-sm font-medium text-white">
                      {chLoadingPkg
                        ? 'Descompactando pacote no navegador...'
                        : chParsed
                          ? `${chChartFileName} · ${chParsed.bpm} BPM`
                          : 'Arrastar .sng / .zip ou selecionar arquivos'}
                    </div>
                    <div className="mt-1 text-xs text-neutral-400">
                      Aceita .sng (enchor.us), .zip ou notes.chart + song.ini + áudio (.ogg / .opus / .mp3)
                    </div>
                    <input
                      type="file"
                      multiple
                      disabled={chLoadingPkg}
                      accept=".sng,.zip,.chart,.ini,.mid,.midi,.ogg,.mp3,.wav,.opus,.m4a,.flac"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files?.length) {
                          void handleCloneHeroFiles(e.target.files);
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>

                  {chParsed && (
                    <>
                      <div className="amp-lcd border border-[#3d3320] p-3 text-xs space-y-2">
                        {chCoverUrl && (
                          <div className="flex items-center gap-3 pb-2 border-b border-[#3d3320]/70">
                            <img
                              src={chCoverUrl}
                              alt={chParsed.title}
                              className="w-12 h-12 object-cover border border-[#3d3320] shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-amber-100 truncate">{chParsed.title}</div>
                              <div className="text-[11px] text-neutral-400 truncate">{chParsed.artist}</div>
                            </div>
                          </div>
                        )}
                        <div className="flex items-center justify-between text-neutral-300">
                          <span>Chart</span>
                          <span className="text-amber-300 font-mono-tabular truncate max-w-[200px]">{chChartFileName}</span>
                        </div>
                        <div className="flex items-center justify-between text-neutral-300">
                          <span>Metadados (song.ini)</span>
                          <span className="text-amber-200 font-mono-tabular truncate max-w-[200px]">
                            {chIniFileName || 'Não incluído (lido do .chart)'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-neutral-300">
                          <span>Áudio local</span>
                          <span className="text-emerald-300 font-mono-tabular truncate max-w-[200px]">
                            {chAudioFile ? chAudioFile.name : 'Síntese automática do jogo'}
                          </span>
                        </div>
                        {chParsed.charter && (
                          <div className="flex items-center justify-between text-neutral-400">
                            <span>Charter</span>
                            <span className="truncate max-w-[200px]">{chParsed.charter}</span>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-neutral-400 mb-1">Título</label>
                          <input
                            type="text"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-neutral-400 mb-1">Artista</label>
                          <input
                            type="text"
                            value={artist}
                            onChange={(e) => setArtist(e.target.value)}
                            className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-neutral-400 mb-1">Gênero</label>
                          <input
                            type="text"
                            value={styleHint}
                            onChange={(e) => setStyleHint(e.target.value)}
                            className="w-full px-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-neutral-400 mb-1">Offset / Delay (ms)</label>
                          <input
                            type="number"
                            min={-2000}
                            max={2000}
                            step={10}
                            value={chOffsetInput}
                            onChange={(e) => setChOffsetInput(e.target.value)}
                            className="w-full px-3 py-2 text-sm font-mono-tabular amp-lcd border border-[#3d3320] text-amber-200 focus:border-amber-500 focus:outline-none"
                          />
                        </div>
                      </div>

                      <label className="flex items-center justify-between gap-3 border border-[#3d3320] hover:border-amber-400/60 amp-lcd px-4 py-3 cursor-pointer">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Music className="w-4 h-4 text-neutral-400 shrink-0" />
                          <span className="text-xs text-neutral-300 truncate">
                            {chAudioFile ? `Áudio: ${chAudioFile.name}` : 'Anexar áudio local (.ogg / .mp3 / .wav)'}
                          </span>
                        </div>
                        <span className="text-xs text-amber-400 shrink-0">{chAudioFile ? 'Trocar' : 'Escolher'}</span>
                        <input
                          type="file"
                          accept="audio/mpeg,audio/ogg,audio/wav,.mp3,.ogg,.wav,.opus,.m4a,.flac"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              setChAudioFile(f);
                              setBackingNotes([]);
                              setSuccessMsg(`Áudio local "${f.name}" vinculado — tocará diretamente na saída escolhida.`);
                            }
                            e.target.value = '';
                          }}
                        />
                      </label>

                      <p className="text-[11px] text-neutral-400 leading-relaxed">
                        O pacote .sng/.zip e o áudio ficam sempre apenas no seu navegador (sem envio para servidor ou nuvem) e tocam na saída selecionada em Configurações → Áudio.
                      </p>
                    </>
                  )}
                </div>
              </AmpPanel>

              <AmpPanel title="2. Buscar no enchor.us" subtitle="Catálogo Sob Demanda" compactHeader>
                <div className="p-6 space-y-4">
                  <div className="space-y-2.5">
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <Search className="w-4 h-4 text-amber-400/70 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={enchorQuery}
                          onChange={(e) => setEnchorQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleSearchEnchor(1);
                            }
                          }}
                          placeholder="Buscar música ou banda (ex.: Metallica)"
                          className="w-full pl-9 pr-3 py-2 text-sm amp-lcd border border-[#3d3320] text-amber-50 placeholder:text-neutral-500 focus:border-amber-500 focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleSearchEnchor(1)}
                        disabled={enchorLoading}
                        className="px-4 py-2 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-display text-sm font-bold uppercase tracking-wider border border-[#7c5816] cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {enchorLoading ? 'Buscando...' : 'Buscar'}
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-neutral-400">Dificuldade de guitarra</span>
                      <select
                        value={enchorDiffFilter}
                        onChange={(e) => setEnchorDiffFilter(e.target.value as 'all' | Difficulty)}
                        className="px-2.5 py-1 text-xs amp-lcd border border-[#3d3320] text-amber-100 focus:border-amber-500 focus:outline-none"
                      >
                        <option value="all">Todas</option>
                        <option value="easy">Fácil</option>
                        <option value="medium">Médio</option>
                        <option value="hard">Difícil</option>
                        <option value="expert">Expert</option>
                      </select>
                    </div>
                  </div>

                  <p className="text-[11px] text-neutral-400 leading-relaxed amp-lcd border border-[#3d3320]/80 px-3 py-2">
                    Clique em <strong className="text-amber-300">Tocar direto</strong> para abrir na hora ou em{' '}
                    <strong className="text-emerald-300">Salvar</strong> para guardar na aba{' '}
                    <strong>Minhas</strong>{' '}
                    {user ? '(vinculada à sua conta Google + áudio em cache local).' : '(cache local deste navegador).'}
                  </p>

                  {enchorError && (
                    <div className="px-3 py-2 bg-red-950/50 border border-red-500/40 text-xs text-red-200">
                      {enchorError}
                    </div>
                  )}

                  {enchorHasSearched && !enchorLoading && !enchorError && (
                    <div className="flex items-center justify-between text-[11px] text-neutral-400 font-mono-tabular">
                      <span>{enchorFound} chart(s) encontrado(s)</span>
                      {enchorFound > enchorPerPage && (
                        <span>
                          Pág. {enchorPage}/{Math.max(1, Math.ceil(enchorFound / enchorPerPage))}
                        </span>
                      )}
                    </div>
                  )}

                  {enchorResults.length > 0 && (
                    <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                      {enchorResults.map((item) => {
                        const safeThumb = isSafeHttpsUrl(item.albumArtUrl);
                        const hasSng = isValidMd5(item.md5);
                        const md5Lower = item.md5.toLowerCase();
                        const isSaved = hasSng && savedSngMd5s.has(md5Lower);
                        const busy = hasSng ? busySngMap[md5Lower] : undefined;
                        const safePage = isSafeHttpsUrl(item.enchorPageUrl);

                        return (
                          <div
                            key={`${item.chartId}-${item.md5}`}
                            className="amp-lcd border border-[#3d3320] hover:border-[#a88234]/70 p-3 flex flex-col gap-2.5 transition-colors"
                          >
                            <div className="flex items-start gap-3">
                              {safeThumb ? (
                                <img
                                  src={item.albumArtUrl!}
                                  alt={item.name}
                                  referrerPolicy="no-referrer"
                                  className="w-12 h-12 object-cover border border-[#3d3320] shrink-0 bg-black"
                                />
                              ) : (
                                <div className="w-12 h-12 border border-[#3d3320] bg-black/60 flex items-center justify-center shrink-0">
                                  <Disc3 className="w-5 h-5 text-amber-500/60" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="text-sm font-semibold text-amber-50 truncate">{item.name}</div>
                                <div className="text-xs text-neutral-300 truncate">{item.artist}</div>
                                <div className="text-[11px] text-neutral-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                                  <span>{item.genre}</span>
                                  {item.year && <span>· {item.year}</span>}
                                  <span>· {formatMMSS(item.durationSec)}</span>
                                  <span className="truncate max-w-[140px]">· Charter: {item.charter}</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#3d3320]/60">
                              <div className="flex items-center gap-1 font-mono-tabular text-[10px]">
                                {(['easy', 'medium', 'hard', 'expert'] as Difficulty[]).map((d) => {
                                  const hasDiff = item.difficulties.includes(d);
                                  const short = d === 'easy' ? 'E' : d === 'medium' ? 'M' : d === 'hard' ? 'H' : 'X';
                                  const count = item.noteCounts?.[d];
                                  return (
                                    <span
                                      key={d}
                                      title={count ? `${DIFFICULTY_LABELS[d]}: ${count} notas` : DIFFICULTY_LABELS[d]}
                                      className={`px-1.5 py-0.5 border ${
                                        hasDiff
                                          ? 'border-amber-500/50 text-amber-200 bg-amber-950/30'
                                          : 'border-[#3d3320]/60 text-neutral-600'
                                      }`}
                                    >
                                      {short}
                                    </span>
                                  );
                                })}
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                {hasSng && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={Boolean(busy)}
                                      onClick={() => void handlePlayEnchorDirect(item)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-bold text-[11px] border border-[#7c5816] cursor-pointer disabled:opacity-60"
                                    >
                                      {busy?.action === 'play' ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Play className="w-3 h-3 fill-current" />
                                      )}
                                      <span>{busy?.action === 'play' ? busy.label : 'Tocar direto'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={Boolean(busy)}
                                      onClick={() => void handleSaveEnchorItem(item)}
                                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-60 ${
                                        isSaved
                                          ? 'border-emerald-500/60 bg-emerald-950/40 text-emerald-300'
                                          : 'border-amber-500/45 hover:border-amber-400 text-amber-200'
                                      }`}
                                    >
                                      {busy?.action === 'save' ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : isSaved ? (
                                        <Check className="w-3 h-3" />
                                      ) : (
                                        <BookmarkPlus className="w-3 h-3" />
                                      )}
                                      <span>
                                        {busy?.action === 'save' ? busy.label : isSaved ? 'Salva' : 'Salvar'}
                                      </span>
                                    </button>
                                  </>
                                )}
                                {safePage && (
                                  <a
                                    href={item.enchorPageUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2 py-1 border border-[#3d3320] hover:border-amber-400 text-amber-200 text-[11px]"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    Site
                                  </a>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {enchorFound > enchorPerPage && (
                    <div className="flex items-center justify-between pt-2 border-t border-[#3d3320]">
                      <button
                        type="button"
                        disabled={enchorLoading || enchorPage <= 1}
                        onClick={() => void handleSearchEnchor(enchorPage - 1)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs amp-lcd border border-[#3d3320] hover:border-amber-400 text-amber-200 cursor-pointer disabled:opacity-40"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Anterior
                      </button>
                      <button
                        type="button"
                        disabled={enchorLoading || enchorPage * enchorPerPage >= enchorFound}
                        onClick={() => void handleSearchEnchor(enchorPage + 1)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs amp-lcd border border-[#3d3320] hover:border-amber-400 text-amber-200 cursor-pointer disabled:opacity-40"
                      >
                        Próxima
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </AmpPanel>
            </>
          )}
        </div>

        {/* Right: Output Preview */}
        <div className="lg:col-span-7 space-y-6">
          {errorMsg && (
            <div className="px-4 py-3 bg-red-950/50 border border-red-500/40 text-xs text-red-200">{errorMsg}</div>
          )}
          {successMsg && (
            <div className="px-4 py-3 amp-lcd border border-amber-500/45 text-xs text-amber-200">{successMsg}</div>
          )}

          {!generatedCharts ? (
            <AmpPanel title="Saída do Gerador" showKnobs compactHeader>
              <div className="p-10 text-center amp-grille">
                <p className="font-display text-2xl text-amber-100 uppercase tracking-wide">
                  {inputMode === 'youtube'
                    ? 'Pronto para link do YouTube'
                    : inputMode === 'audio'
                      ? 'Pronto para análise real de áudio'
                      : inputMode === 'clonehero'
                        ? 'Pronto para pacote Clone Hero (.sng / .zip)'
                        : 'Pronto para arquivo MIDI'}
                </p>
                <p className="mt-2 text-sm text-neutral-300 max-w-md mx-auto leading-relaxed">
                  {inputMode === 'youtube'
                    ? 'Cole o link de um vídeo ao lado para gerar charts ilimitados por preset ou aprimorar com Gemini Flash Lite (cacheado). Toca com mini tela oficial do clipe na Arena.'
                    : inputMode === 'audio'
                      ? 'Envie qualquer MP3, OGG ou WAV: o navegador detecta BPM, batidas e energia reais da faixa — 100% ilimitado e sem usar cota de API.'
                      : inputMode === 'clonehero'
                        ? 'Busque uma música no catálogo enchor.us ao lado, baixe o .sng e arraste no quadro acima (ou envie um .zip / pasta com notes.chart + song.ini + áudio) para tocar 100% local na saída escolhida.'
                        : 'Carregue um arquivo .mid para converter diretamente sem limite ou aprimorar as seções com Gemini Flash Lite.'}
                </p>
              </div>
            </AmpPanel>
          ) : (
            <AmpPanel title="Saída do Gerador" subtitle={`${activeBpm} BPM`} showKnobs compactHeader>
              <div className="p-6 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#3d3320]">
                  <div className="min-w-0">
                    <div className="text-xs text-amber-300/80 flex flex-wrap items-center gap-1.5">
                      {engineBadge && (
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                            engineBadge === 'local'
                              ? 'bg-emerald-900/70 text-emerald-200 border border-emerald-500/40'
                              : engineBadge === 'cache'
                                ? 'bg-sky-900/70 text-sky-200 border border-sky-500/40'
                                : engineBadge === 'auto-web'
                                  ? 'bg-violet-900/70 text-violet-200 border border-violet-400/50'
                                  : 'bg-amber-900/70 text-amber-200 border border-amber-500/40'
                          }`}
                        >
                          {engineBadge === 'local'
                            ? 'Local Ilimitado'
                            : engineBadge === 'cache'
                              ? 'Cache Local'
                              : engineBadge === 'auto-web'
                                ? 'Auto · Web + IA'
                                : 'Gemini Flash Lite'}
                        </span>
                      )}
                      {inputMode === 'youtube' && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[#8f1d17] text-[#fff3d2] text-[10px] font-bold uppercase tracking-wider">
                          <Youtube className="w-3 h-3" />
                          YouTube
                        </span>
                      )}
                      <span>{aiPlan ? aiPlan.genre : styleHint}</span>
                      <span aria-hidden="true" className="text-neutral-600">·</span>
                      <span className="font-mono-tabular">{activeBpm} BPM</span>
                      {inputMode === 'youtube' && (
                        <>
                          <span aria-hidden="true" className="text-neutral-600">·</span>
                          <span className="font-mono-tabular">
                            {Math.floor(activeDurationSec / 60)}:{String(activeDurationSec % 60).padStart(2, '0')}
                          </span>
                          <span aria-hidden="true" className="text-neutral-600">·</span>
                          <span className="font-mono-tabular">
                            riff {(ytResolvedFirstBeatMs / 1000).toFixed(1)}s
                          </span>
                        </>
                      )}
                    </div>
                    <h2 className="font-display text-3xl font-bold text-amber-50 mt-0.5 truncate">{title}</h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => void handlePlay()}
                      className="flex items-center gap-2 px-4 py-2 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-bold text-sm border border-[#7c5816] transition-colors cursor-pointer"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      {inputMode === 'youtube' ? 'Tocar com Clipe' : 'Testar na Pista'}
                    </button>
                    <button
                      onClick={handleOpenEditor}
                      className="flex items-center gap-1.5 px-3.5 py-2 amp-lcd border border-[#3d3320] hover:border-amber-400 text-amber-100 text-sm transition-colors cursor-pointer"
                    >
                      <Edit3 className="w-4 h-4" />
                      Editor
                    </button>
                    {inputMode === 'clonehero' ? (
                      <span className="px-3 py-2 amp-lcd border border-emerald-500/40 text-emerald-300 text-xs font-medium">
                        100% Local · Navegador
                      </span>
                    ) : (
                      <button
                        onClick={() => void handlePublish()}
                        disabled={publishing}
                        className="flex items-center gap-1.5 px-3.5 py-2 amp-lcd border border-amber-500/45 hover:border-amber-400 text-amber-300 text-sm transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <CloudUpload className="w-4 h-4" />
                        {publishing ? 'Salvando...' : 'Salvar no Setlist'}
                      </button>
                    )}
                  </div>
                </div>

                {aiPlan?.summary && <p className="text-sm text-neutral-300 leading-relaxed">{aiPlan.summary}</p>}

                {inputMode === 'youtube' && ytPlan?.sources && ytPlan.sources.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-400">
                    <span className="uppercase tracking-wider text-neutral-500">Fontes:</span>
                    {ytPlan.sources.map((src) => (
                      <a
                        key={src.url}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 amp-lcd border border-[#3d3320] hover:border-amber-400 text-amber-300/90"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span className="truncate max-w-[180px]">
                          {src.title || src.url.replace(/^https?:\/\//i, '').split('/')[0]}
                        </span>
                      </a>
                    ))}
                  </div>
                )}

                {/* Difficulty Tabs with Note Counts as LCD Displays */}
                <div className="grid grid-cols-4 gap-2">
                  {(['easy', 'medium', 'hard', 'expert'] as Difficulty[]).map((d) => (
                    <button
                      key={d}
                      onClick={() => setPreviewDiff(d)}
                      className={`p-3 border text-left transition-colors cursor-pointer amp-lcd ${
                        previewDiff === d
                          ? 'border-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.18)] text-white'
                          : 'border-[#3d3320] text-neutral-400 hover:text-amber-100'
                      }`}
                    >
                      <div className="text-xs uppercase tracking-wider">{DIFFICULTY_LABELS[d]}</div>
                      <div className="font-mono-tabular text-lg font-bold mt-0.5 text-amber-300">
                        {generatedCharts[d].notes.length}
                      </div>
                      <div className="text-[11px] text-neutral-500">notas</div>
                    </button>
                  ))}
                </div>

                {/* Section Structure Bar */}
                <div className="amp-lcd border border-[#3d3320] p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-200/80 mb-3">
                    Estrutura musical gerada
                  </h3>
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {generatedCharts[previewDiff].sections.map((sec, idx) => (
                      <div key={`${sec.name}-${idx}`} className="flex items-center gap-3 text-xs">
                        <span className="w-32 text-neutral-200 truncate">{sec.name}</span>
                        <div className="flex-1 h-2 bg-black/70 border border-[#3d3320] overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-[#c48d28] to-[#f0c869]"
                            style={{ width: `${Math.max(12, ((sec.energy || 6) / 10) * 100)}%` }}
                          />
                        </div>
                        <span className="w-24 text-right font-mono-tabular text-amber-200/80">
                          {Math.round(sec.startMs / 1000)}s–{Math.round(sec.endMs / 1000)}s
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </AmpPanel>
          )}
        </div>
      </div>
    </div>
  );
};
