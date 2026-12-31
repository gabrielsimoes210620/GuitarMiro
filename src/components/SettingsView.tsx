import React, { useCallback, useEffect, useState } from 'react';
import {
  Keyboard,
  Monitor,
  Volume2,
  VolumeX,
  RotateCcw,
  RefreshCw,
  Play,
  ShieldAlert,
  Info,
  Headphones,
  Unlock,
  ExternalLink,
  Copy,
  CheckCircle2,
} from 'lucide-react';
import { FRET_CONFIG } from '../types/game';
import {
  DEFAULT_SETTINGS,
  formatKeyCode,
  type GameSettings,
  type GraphicsQuality,
  type ResolutionScale,
} from '../lib/gameSettings';
import { sharedAudioEngine } from '../lib/audioEngine';
import { AmpPanel } from './AmpUI';
import { FretIcon, type FretColor } from './ConsoleChrome';

type SettingsTab = 'controls' | 'video' | 'audio';
type BindingTarget =
  | { kind: 'fret'; lane: 0 | 1 | 2 | 3 | 4 }
  | { kind: 'strumPrimary' }
  | { kind: 'strumAlt' }
  | { kind: 'starPower' };

interface SettingsViewProps {
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
  onCapturingKeyChange: (capturing: boolean) => void;
}

const FRET_COLORS: FretColor[] = ['green', 'red', 'yellow', 'blue', 'orange'];

interface AudioOutputDeviceOption {
  deviceId: string;
  label: string;
  hasRealLabel: boolean;
}

type MicPermissionState = 'granted' | 'prompt' | 'denied' | 'unknown';

interface AudioDiagnostics {
  inIframe: boolean;
  permissionState: MicPermissionState;
  policyAllowsMic: boolean | null;
  policyAllowsSpeaker: boolean | null;
  rawOutputCount: number;
  namedOutputCount: number;
  hasMissingLabels: boolean;
  lastErrorCode: string | null;
}

type MediaDevicesWithPicker = MediaDevices & {
  selectAudioOutput?: (options?: { deviceId?: string }) => Promise<MediaDeviceInfo>;
};

type DocumentWithPolicy = Document & {
  permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
  featurePolicy?: { allowsFeature?: (feature: string) => boolean };
};

function checkInIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function checkPolicyFeature(feature: string): boolean | null {
  try {
    const doc = document as DocumentWithPolicy;
    const fn = doc.permissionsPolicy?.allowsFeature ?? doc.featurePolicy?.allowsFeature;
    if (typeof fn === 'function') return Boolean(fn.call(doc.permissionsPolicy ?? doc.featurePolicy, feature));
    return null;
  } catch {
    return null;
  }
}

function getDomErrorName(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err && typeof (err as { name: unknown }).name === 'string') {
    return (err as { name: string }).name;
  }
  return 'UnknownError';
}

function formatSinkSwitchError(errorName: string | undefined, errorMessage: string | undefined, inIframe: boolean): string {
  switch (errorName) {
    case 'NotAllowedError':
    case 'SecurityError':
      return inIframe
        ? `A troca de saída foi bloqueada pelo preview em iframe (política speaker-selection). Clique em "Abrir em nova aba" para usar este dispositivo. (${errorName})`
        : `O navegador bloqueou a troca de saída de áudio (${errorName}). Verifique as permissões do site.`;
    case 'NotReadableError':
      return `O dispositivo está ocupado ou em modo exclusivo no sistema (ex.: ASIO/WASAPI). Feche outros apps de áudio ou desative o modo exclusivo (${errorName}).`;
    case 'AbortError':
      return `A troca de saída foi interrompida pelo navegador (${errorName}). Tente selecionar o dispositivo novamente.`;
    case 'NotFoundError':
      return `Este dispositivo não está mais conectado ou reconhecido pelo navegador (${errorName}).`;
    case 'InvalidStateError':
      return `O motor de áudio ainda estava inicializando (${errorName}). Clique em Testar Som e tente trocar novamente.`;
    case 'NotSupportedError':
      return `Este navegador não suporta redirecionar o áudio para esta saída (${errorName}).`;
    default: {
      const detail = errorMessage ? ` — ${errorMessage}` : '';
      return `Não foi possível ativar esta saída (${errorName || 'Erro desconhecido'}${detail}).`;
    }
  }
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onChange,
  onCapturingKeyChange,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('controls');
  const [binding, setBinding] = useState<BindingTarget | null>(null);
  const [notice, setNotice] = useState('');
  const [devices, setDevices] = useState<AudioOutputDeviceOption[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [unlockingLabels, setUnlockingLabels] = useState(false);
  const [pickingNative, setPickingNative] = useState(false);
  const [audioStatus, setAudioStatus] = useState('');
  const [diagnostics, setDiagnostics] = useState<AudioDiagnostics>(() => ({
    inIframe: checkInIframe(),
    permissionState: 'unknown',
    policyAllowsMic: checkPolicyFeature('microphone'),
    policyAllowsSpeaker: checkPolicyFeature('speaker-selection'),
    rawOutputCount: 0,
    namedOutputCount: 0,
    hasMissingLabels: false,
    lastErrorCode: null,
  }));
  const supportsSinkId = sharedAudioEngine.supportsOutputSelection();
  const supportsNativePicker = sharedAudioEngine.supportsNativeOutputPicker();

  useEffect(() => {
    onCapturingKeyChange(Boolean(binding));
    return () => onCapturingKeyChange(false);
  }, [binding, onCapturingKeyChange]);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? '' : curr));
    }, 2800);
  }, []);

  // Key capture listener when remapping a control
  useEffect(() => {
    if (!binding) return;

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.code === 'Escape') {
        setBinding(null);
        return;
      }

      const code = e.code;
      const nextFrets = [...settings.controls.frets] as [string, string, string, string, string];
      let { strumPrimary, strumAlt, starPower } = settings.controls;

      // Clear duplicate if another action already uses this key
      const clearIfDup = (current: string, fallback: string) => (current === code ? fallback : current);

      if (binding.kind === 'fret') {
        const old = nextFrets[binding.lane];
        for (let i = 0; i < 5; i += 1) {
          if (i !== binding.lane && nextFrets[i] === code) {
            nextFrets[i] = old;
          }
        }
        strumPrimary = clearIfDup(strumPrimary, old);
        strumAlt = clearIfDup(strumAlt, old);
        starPower = clearIfDup(starPower, old);
        nextFrets[binding.lane] = code;
      } else if (binding.kind === 'strumPrimary') {
        const old = strumPrimary;
        for (let i = 0; i < 5; i += 1) if (nextFrets[i] === code) nextFrets[i] = old;
        if (strumAlt === code) strumAlt = old;
        if (starPower === code) starPower = old;
        strumPrimary = code;
      } else if (binding.kind === 'strumAlt') {
        const old = strumAlt;
        for (let i = 0; i < 5; i += 1) if (nextFrets[i] === code) nextFrets[i] = old;
        if (strumPrimary === code) strumPrimary = old;
        if (starPower === code) starPower = old;
        strumAlt = code;
      } else if (binding.kind === 'starPower') {
        const old = starPower;
        for (let i = 0; i < 5; i += 1) if (nextFrets[i] === code) nextFrets[i] = old;
        if (strumPrimary === code) strumPrimary = old;
        if (strumAlt === code) strumAlt = old;
        starPower = code;
      }

      onChange({
        ...settings,
        controls: {
          ...settings.controls,
          frets: nextFrets,
          strumPrimary,
          strumAlt,
          starPower,
        },
      });
      setBinding(null);
      showNotice(`Tecla definida: ${formatKeyCode(code)}`);
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [binding, settings, onChange, showNotice]);

  // Enumerate real browser audio outputs + environment diagnostics
  const refreshAudioDevices = useCallback(async () => {
    const inIframe = checkInIframe();
    const policyAllowsMic = checkPolicyFeature('microphone');
    const policyAllowsSpeaker = checkPolicyFeature('speaker-selection');

    let permissionState: MicPermissionState = 'unknown';
    try {
      if (navigator.permissions && typeof navigator.permissions.query === 'function') {
        const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        permissionState = status.state as MicPermissionState;
      }
    } catch {
      permissionState = 'unknown';
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
      setDevices([{ deviceId: 'default', label: 'Saída padrão do sistema', hasRealLabel: false }]);
      setDiagnostics({
        inIframe,
        permissionState,
        policyAllowsMic,
        policyAllowsSpeaker,
        rawOutputCount: 0,
        namedOutputCount: 0,
        hasMissingLabels: true,
        lastErrorCode: 'MediaDevicesUnavailable',
      });
      return;
    }

    setLoadingDevices(true);
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const outputs = list.filter((d) => d.kind === 'audiooutput');
      let missingLabel = false;
      let namedCount = 0;

      const mapped: AudioOutputDeviceOption[] = outputs.map((d, idx) => {
        const trimmedLabel = d.label?.trim() || '';
        const hasRealLabel = Boolean(trimmedLabel);
        if (hasRealLabel) namedCount += 1;
        else missingLabel = true;
        return {
          deviceId: d.deviceId || (idx === 0 ? 'default' : `output-${idx}`),
          label: hasRealLabel
            ? trimmedLabel
            : d.deviceId === 'default' || d.deviceId === ''
              ? 'Saída padrão do sistema'
              : `Dispositivo de áudio ${idx + 1} (nome oculto pelo navegador)`,
          hasRealLabel,
        };
      });

      // Deduplicate by deviceId while keeping the entry with the best label
      const byId = new Map<string, AudioOutputDeviceOption>();
      for (const item of mapped) {
        const existing = byId.get(item.deviceId);
        if (!existing || (!existing.hasRealLabel && item.hasRealLabel)) {
          byId.set(item.deviceId, item);
        }
      }
      const uniqueDevices = Array.from(byId.values());

      // Keep saved device visible even when browser hides labels/devices until unlocked
      if (
        settings.audio.outputDeviceId &&
        settings.audio.outputDeviceId !== 'default' &&
        !uniqueDevices.some((d) => d.deviceId === settings.audio.outputDeviceId)
      ) {
        uniqueDevices.push({
          deviceId: settings.audio.outputDeviceId,
          label: `${settings.audio.outputDeviceLabel || 'Dispositivo salvo'} (aguardando confirmação)`,
          hasRealLabel: Boolean(settings.audio.outputDeviceLabel),
        });
      }

      if (!uniqueDevices.some((d) => d.deviceId === 'default')) {
        uniqueDevices.unshift({
          deviceId: 'default',
          label: 'Saída padrão do sistema',
          hasRealLabel: false,
        });
      }

      // If browser returned empty list or only 'default' without a real label, treat as hidden
      const nonDefaultOutputs = outputs.filter((d) => d.deviceId && d.deviceId !== 'default');
      const labelsHidden = outputs.length === 0 || missingLabel || nonDefaultOutputs.length === 0;

      setDevices(uniqueDevices);
      setDiagnostics({
        inIframe,
        permissionState,
        policyAllowsMic,
        policyAllowsSpeaker,
        rawOutputCount: outputs.length,
        namedOutputCount: namedCount,
        hasMissingLabels: labelsHidden,
        lastErrorCode: null,
      });
    } catch (err) {
      const errName = getDomErrorName(err);
      setDiagnostics({
        inIframe,
        permissionState,
        policyAllowsMic,
        policyAllowsSpeaker,
        rawOutputCount: 0,
        namedOutputCount: 0,
        hasMissingLabels: true,
        lastErrorCode: errName,
      });
      setAudioStatus('Não foi possível listar as saídas de áudio do navegador.');
    } finally {
      setLoadingDevices(false);
    }
  }, [settings.audio.outputDeviceId, settings.audio.outputDeviceLabel]);

  useEffect(() => {
    void refreshAudioDevices();
    const md = navigator.mediaDevices;
    if (md && typeof md.addEventListener === 'function') {
      const handler = () => void refreshAudioDevices();
      md.addEventListener('devicechange', handler);
      return () => md.removeEventListener('devicechange', handler);
    }
    return undefined;
  }, [refreshAudioDevices]);

  // Refresh devices whenever entering the Audio tab
  useEffect(() => {
    if (activeTab === 'audio') {
      void refreshAudioDevices();
    }
  }, [activeTab, refreshAudioDevices]);

  const handleNativePickOutput = async () => {
    const md = navigator.mediaDevices as MediaDevicesWithPicker | undefined;
    if (!md || typeof md.selectAudioOutput !== 'function') return;
    setAudioStatus('');
    setPickingNative(true);
    try {
      const picked = await md.selectAudioOutput();
      const pickedId = picked.deviceId || 'default';
      const pickedLabel = picked.label?.trim() || (pickedId === 'default' ? 'Saída padrão do sistema' : 'Dispositivo selecionado');
      const result = await sharedAudioEngine.setOutputDevice(pickedId);
      if (!result.supported) {
        setAudioStatus('Este navegador não suporta troca de saída de áudio (setSinkId).');
        return;
      }
      if (!result.applied) {
        setDiagnostics((prev) => ({ ...prev, lastErrorCode: result.errorName || 'UnknownError' }));
        setAudioStatus(formatSinkSwitchError(result.errorName, result.errorMessage, diagnostics.inIframe));
        return;
      }
      setDiagnostics((prev) => ({ ...prev, lastErrorCode: null }));
      onChange({
        ...settings,
        audio: {
          ...settings.audio,
          outputDeviceId: pickedId,
          outputDeviceLabel: pickedLabel,
        },
      });
      await refreshAudioDevices();
      showNotice(`Saída definida: ${pickedLabel}`);
    } catch (err) {
      const errName = getDomErrorName(err);
      if (errName === 'AbortError') {
        // User canceled picker — stay quiet
        return;
      }
      setDiagnostics((prev) => ({ ...prev, lastErrorCode: errName }));
      if (errName === 'SecurityError' || errName === 'NotAllowedError') {
        setAudioStatus(
          diagnostics.inIframe
            ? 'O preview incorporado (iframe) bloqueou o seletor nativo de áudio. Clique em "Abrir em nova aba" para escolher seus fones ou caixas pelo nome.'
            : 'O navegador bloqueou o seletor de saída de áudio. Verifique as permissões do site ou use o botão para liberar a lista.'
        );
      } else if (errName === 'NotFoundError') {
        setAudioStatus('Nenhum dispositivo de saída de áudio adicional foi encontrado no sistema.');
      } else {
        setAudioStatus('Não foi possível abrir o seletor nativo de áudio neste navegador.');
      }
    } finally {
      setPickingNative(false);
    }
  };

  const handleUnlockLabels = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setAudioStatus('Este navegador não suporta liberação de nomes de dispositivos.');
      return;
    }
    setAudioStatus('');
    setUnlockingLabels(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) track.stop();
      await refreshAudioDevices();
      showNotice('Lista liberada com os nomes reais dos dispositivos.');
    } catch (err) {
      const errName = getDomErrorName(err);
      setDiagnostics((prev) => ({ ...prev, lastErrorCode: errName }));
      if (errName === 'NotAllowedError' || errName === 'SecurityError') {
        setAudioStatus(
          diagnostics.inIframe
            ? 'A permissão foi bloqueada pelo preview em iframe ou pelo navegador. Abra o jogo em nova aba para ver todos os dispositivos com nome real.'
            : 'Permissão negada no navegador. Clique no ícone de cadeado na barra de endereço, permita o acesso de áudio e clique em Atualizar lista.'
        );
      } else if (errName === 'NotFoundError') {
        setAudioStatus('Nenhum dispositivo de áudio foi localizado pelo navegador para liberar os nomes.');
      } else {
        setAudioStatus('Não foi possível liberar os nomes dos dispositivos neste ambiente.');
      }
    } finally {
      setUnlockingLabels(false);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showNotice('Link do jogo copiado para a área de transferência.');
    } catch {
      setAudioStatus('Não foi possível copiar o link automaticamente. Use o botão "Abrir em nova aba".');
    }
  };

  const handleSelectOutput = async (deviceId: string) => {
    setAudioStatus('');
    const matchedLabel =
      devices.find((d) => d.deviceId === deviceId)?.label ||
      (deviceId === 'default' ? 'Saída padrão do sistema' : 'Dispositivo selecionado');
    const cleanLabel = matchedLabel.replace(/\s*\(aguardando confirmação\)$/i, '').replace(/\s*\(nome oculto pelo navegador\)$/i, '');

    const result = await sharedAudioEngine.setOutputDevice(deviceId);
    if (!result.supported) {
      setAudioStatus('Este navegador não suporta troca de saída de áudio. Use Chrome ou Edge para direcionar fones/caixas.');
      return;
    }
    if (!result.applied) {
      setDiagnostics((prev) => ({ ...prev, lastErrorCode: result.errorName || 'UnknownError' }));
      if (result.errorName === 'NotFoundError') {
        onChange({
          ...settings,
          audio: {
            ...settings.audio,
            outputDeviceId: 'default',
            outputDeviceLabel: 'Saída padrão do sistema',
          },
        });
      }
      setAudioStatus(formatSinkSwitchError(result.errorName, result.errorMessage, diagnostics.inIframe));
      return;
    }
    setDiagnostics((prev) => ({ ...prev, lastErrorCode: null }));
    onChange({
      ...settings,
      audio: {
        ...settings.audio,
        outputDeviceId: deviceId,
        outputDeviceLabel: cleanLabel,
      },
    });
    showNotice(
      result.route === 'element'
        ? `Saída alterada (modo compatibilidade): ${cleanLabel}`
        : `Saída alterada: ${cleanLabel}`
    );
  };

  const handleTestSound = () => {
    sharedAudioEngine.setMuted(false);
    sharedAudioEngine.setVolume(Math.max(0.25, settings.audio.masterVolume));
    sharedAudioEngine.playTestRiff();
    if (settings.audio.muted) {
      // Restore mute state right after test chord ends
      window.setTimeout(() => sharedAudioEngine.setMuted(true), 1150);
    }
    showNotice('Reproduzindo acorde de teste na saída atual...');
  };

  const handleResetControls = () => {
    setBinding(null);
    onChange({
      ...settings,
      controls: { ...DEFAULT_SETTINGS.controls },
    });
    showNotice('Controles restaurados para o padrão.');
  };

  const isBinding = (target: BindingTarget): boolean => {
    if (!binding || binding.kind !== target.kind) return false;
    if (binding.kind === 'fret' && target.kind === 'fret') return binding.lane === target.lane;
    return true;
  };

  const qualityOptions: Array<{ id: GraphicsQuality; title: string; desc: string }> = [
    { id: 'low', title: 'Baixa', desc: 'Sem bloom e sem sombras. Máximo FPS.' },
    { id: 'medium', title: 'Média', desc: 'Bloom suave sem sombras pesadas.' },
    { id: 'high', title: 'Alta', desc: 'Palco completo, bloom e sombras suaves.' },
  ];

  const resolutionOptions: Array<{ id: ResolutionScale; title: string; desc: string }> = [
    { id: '0.75', title: '0.75x', desc: 'Econômica' },
    { id: '1.0', title: '1.0x', desc: 'Padrão' },
    { id: 'native', title: 'Nativa', desc: 'Até 2x HiDPI' },
  ];

  return (
    <div className="max-w-[1100px] mx-auto px-6 pt-16 pb-24">
      <div className="pb-6 border-b-2 border-[#a88234]/45 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight text-amber-100 uppercase">
            Configurações
          </h1>
          <p className="mt-1 text-sm text-neutral-400">
            Personalize suas teclas, qualidade gráfica da Arena 3D e dispositivo real de saída de áudio.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 amp-tolex border border-[#a88234]/50 self-start">
          <button
            type="button"
            onClick={() => {
              setBinding(null);
              setActiveTab('controls');
            }}
            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-display font-bold uppercase tracking-wider cursor-pointer transition-colors ${
              activeTab === 'controls'
                ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950'
                : 'text-neutral-300 hover:text-amber-100'
            }`}
          >
            <Keyboard className="w-4 h-4" />
            Controles
          </button>
          <button
            type="button"
            onClick={() => {
              setBinding(null);
              setActiveTab('video');
            }}
            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-display font-bold uppercase tracking-wider cursor-pointer transition-colors ${
              activeTab === 'video'
                ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950'
                : 'text-neutral-300 hover:text-amber-100'
            }`}
          >
            <Monitor className="w-4 h-4" />
            Vídeo
          </button>
          <button
            type="button"
            onClick={() => {
              setBinding(null);
              setActiveTab('audio');
            }}
            className={`flex items-center gap-1.5 px-4 py-2 text-xs font-display font-bold uppercase tracking-wider cursor-pointer transition-colors ${
              activeTab === 'audio'
                ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950'
                : 'text-neutral-300 hover:text-amber-100'
            }`}
          >
            <Volume2 className="w-4 h-4" />
            Áudio
          </button>
        </div>
      </div>

      {notice && (
        <div className="mt-5 px-4 py-2.5 amp-lcd border border-amber-500/50 text-xs text-amber-200">
          {notice}
        </div>
      )}

      <div className="mt-7">
        {/* CONTROLS TAB */}
        {activeTab === 'controls' && (
          <AmpPanel title="Mapeamento de Controles" subtitle="Salvo localmente" showKnobs compactHeader>
            <div className="p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#3d3320]">
                <p className="text-xs text-neutral-300">
                  Clique em uma tecla abaixo e pressione a nova tecla desejada. Pressione{' '}
                  <span className="text-amber-300 font-mono-tabular">Esc</span> para cancelar.
                </p>
                <button
                  type="button"
                  onClick={handleResetControls}
                  className="flex items-center gap-1.5 px-3 py-1.5 amp-lcd border border-[#3d3320] hover:border-amber-400 text-xs text-neutral-200 hover:text-amber-200 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restaurar padrão
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {FRET_CONFIG.map((f) => {
                  const active = isBinding({ kind: 'fret', lane: f.lane });
                  return (
                    <button
                      key={f.lane}
                      type="button"
                      onClick={() => setBinding(active ? null : { kind: 'fret', lane: f.lane })}
                      className={`p-4 amp-lcd border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-amber-400 shadow-[0_0_16px_rgba(245,158,11,0.28)]'
                          : 'border-[#3d3320] hover:border-amber-500/60'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <FretIcon color={FRET_COLORS[f.lane]} size="sm" />
                        <span className="text-xs uppercase tracking-wider text-neutral-300 font-semibold">
                          {f.label}
                        </span>
                      </div>
                      <div className="mt-3 font-display text-2xl font-bold text-amber-200 truncate">
                        {active ? 'Pressione...' : formatKeyCode(settings.controls.frets[f.lane])}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setBinding(isBinding({ kind: 'strumPrimary' }) ? null : { kind: 'strumPrimary' })}
                  className={`p-4 amp-lcd border text-left cursor-pointer ${
                    isBinding({ kind: 'strumPrimary' })
                      ? 'border-amber-400 shadow-[0_0_16px_rgba(245,158,11,0.28)]'
                      : 'border-[#3d3320] hover:border-amber-500/60'
                  }`}
                >
                  <div className="text-[11px] uppercase tracking-wider text-neutral-400">Palhetada Principal</div>
                  <div className="mt-1.5 font-display text-2xl font-bold text-amber-200">
                    {isBinding({ kind: 'strumPrimary' }) ? 'Pressione...' : formatKeyCode(settings.controls.strumPrimary)}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setBinding(isBinding({ kind: 'strumAlt' }) ? null : { kind: 'strumAlt' })}
                  className={`p-4 amp-lcd border text-left cursor-pointer ${
                    isBinding({ kind: 'strumAlt' })
                      ? 'border-amber-400 shadow-[0_0_16px_rgba(245,158,11,0.28)]'
                      : 'border-[#3d3320] hover:border-amber-500/60'
                  }`}
                >
                  <div className="text-[11px] uppercase tracking-wider text-neutral-400">Palhetada Alternativa</div>
                  <div className="mt-1.5 font-display text-2xl font-bold text-amber-200">
                    {isBinding({ kind: 'strumAlt' }) ? 'Pressione...' : formatKeyCode(settings.controls.strumAlt)}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setBinding(isBinding({ kind: 'starPower' }) ? null : { kind: 'starPower' })}
                  className={`p-4 amp-lcd border text-left cursor-pointer ${
                    isBinding({ kind: 'starPower' })
                      ? 'border-sky-400 shadow-[0_0_16px_rgba(56,189,248,0.28)]'
                      : 'border-[#3d3320] hover:border-sky-400/60'
                  }`}
                >
                  <div className="text-[11px] uppercase tracking-wider text-sky-300/80">Star Power</div>
                  <div className="mt-1.5 font-display text-2xl font-bold text-sky-200">
                    {isBinding({ kind: 'starPower' }) ? 'Pressione...' : formatKeyCode(settings.controls.starPower)}
                  </div>
                </button>
              </div>

              <div className="pt-4 border-t border-[#3d3320] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-amber-100">Modo de palhetada padrão</div>
                  <div className="text-xs text-neutral-400 mt-0.5">
                    Em Tap Direto basta apertar o traste; em Palhetada é preciso pressionar traste + palhetada.
                  </div>
                </div>
                <div className="flex items-center gap-1 p-1 bg-black/50 border border-[#3d3320]">
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...settings,
                        controls: { ...settings.controls, defaultStrumMode: false },
                      })
                    }
                    className={`px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
                      !settings.controls.defaultStrumMode
                        ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950'
                        : 'text-neutral-300 hover:text-white'
                    }`}
                  >
                    Tap Direto
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...settings,
                        controls: { ...settings.controls, defaultStrumMode: true },
                      })
                    }
                    className={`px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
                      settings.controls.defaultStrumMode
                        ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950'
                        : 'text-neutral-300 hover:text-white'
                    }`}
                  >
                    Palhetada
                  </button>
                </div>
              </div>
            </div>
          </AmpPanel>
        )}

        {/* VIDEO TAB */}
        {activeTab === 'video' && (
          <AmpPanel title="Vídeo & Desempenho 3D" subtitle="Aplicado na Arena" showKnobs compactHeader>
            <div className="p-6 space-y-6">
              <div>
                <div className="text-xs uppercase tracking-wider text-amber-300/80 font-semibold mb-2.5">
                  Qualidade Gráfica 3D
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {qualityOptions.map((opt) => {
                    const active = settings.video.quality === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          onChange({
                            ...settings,
                            video: { ...settings.video, quality: opt.id },
                          })
                        }
                        className={`p-4 amp-lcd border text-left cursor-pointer transition-colors ${
                          active
                            ? 'border-amber-400 shadow-[0_0_14px_rgba(245,158,11,0.2)]'
                            : 'border-[#3d3320] hover:border-amber-500/50'
                        }`}
                      >
                        <div className={`font-display text-2xl font-bold uppercase ${active ? 'text-amber-300' : 'text-neutral-200'}`}>
                          {opt.title}
                        </div>
                        <div className="text-xs text-neutral-400 mt-1">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-4 border-t border-[#3d3320] grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <div className="text-xs uppercase tracking-wider text-amber-300/80 font-semibold mb-2.5">
                    Escala de Resolução
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {resolutionOptions.map((opt) => {
                      const active = settings.video.resolutionScale === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            onChange({
                              ...settings,
                              video: { ...settings.video, resolutionScale: opt.id },
                            })
                          }
                          className={`p-3 amp-lcd border text-center cursor-pointer ${
                            active
                              ? 'border-amber-400 text-amber-200'
                              : 'border-[#3d3320] text-neutral-300 hover:border-amber-500/50'
                          }`}
                        >
                          <div className="font-mono-tabular text-sm font-bold">{opt.title}</div>
                          <div className="text-[10px] text-neutral-400 mt-0.5">{opt.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2.5">
                    <span className="text-xs uppercase tracking-wider text-amber-300/80 font-semibold">
                      Velocidade Padrão das Notas
                    </span>
                    <span className="font-mono-tabular text-sm font-bold text-amber-300">
                      {settings.video.defaultNoteSpeed.toFixed(1)}x
                    </span>
                  </div>
                  <div className="amp-lcd border border-[#3d3320] px-4 py-4">
                    <input
                      type="range"
                      min={0.7}
                      max={1.6}
                      step={0.1}
                      value={settings.video.defaultNoteSpeed}
                      onChange={(e) =>
                        onChange({
                          ...settings,
                          video: { ...settings.video, defaultNoteSpeed: Number(e.target.value) },
                        })
                      }
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                    <div className="mt-1 flex justify-between text-[10px] text-neutral-500 font-mono-tabular">
                      <span>0.7x (Calma)</span>
                      <span>1.0x</span>
                      <span>1.6x (Rápida)</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-[#3d3320] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-amber-100">Contador de FPS na Arena</div>
                  <div className="text-xs text-neutral-400 mt-0.5">
                    Exibe um visor LCD discreto com a taxa real de quadros por segundo durante a música.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...settings,
                      video: { ...settings.video, showFps: !settings.video.showFps },
                    })
                  }
                  className={`px-4 py-2 text-xs font-display font-bold uppercase tracking-wider border cursor-pointer ${
                    settings.video.showFps
                      ? 'bg-gradient-to-b from-[#f0c869] to-[#c48d28] text-neutral-950 border-[#7c5816]'
                      : 'amp-lcd border-[#3d3320] text-neutral-300 hover:border-amber-500/50'
                  }`}
                >
                  {settings.video.showFps ? 'Ativado' : 'Desativado'}
                </button>
              </div>
            </div>
          </AmpPanel>
        )}

        {/* AUDIO TAB */}
        {activeTab === 'audio' && (
          <AmpPanel title="Saída de Áudio & Volume" subtitle="Roteamento Real" showKnobs compactHeader>
            <div className="p-6 space-y-6">
              {!supportsSinkId && (
                <div className="px-4 py-3 bg-amber-950/40 border border-amber-500/45 text-xs text-amber-200 flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    Este navegador não oferece suporte à seleção direta de saída de áudio (setSinkId). Para escolher
                    um fone ou caixa específica, use Chrome ou Edge atualizado — ou ajuste a saída padrão do sistema.
                  </span>
                </div>
              )}

              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="text-xs uppercase tracking-wider text-amber-300/80 font-semibold block">
                      Dispositivo de Saída de Áudio
                    </label>
                    <p className="text-[11px] text-neutral-400 mt-0.5">
                      {diagnostics.namedOutputCount > 0
                        ? `${diagnostics.rawOutputCount} saída(s) detectada(s) • ${diagnostics.namedOutputCount} com nome real`
                        : 'Lista restrita pelo navegador — use uma das opções abaixo para exibir seus fones e caixas'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void refreshAudioDevices()}
                    disabled={loadingDevices}
                    className="flex items-center gap-1.5 px-3 py-1.5 amp-lcd border border-[#3d3320] hover:border-amber-400 text-[11px] text-neutral-200 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingDevices ? 'animate-spin' : ''}`} />
                    Atualizar lista
                  </button>
                </div>

                {/* Active output readout with saved friendly name */}
                <div className="px-4 py-3 amp-lcd border border-[#3d3320] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Headphones className="w-4 h-4 text-amber-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase tracking-wider text-neutral-400">Saída ativa no jogo</div>
                      <div className="text-sm font-semibold text-amber-100 truncate">
                        {settings.audio.outputDeviceLabel || 'Saída padrão do sistema'}
                      </div>
                    </div>
                  </div>
                  {diagnostics.namedOutputCount > 0 && !diagnostics.hasMissingLabels && (
                    <span className="flex items-center gap-1 text-[11px] text-emerald-300">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Nomes reais liberados
                    </span>
                  )}
                </div>

                {/* Unlock & native picker action bar (shown whenever names/devices are hidden) */}
                {(diagnostics.hasMissingLabels || diagnostics.rawOutputCount <= 1) && (
                  <div className="p-4 amp-lcd border border-amber-500/40 space-y-3">
                    <div className="text-xs text-amber-100">
                      Por privacidade, o navegador oculta seus fones e caixas de som até que você escolha uma saída ou
                      autorize a leitura dos nomes reais. Nenhum áudio é gravado.
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      {supportsNativePicker && (
                        <button
                          type="button"
                          onClick={() => void handleNativePickOutput()}
                          disabled={pickingNative || !supportsSinkId}
                          className="flex items-center gap-2 px-4 py-2 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-display text-xs font-bold uppercase tracking-wider border border-[#7c5816] cursor-pointer disabled:opacity-50"
                        >
                          <Headphones className="w-4 h-4" />
                          {pickingNative ? 'Abrindo seletor...' : 'Escolher pelo seletor do navegador'}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleUnlockLabels()}
                        disabled={unlockingLabels}
                        className="flex items-center gap-2 px-4 py-2 bg-black/55 hover:bg-black/75 text-amber-200 border border-amber-500/60 hover:border-amber-400 font-display text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-50"
                      >
                        <Unlock className="w-4 h-4" />
                        {unlockingLabels ? 'Liberando...' : 'Liberar lista com nomes reais'}
                      </button>
                    </div>
                  </div>
                )}

                <select
                  value={
                    devices.some((d) => d.deviceId === settings.audio.outputDeviceId)
                      ? settings.audio.outputDeviceId
                      : 'default'
                  }
                  disabled={!supportsSinkId}
                  onChange={(e) => void handleSelectOutput(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm amp-lcd border border-[#3d3320] text-amber-50 focus:border-amber-500 focus:outline-none disabled:opacity-60"
                >
                  {devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))}
                </select>

                {/* Clear diagnostic banner when blocked by iframe/permissions */}
                {(diagnostics.inIframe ||
                  diagnostics.permissionState === 'denied' ||
                  diagnostics.policyAllowsMic === false ||
                  diagnostics.policyAllowsSpeaker === false ||
                  diagnostics.lastErrorCode !== null) && (
                  <div className="p-4 bg-amber-950/35 border border-amber-500/45 text-xs text-amber-100 space-y-2.5 overflow-hidden">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div className="space-y-1 min-w-0 flex-1 break-words">
                        <div className="font-semibold text-amber-200">Diagnóstico de detecção</div>
                        {diagnostics.inIframe && (
                          <p className="text-amber-100/90 leading-relaxed">
                            {diagnostics.namedOutputCount > 0 && !diagnostics.hasMissingLabels
                              ? 'Os nomes reais foram carregados, mas este frame incorporado (preview) pode restringir a troca para outra saída. Se falhar ao trocar, abra o jogo em uma nova aba.'
                              : 'Este jogo está sendo exibido dentro de um frame incorporado (preview). Muitos navegadores bloqueiam a lista ou a troca de fones/caixas dentro de iframes — abrir o jogo em uma nova aba resolve isso.'}
                          </p>
                        )}
                        {diagnostics.permissionState === 'denied' && (
                          <p className="text-red-200 leading-relaxed">
                            A permissão de áudio está negada neste navegador. Libere no ícone de cadeado ao lado do
                            endereço e clique em Atualizar lista.
                          </p>
                        )}
                        {(diagnostics.policyAllowsMic === false || diagnostics.policyAllowsSpeaker === false) && (
                          <p className="text-amber-200/90 leading-relaxed">
                            A política de permissões atual restringe{' '}
                            {[
                              diagnostics.policyAllowsMic === false ? 'leitura de dispositivos (microphone)' : '',
                              diagnostics.policyAllowsSpeaker === false ? 'seleção de alto-falantes (speaker-selection)' : '',
                            ]
                              .filter(Boolean)
                              .join(' e ')}
                            .
                          </p>
                        )}
                        <p className="text-[11px] text-neutral-300 font-mono-tabular break-words">
                          API setSinkId: {supportsSinkId ? 'sim' : 'não'} • Seletor nativo:{' '}
                          {supportsNativePicker ? 'sim' : 'não'} • Permissão: {diagnostics.permissionState}
                          {diagnostics.lastErrorCode ? ` • Erro: ${diagnostics.lastErrorCode}` : ''}
                        </p>
                      </div>
                    </div>

                    {diagnostics.inIframe && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 pl-6">
                        <a
                          href={typeof window !== 'undefined' ? window.location.href : '#'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-display text-[11px] font-bold uppercase tracking-wider border border-[#7c5816]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Abrir em nova aba
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleCopyUrl()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 amp-lcd border border-[#3d3320] hover:border-amber-400 text-[11px] text-neutral-200 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Copiar link
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {audioStatus && (
                  <div className="px-3.5 py-2.5 bg-red-950/45 border border-red-500/40 text-xs text-red-200">
                    {audioStatus}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-[#3d3320] grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
                <div className="md:col-span-8">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs uppercase tracking-wider text-amber-300/80 font-semibold">
                      Volume Geral do Jogo
                    </span>
                    <span className="font-mono-tabular text-sm font-bold text-amber-300">
                      {settings.audio.muted ? 'Mudo' : `${Math.round(settings.audio.masterVolume * 100)}%`}
                    </span>
                  </div>
                  <div className="amp-lcd border border-[#3d3320] px-4 py-3 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        const nextMuted = !settings.audio.muted;
                        sharedAudioEngine.setMuted(nextMuted);
                        onChange({
                          ...settings,
                          audio: { ...settings.audio, muted: nextMuted },
                        });
                      }}
                      className="text-amber-300 hover:text-amber-100 cursor-pointer shrink-0"
                      title={settings.audio.muted ? 'Ativar som' : 'Silenciar'}
                    >
                      {settings.audio.muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={settings.audio.masterVolume}
                      onChange={(e) => {
                        const vol = Number(e.target.value);
                        sharedAudioEngine.setVolume(vol);
                        if (vol > 0 && settings.audio.muted) sharedAudioEngine.setMuted(false);
                        onChange({
                          ...settings,
                          audio: { ...settings.audio, masterVolume: vol, muted: vol === 0 ? true : false },
                        });
                      }}
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>
                </div>

                <div className="md:col-span-4 md:pt-6">
                  <button
                    type="button"
                    onClick={handleTestSound}
                    className="w-full flex items-center justify-center gap-2 px-5 py-3 bg-gradient-to-b from-[#f0c869] to-[#c48d28] hover:from-[#f6d686] hover:to-[#d49c32] text-neutral-950 font-display text-sm font-bold uppercase tracking-wider border border-[#7c5816] cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    Testar Som
                  </button>
                </div>
              </div>

              <div className="px-4 py-3 amp-lcd border border-[#3d3320] text-xs text-neutral-300 flex items-start gap-2.5">
                <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                <span>
                  A saída selecionada controla todo o áudio do jogo (MP3/OGG/WAV importados, músicas internas, MIDI
                  sintetizado e efeitos sonoros). Vídeos incorporados do YouTube utilizam sempre a saída padrão do
                  navegador/sistema devido às restrições de segurança do iframe.
                </span>
              </div>
            </div>
          </AmpPanel>
        )}
      </div>
    </div>
  );
};
