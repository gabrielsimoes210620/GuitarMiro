import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Square,
  Undo2,
  Redo2,
  CloudUpload,
  Download,
  Upload,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { Difficulty, MidiNoteEvent, NoteEvent, SectionMarker, SongMeta } from '../types/game';
import { DIFFICULTY_LABELS, FRET_CONFIG } from '../types/game';
import { sharedAudioEngine } from '../lib/audioEngine';
import { publishSongWithCharts } from '../lib/songRepository';
import { saveEditorDraft } from '../lib/localMediaStore';
import { AmpPanel, AmpFaceplateStrip } from './AmpUI';

interface TabEditorViewProps {
  user: User | null;
  initialSong: SongMeta | null;
  initialDifficulty: Difficulty;
  initialNotes: NoteEvent[];
  initialSections: SectionMarker[];
  initialBackingNotes: MidiNoteEvent[];
  onTestPlay: (song: SongMeta, difficulty: Difficulty, notes: NoteEvent[], sections: SectionMarker[]) => void;
  onPublished: (song: SongMeta) => void;
}

type ToolMode = 'note' | 'sustain' | 'hopo' | 'star';

export const TabEditorView: React.FC<TabEditorViewProps> = ({
  user,
  initialSong,
  initialDifficulty,
  initialNotes,
  initialSections,
  initialBackingNotes,
  onTestPlay,
  onPublished,
}) => {
  const [title, setTitle] = useState(initialSong?.title || 'Novo Riff');
  const [artist, setArtist] = useState(initialSong?.artist || user?.displayName || 'RiffForge Creator');
  const [genre, setGenre] = useState(initialSong?.genre || 'Rock');
  const [bpm, setBpm] = useState(initialSong?.bpm || 120);
  const [difficulty, setDifficulty] = useState<Difficulty>(initialDifficulty);
  const [offsetMs, setOffsetMs] = useState(0);
  const [durationSec, setDurationSec] = useState(initialSong?.durationSec || 60);

  const [notes, setNotes] = useState<NoteEvent[]>(initialNotes);
  const [sections, setSections] = useState<SectionMarker[]>(
    initialSections.length ? initialSections : [{ name: 'Riff Principal', startMs: 0, endMs: 60000 }],
  );
  const [undoStack, setUndoStack] = useState<NoteEvent[][]>([]);
  const [redoStack, setRedoStack] = useState<NoteEvent[][]>([]);

  const [snapDiv, setSnapDiv] = useState<1 | 2 | 4>(2); // beats subdivision: 1=1/4, 2=1/8, 4=1/16
  const [zoomPxPerSec, setZoomPxPerSec] = useState(140);
  const [tool, setTool] = useState<ToolMode>('note');
  const [playing, setPlaying] = useState(false);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [metronomeOn, setMetronomeOn] = useState(true);
  const [statusMsg, setStatusMsg] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [newSectionName, setNewSectionName] = useState('');

  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Debounced auto-save draft to IndexedDB
  useEffect(() => {
    const t = window.setTimeout(() => {
      void saveEditorDraft('active-editor-draft', {
        title,
        artist,
        genre,
        bpm,
        difficulty,
        notes,
        sections,
      });
    }, 1200);
    return () => window.clearTimeout(t);
  }, [title, artist, genre, bpm, difficulty, notes, sections]);

  // Playhead sync loop
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const loop = () => {
      const now = sharedAudioEngine.getCurrentTimeMs();
      setPlayheadMs(now);
      if (now >= durationSec * 1000) {
        sharedAudioEngine.stop();
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, durationSec]);

  useEffect(() => {
    return () => {
      sharedAudioEngine.setMetronomeBpm(0);
      sharedAudioEngine.stop();
    };
  }, []);

  const commitNotes = (next: NoteEvent[]) => {
    setUndoStack((prev) => [...prev.slice(-24), notes]);
    setRedoStack([]);
    setNotes([...next].sort((a, b) => a.timeMs - b.timeMs || a.lane - b.lane));
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, notes]);
    setUndoStack((u) => u.slice(0, -1));
    setNotes(prev);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, notes]);
    setRedoStack((r) => r.slice(0, -1));
    setNotes(next);
  };

  const beatMs = 60000 / Math.max(40, bpm);
  const stepMs = beatMs / snapDiv;
  const totalMs = Math.max(10000, durationSec * 1000);
  const timelineWidth = Math.max(960, Math.ceil((totalMs / 1000) * zoomPxPerSec));

  const gridLines = useMemo(() => {
    const out: { timeMs: number; isMeasure: boolean; isBeat: boolean }[] = [];
    let i = 0;
    for (let t = 0; t <= totalMs; t += stepMs) {
      out.push({
        timeMs: t,
        isMeasure: i % (snapDiv * 4) === 0,
        isBeat: i % snapDiv === 0,
      });
      i += 1;
    }
    return out;
  }, [totalMs, stepMs, snapDiv]);

  const handleGridClick = (lane: 0 | 1 | 2 | 3 | 4, e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(0, e.clientX - rect.left);
    const rawMs = (relX / timelineWidth) * totalMs;
    const snappedMs = Math.round(rawMs / stepMs) * stepMs;

    const existingIdx = notes.findIndex(
      (n) => n.lane === lane && Math.abs(n.timeMs - snappedMs) <= stepMs * 0.48,
    );

    if (existingIdx >= 0) {
      const target = notes[existingIdx];
      if (tool === 'note') {
        commitNotes(notes.filter((_, i) => i !== existingIdx));
      } else if (tool === 'sustain') {
        const updated = [...notes];
        updated[existingIdx] = {
          ...target,
          durationMs: target.durationMs >= beatMs ? 0 : Math.round(beatMs * 1.5),
        };
        commitNotes(updated);
      } else if (tool === 'hopo') {
        const updated = [...notes];
        updated[existingIdx] = { ...target, isHopo: !target.isHopo };
        commitNotes(updated);
      } else if (tool === 'star') {
        const updated = [...notes];
        updated[existingIdx] = { ...target, isStarPower: !target.isStarPower };
        commitNotes(updated);
      }
      return;
    }

    const newNote: NoteEvent = {
      id: `ed-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timeMs: Math.round(snappedMs),
      lane,
      durationMs: tool === 'sustain' ? Math.round(beatMs * 1.5) : 0,
      isHopo: tool === 'hopo',
      isStarPower: tool === 'star',
    };
    commitNotes([...notes, newNote]);
    sharedAudioEngine.playLaneFeedback(lane);
  };

  const togglePlay = () => {
    if (playing) {
      sharedAudioEngine.pause();
      sharedAudioEngine.setMetronomeBpm(0);
      setPlaying(false);
    } else {
      sharedAudioEngine.setBackingNotes(initialBackingNotes);
      sharedAudioEngine.setMetronomeBpm(metronomeOn ? bpm : 0);
      sharedAudioEngine.start(playheadMs, 1);
      setPlaying(true);
    }
  };

  const stopPlay = () => {
    sharedAudioEngine.stop();
    sharedAudioEngine.setMetronomeBpm(0);
    setPlaying(false);
    setPlayheadMs(0);
  };

  const handleExportJson = () => {
    const payload = JSON.stringify({ title, artist, genre, bpm, durationSec, difficulty, offsetMs, notes, sections }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'chart'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Tablatura exportada em JSON.');
  };

  const handleImportJson = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed.title) setTitle(String(parsed.title));
      if (parsed.artist) setArtist(String(parsed.artist));
      if (parsed.genre) setGenre(String(parsed.genre));
      if (parsed.bpm) setBpm(Number(parsed.bpm));
      if (parsed.durationSec) setDurationSec(Number(parsed.durationSec));
      if (Array.isArray(parsed.notes)) commitNotes(parsed.notes as NoteEvent[]);
      if (Array.isArray(parsed.sections)) setSections(parsed.sections as SectionMarker[]);
      setStatusMsg('Tablatura importada com sucesso.');
    } catch {
      setStatusMsg('Arquivo JSON inválido.');
    }
  };

  const handlePublish = async () => {
    if (!user) {
      setStatusMsg('Entre com Google no Passe VIP para publicar na biblioteca na nuvem.');
      return;
    }
    if (notes.length === 0) {
      setStatusMsg('Adicione pelo menos uma nota antes de publicar.');
      return;
    }
    setPublishing(true);
    setStatusMsg('');
    try {
      const saved = await publishSongWithCharts({
        songId: initialSong && !initialSong.isBuiltIn && initialSong.ownerUid === user.uid ? initialSong.id : undefined,
        title,
        artist,
        genre,
        bpm,
        durationSec,
        source: 'community',
        charts: {
          [difficulty]: { notes, sections, audioSyncOffsetMs: offsetMs },
        },
      });
      setStatusMsg(`"${saved.title}" publicada na nuvem com ${notes.length} notas.`);
      onPublished(saved);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Erro ao publicar tablatura.');
    } finally {
      setPublishing(false);
    }
  };

  const handleAddSection = () => {
    const label = newSectionName.trim();
    if (!label) return;
    const nextSec: SectionMarker = {
      name: label.slice(0, 40),
      startMs: Math.round(playheadMs),
      endMs: Math.min(totalMs, Math.round(playheadMs + beatMs * 16)),
    };
    setSections((prev) => [...prev, nextSec].sort((a, b) => a.startMs - b.startMs));
    setNewSectionName('');
  };

  const handleTest = () => {
    stopPlay();
    const meta: SongMeta = {
      id: initialSong?.id || `editor-temp-${Date.now()}`,
      title,
      artist,
      genre,
      bpm,
      durationSec,
      difficulties: [difficulty],
      source: 'community',
      ownerUid: user?.uid || 'local',
      ownerName: artist,
      playCount: 0,
      searchTitle: `${title} ${artist}`.toLowerCase(),
    };
    onTestPlay(meta, difficulty, notes, sections);
  };

  return (
    <div className="max-w-[1380px] mx-auto px-6 pt-16 pb-24">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b-2 border-[#a88234]/45">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight text-amber-100 uppercase">Editor de Tablaturas</h1>
          <p className="mt-1 text-sm text-neutral-400">
            Clique nas faixas para inserir ou editar notas, sustains, HOPOs e seções de Star Power.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleTest}
            className="flex items-center gap-2 px-4 py-2 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-bold text-sm border border-[#7c5816] transition-colors cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            Testar na Pista
          </button>
          <button
            onClick={() => void handlePublish()}
            disabled={publishing}
            className="flex items-center gap-2 px-4 py-2 amp-tolex border border-amber-500/45 hover:border-amber-400 text-amber-300 text-sm font-medium transition-colors cursor-pointer disabled:opacity-50"
          >
            <CloudUpload className="w-4 h-4" />
            {publishing ? 'Salvando...' : 'Publicar na Nuvem'}
          </button>
          <button
            onClick={handleExportJson}
            className="flex items-center gap-1.5 px-3 py-2 amp-tolex border border-[#3d3320] text-xs text-neutral-200 hover:border-amber-400 hover:text-white cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar
          </button>
          <label className="flex items-center gap-1.5 px-3 py-2 amp-tolex border border-[#3d3320] text-xs text-neutral-200 hover:border-amber-400 hover:text-white cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            Importar
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportJson(f);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </div>

      {statusMsg && (
        <div className="mt-4 px-4 py-2.5 amp-lcd border border-amber-500/40 text-xs text-amber-200">
          {statusMsg}
        </div>
      )}

      {/* Metadata Strip */}
      <AmpPanel className="mt-6">
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 p-4">
          <div className="col-span-2">
            <label className="block text-[11px] uppercase tracking-wider text-amber-200/75 mb-1">Título</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-2.5 py-1.5 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] uppercase tracking-wider text-amber-200/75 mb-1">Artista</label>
            <input
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
              className="w-full px-2.5 py-1.5 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] uppercase tracking-wider text-amber-200/75 mb-1">Dificuldade</label>
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as Difficulty)}
              className="w-full px-2.5 py-1.5 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none"
            >
              {(['easy', 'medium', 'hard', 'expert'] as Difficulty[]).map((d) => (
                <option key={d} value={d}>{DIFFICULTY_LABELS[d]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] uppercase tracking-wider text-amber-200/75 mb-1">BPM</label>
            <input
              type="number"
              min={40}
              max={320}
              value={bpm}
              onChange={(e) => setBpm(Math.max(40, Math.min(320, Number(e.target.value) || 120)))}
              className="w-full px-2.5 py-1.5 text-sm font-mono-tabular amp-lcd border border-[#3d3320] text-amber-200 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] uppercase tracking-wider text-amber-200/75 mb-1">Duração (s)</label>
            <input
              type="number"
              min={10}
              max={600}
              value={durationSec}
              onChange={(e) => setDurationSec(Math.max(10, Math.min(600, Number(e.target.value) || 60)))}
              className="w-full px-2.5 py-1.5 text-sm font-mono-tabular amp-lcd border border-[#3d3320] text-amber-200 focus:border-amber-500 focus:outline-none"
            />
          </div>
        </div>
      </AmpPanel>

      {/* Editor Toolbar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 amp-tolex border border-[#3d3320] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <button
            onClick={togglePlay}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950 text-xs font-bold border border-[#7c5816] cursor-pointer"
          >
            {playing ? <Square className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
            {playing ? 'Pausar' : 'Tocar'}
          </button>
          <button
            onClick={stopPlay}
            className="px-2.5 py-1.5 amp-lcd border border-[#3d3320] text-xs text-neutral-300 hover:text-white cursor-pointer"
          >
            Início
          </button>
          <button
            onClick={() => setMetronomeOn((m) => !m)}
            className={`px-2.5 py-1.5 border text-xs cursor-pointer ${
              metronomeOn ? 'border-amber-500/60 text-amber-300 bg-amber-500/15' : 'border-[#3d3320] text-neutral-400 amp-lcd'
            }`}
          >
            Metrônomo
          </button>
          <span className="amp-lcd border border-[#3d3320] px-2.5 py-1 font-mono-tabular text-xs font-semibold text-amber-300 ml-1">
            {(playheadMs / 1000).toFixed(2)}s
          </span>
        </div>

        {/* Tools */}
        <div className="flex items-center gap-1 p-0.5 amp-lcd border border-[#3d3320]">
          {([
            { id: 'note', label: 'Nota' },
            { id: 'sustain', label: 'Sustain' },
            { id: 'hopo', label: 'HOPO' },
            { id: 'star', label: 'Star Power' },
          ] as { id: ToolMode; label: string }[]).map((t) => (
            <button
              key={t.id}
              onClick={() => setTool(t.id)}
              className={`px-2.5 py-1 text-xs transition-colors cursor-pointer ${
                tool === t.id ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950 font-bold' : 'text-neutral-400 hover:text-amber-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Grid Snap / Zoom / Undo */}
        <div className="flex items-center gap-2">
          <select
            value={snapDiv}
            onChange={(e) => setSnapDiv(Number(e.target.value) as 1 | 2 | 4)}
            className="px-2 py-1 text-xs amp-lcd border border-[#3d3320] text-amber-100"
          >
            <option value={1}>Grade 1/4</option>
            <option value={2}>Grade 1/8</option>
            <option value={4}>Grade 1/16</option>
          </select>
          <input
            type="range"
            min={80}
            max={260}
            value={zoomPxPerSec}
            onChange={(e) => setZoomPxPerSec(Number(e.target.value))}
            className="w-20 accent-amber-500"
            title="Zoom da timeline"
          />
          <button
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            className="p-1.5 text-neutral-300 hover:text-white disabled:opacity-30 cursor-pointer"
            title="Desfazer"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            className="p-1.5 text-neutral-300 hover:text-white disabled:opacity-30 cursor-pointer"
            title="Refazer"
          >
            <Redo2 className="w-4 h-4" />
          </button>
          <button
            onClick={() => commitNotes([])}
            className="p-1.5 text-red-400 hover:text-red-300 cursor-pointer"
            title="Limpar todas as notas"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 5-Lane Timeline Grid framed with ornamental preamp faceplate */}
      <div className="mt-4 amp-tolex amp-cabinet-shadow border border-[#3d3320] overflow-hidden">
        <div aria-hidden="true" className="h-[2px] w-full bg-gradient-to-r from-[#6e511c] via-[#e2be70] to-[#6e511c]" />
        <AmpFaceplateStrip
          title="Pré-Amp Timeline · 5 Trastes"
          subtitle={`${notes.length} notas`}
          compact
        />
        <div className="flex overflow-hidden">
          {/* Sticky Lane Labels */}
          <div className="w-28 shrink-0 bg-[#0d0e12] border-r border-[#3d3320]">
            <div className="h-8 border-b border-[#3d3320] px-3 flex items-center text-[11px] text-amber-300/80 font-mono-tabular">
              {notes.length} notas
            </div>
          {FRET_CONFIG.map((cfg) => (
            <div
              key={cfg.lane}
              className="h-12 border-b border-white/5 px-3 flex items-center justify-between text-xs"
            >
              <span className="font-medium" style={{ color: cfg.hex }}>{cfg.label}</span>
              <span className="font-mono-tabular text-neutral-500">{cfg.keyLabel}</span>
            </div>
          ))}
        </div>

        {/* Scrollable Grid Area */}
        <div ref={scrollRef} className="flex-1 overflow-x-auto relative bg-[#0B0C0F]">
          <div style={{ width: timelineWidth }} className="relative select-none">
            {/* Ruler / Sections */}
            <div className="h-8 border-b border-white/10 relative">
              {gridLines
                .filter((g) => g.isBeat)
                .map((g, i) => (
                  <div
                    key={i}
                    onClick={() => setPlayheadMs(g.timeMs)}
                    style={{ left: (g.timeMs / totalMs) * timelineWidth }}
                    className={`absolute top-0 bottom-0 border-l cursor-pointer ${
                      g.isMeasure ? 'border-white/25' : 'border-white/10'
                    }`}
                  >
                    {g.isMeasure && (
                      <span className="text-[10px] font-mono-tabular text-neutral-500 pl-1">
                        {(g.timeMs / 1000).toFixed(1)}s
                      </span>
                    )}
                  </div>
                ))}
            </div>

            {/* 5 Fret Rows */}
            {FRET_CONFIG.map((cfg) => (
              <div
                key={cfg.lane}
                onClick={(e) => handleGridClick(cfg.lane, e)}
                className="h-12 border-b border-white/5 relative cursor-crosshair hover:bg-white/[0.02]"
              >
                {gridLines.map((g, i) => (
                  <div
                    key={i}
                    style={{ left: (g.timeMs / totalMs) * timelineWidth }}
                    className={`absolute top-0 bottom-0 border-l pointer-events-none ${
                      g.isMeasure
                        ? 'border-white/15'
                        : g.isBeat
                          ? 'border-white/8'
                          : 'border-white/[0.03]'
                    }`}
                  />
                ))}

                {notes
                  .filter((n) => n.lane === cfg.lane)
                  .map((n) => {
                    const left = (n.timeMs / totalMs) * timelineWidth;
                    const tailW = Math.max(0, (n.durationMs / totalMs) * timelineWidth);
                    return (
                      <div key={n.id} style={{ left }} className="absolute top-1/2 -translate-y-1/2 pointer-events-none">
                        {tailW > 4 && (
                          <div
                            style={{ width: tailW, backgroundColor: n.isStarPower ? '#fbbf24' : cfg.hex }}
                            className="h-2 opacity-60 absolute left-2 top-1/2 -translate-y-1/2"
                          />
                        )}
                        <div
                          style={{
                            backgroundColor: n.isStarPower ? '#fbbf24' : cfg.hex,
                            boxShadow: n.isHopo ? '0 0 0 2px #fff' : 'none',
                          }}
                          className="w-5 h-5 rounded-full -translate-x-1/2 border-2 border-neutral-950 flex items-center justify-center"
                        >
                          {n.isStarPower && <Sparkles className="w-2.5 h-2.5 text-neutral-950" />}
                        </div>
                      </div>
                    );
                  })}
              </div>
            ))}

            {/* Playhead */}
            <div
              style={{ left: (playheadMs / totalMs) * timelineWidth }}
              className="absolute top-0 bottom-0 w-0.5 bg-amber-400 pointer-events-none"
            />
          </div>
        </div>
        </div>
      </div>

      {/* Sections & Offset Row */}
      <div className="mt-4 grid grid-cols-1 md:grid-cols-12 gap-4">
        <div className="md:col-span-8 amp-tolex border border-[#3d3320] p-4 flex flex-wrap items-center gap-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-amber-200/80">Seções:</span>
          {sections.map((s, i) => (
            <span key={i} className="text-xs text-neutral-300 font-mono-tabular">
              {s.name} ({Math.round(s.startMs / 1000)}s)
              {i < sections.length - 1 && <span aria-hidden="true" className="ml-2 text-neutral-600">·</span>}
            </span>
          ))}
          <div className="flex items-center gap-2 ml-auto">
            <input
              value={newSectionName}
              onChange={(e) => setNewSectionName(e.target.value)}
              placeholder="Nova seção no cursor"
              className="px-2.5 py-1 text-xs amp-lcd border border-[#3d3320] text-amber-50 w-44"
            />
            <button
              onClick={handleAddSection}
              className="flex items-center gap-1 px-2.5 py-1 amp-lcd border border-[#a88234]/45 hover:border-amber-400 text-xs text-amber-200 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              Adicionar
            </button>
          </div>
        </div>

        <div className="md:col-span-4 amp-tolex border border-[#3d3320] p-4 flex items-center justify-between">
          <label className="text-xs uppercase tracking-wider text-amber-200/80">Offset de áudio (ms)</label>
          <input
            type="number"
            step={10}
            value={offsetMs}
            onChange={(e) => setOffsetMs(Number(e.target.value) || 0)}
            className="w-24 px-2.5 py-1 text-xs font-mono-tabular amp-lcd border border-[#3d3320] text-amber-200 text-right"
          />
        </div>
      </div>
    </div>
  );
};
