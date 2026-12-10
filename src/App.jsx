import { useEffect, useRef, useState } from 'react'
import { AudioEngine } from './audioEngine'
import { App as CapApp } from '@capacitor/app'
import { NativeAudio, NativeAudioEngine, isNativeApp, listNativeInputs, saveFileNative } from './nativeAudioEngine'
import {
  buildRecordingFilename,
  CHANNEL_MODES,
  clampBand,
  MIN_BAND_RATIO,
  classifyInputSignal,
  suggestChannel,
  formatRelativeDb,
  pointLevelDb,
  intensityPercent,
  summarizePoints,
  classifyInputDevice,
  FILTER_MODES,
  findPeakHz,
  formatMasterGain,
  formatMetric,
  formatRecordingTime,
  getEffectiveBandRange,
  MASTER_GAIN_DEFAULT_DB,
  MASTER_GAIN_MAX_DB,
  MASTER_GAIN_MIN_DB,
  MIN_WINDOW_S,
  percentile,
  pointsToCsv,
  PRESETS,
  RECORDING_DURATIONS,
  STORAGE_KEY,
} from './utils/acoustics'
import {
  IconAlert,
  IconDownload,
  IconHeadphones,
  IconHelp,
  IconInfo,
  IconPin,
  IconPlay,
  IconRecord,
  IconRefresh,
  IconSliders,
  IconStop,
  IconTrash,
  IconVolumeOff,
  IconWaves,
} from './components/Icons'
import { SpectrumCanvas, drawSpectrum, drawWaterfall, drawWaveform } from './components/SpectrumCanvas'
import { AcousticPointsPanel } from './components/AcousticPointsPanel'
import { PointModal } from './components/PointModal'
import { ConfirmModal } from './components/ConfirmModal'
import { HardwareModal } from './components/HardwareModal'
import { Onboarding, ONBOARDING_KEY, sourceOfLabel } from './components/Onboarding'
import { HelpModal } from './components/HelpModal'
import './App.css'

function getPosition() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null)
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 },
    )
  })
}

function downloadBlob(blob, name) {
  if (isNativeApp) {
    // A WebView não baixa blobs: o app nativo grava em Downloads/Geofone.
    saveFileNative(blob, name).catch((err) => console.warn('Falha ao salvar arquivo:', err))
    return
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

export default function App() {
  const engine = useRef(null)
  const waveCanvas = useRef(null)
  const specCanvas = useRef(null)
  const fallCanvas = useRef(null)
  const levels = useRef([])
  const live = useRef({ minDb: null, curDb: null, peakHz: null })
  const stopRef = useRef(null)

  const [running, setRunning] = useState(false)
  const runningFlag = useRef(false)
  runningFlag.current = running
  const [isDemo, setIsDemo] = useState(false)
  const [error, setError] = useState('')
  const [devices, setDevices] = useState([])
  // Lembra a origem escolhida entre aberturas (se o aparelho sumir, refreshDevices volta ao padrão).
  const [deviceId, setDeviceId] = useState(() => {
    try {
      return localStorage.getItem('geofone-device') || ''
    } catch {
      return ''
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('geofone-device', deviceId)
    } catch {
      /* ignore */
    }
  }, [deviceId])
  const knownInputs = useRef(null)
  const [channelMode, setChannelMode] = useState('mix')
  const [info, setInfo] = useState(null)

  const [preset, setPreset] = useState('pvc')
  const [filterMode, setFilterMode] = useState('bandpass')
  const [notch5060, setNotch5060] = useState(true)
  const [lo, setLo] = useState(PRESETS.pvc.lo)
  const [hi, setHi] = useState(PRESETS.pvc.hi)
  const [gainDb, setGainDb] = useState(0)
  const [masterGainDb, setMasterGainDb] = useState(MASTER_GAIN_DEFAULT_DB)
  const [monitor, setMonitor] = useState(true)
  const [eq, setEq] = useState(() => {
    try {
      return { bass: 0, mid: 0, treble: 0, boost: false, ...JSON.parse(localStorage.getItem('geofone-amp') || '{}') }
    } catch {
      return { bass: 0, mid: 0, treble: 0, boost: false }
    }
  })
  const [maxF, setMaxF] = useState(3000)
  const [viewMode, setViewMode] = useState('all')
  const [readout, setReadout] = useState({ curDb: null, minDb: null, peakHz: null, clip: false, limiterDb: 0 })
  const [recording, setRecording] = useState(false)
  const [recordDurationSec, setRecordDurationSec] = useState(10)
  const [recordElapsedSec, setRecordElapsedSec] = useState(0)
  const [recordings, setRecordings] = useState([])
  const [saving, setSaving] = useState(false)
  const [abHold, setAbHold] = useState(false)
  const recordTimerRef = useRef(null)
  const recMetaRef = useRef(null)
  const recordingsRef = useRef([])
  recordingsRef.current = recordings

  const [points, setPoints] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY)) || []
    } catch {
      return []
    }
  })

  // Mobile navigation tab ('listen' | 'filters' | 'points')
  const [mobileTab, setMobileTab] = useState('listen')

  // Modals state
  const [selectedPoint, setSelectedPoint] = useState(null)
  const [confirmState, setConfirmState] = useState({ open: false, type: null, point: null })
  const [hardwareOpen, setHardwareOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  // Introdução na primeira abertura; depois só pelo botão "Rever introdução" ou "Trocar fonte".
  const [onb, setOnb] = useState(() => {
    try {
      return localStorage.getItem(ONBOARDING_KEY) ? null : { sourceOnly: false }
    } catch {
      return { sourceOnly: false }
    }
  })
  const closeOnboarding = () => {
    try {
      localStorage.setItem(ONBOARDING_KEY, '1')
    } catch {
      /* ignore */
    }
    setOnb(null)
  }

  // Botão Voltar do Android: fecha a janela aberta / volta para Escuta, em vez de fechar o app no meio da escuta.
  const backState = useRef({})
  const closeOnbRef = useRef(null)
  closeOnbRef.current = closeOnboarding
  backState.current = { onbOpen: !!onb, helpOpen, hardwareOpen, selectedPoint, confirmOpen: confirmState.open, mobileTab }
  useEffect(() => {
    if (!isNativeApp) return
    const sub = CapApp.addListener('backButton', () => {
      const b = backState.current
      if (b.onbOpen) closeOnbRef.current?.()
      else if (b.confirmOpen) setConfirmState({ open: false, type: null, point: null })
      else if (b.selectedPoint) setSelectedPoint(null)
      else if (b.helpOpen) setHelpOpen(false)
      else if (b.hardwareOpen) setHardwareOpen(false)
      else if (b.mobileTab !== 'listen') setMobileTab('listen')
      else CapApp.minimizeApp()
    })
    return () => sub.then((x) => x.remove())
  }, [])

  const activeFilterMode = abHold ? 'bypass' : filterMode
  const hpEnabled = activeFilterMode === 'bandpass' || activeFilterMode === 'highpass'
  const lpEnabled = activeFilterMode === 'bandpass' || activeFilterMode === 'lowpass'
  const band = useRef({ lo, hi, filterMode: activeFilterMode, maxF })
  band.current = { lo, hi, filterMode: activeFilterMode, maxF }
  const viewModeRef = useRef(viewMode)
  viewModeRef.current = viewMode

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(points))
  }, [points])

  useEffect(() => engine.current?.setBand(lo, hi, activeFilterMode), [lo, hi, activeFilterMode, running])
  useEffect(() => engine.current?.setNotch(notch5060 && activeFilterMode !== 'bypass'), [notch5060, activeFilterMode, running])
  useEffect(() => engine.current?.setChannelMode(channelMode), [channelMode, running])
  useEffect(() => engine.current?.setInputGainDb(gainDb), [gainDb, running])
  useEffect(() => engine.current?.setMasterGainDb(masterGainDb), [masterGainDb, running])
  useEffect(() => engine.current?.setMonitor(monitor), [monitor, running])
  useEffect(() => {
    engine.current?.setEq(eq.bass, eq.mid, eq.treble)
    engine.current?.setBoost(eq.boost)
    localStorage.setItem('geofone-amp', JSON.stringify(eq))
  }, [eq, running])

  useEffect(
    () => () => {
      clearInterval(recordTimerRef.current)
      recordingsRef.current.forEach((c) => URL.revokeObjectURL(c.url))
    },
    [],
  )

  async function refreshDevices() {
    try {
      const list = isNativeApp ? await listNativeInputs() : await navigator.mediaDevices?.enumerateDevices?.()
      if (!list) return
      const inputs = list.filter((d) => d.kind === 'audioinput')
      setDevices(inputs)

      const ids = new Set(inputs.map((d) => d.deviceId))
      const prev = knownInputs.current
      knownInputs.current = ids
      if (runningFlag.current) return

      // Dispositivo selecionado foi desconectado: volta ao padrão do sistema.
      setDeviceId((cur) => (cur && !ids.has(cur) ? '' : cur))

      // Nova interface/sonda plugada (ex.: USB): seleciona automaticamente.
      // Antes da permissão do navegador os IDs vêm vazios — ignora essa primeira leitura.
      if (prev && [...prev].some(Boolean)) {
        const added = inputs.find(
          (d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications' && !prev.has(d.deviceId),
        )
        if (added) setDeviceId(added.deviceId)
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    refreshDevices()
    if (isNativeApp) {
      const sub = NativeAudio.addListener('devicechange', refreshDevices)
      return () => sub.then((s) => s.remove())
    }
    const md = navigator.mediaDevices
    if (!md?.addEventListener) return
    md.addEventListener('devicechange', refreshDevices)
    return () => md.removeEventListener('devicechange', refreshDevices)
  }, [])

  async function start(demoMode = false, deviceOverride) {
    setError('')
    if (!demoMode && !isNativeApp && (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)) {
      setError('Abra a página por HTTPS (ou localhost) para acessar o microfone, ou utilize o Modo Demo.')
      return
    }
    try {
      if (engine.current) {
        await engine.current.stop()
      }
      const e = !demoMode && isNativeApp ? new NativeAudioEngine() : new AudioEngine()
      if (demoMode) {
        await e.startDemo(channelMode)
      } else {
        await e.start(deviceOverride ?? deviceId, channelMode)
      }
      engine.current = e
      e.onTrackEnded = () => {
        if (engine.current !== e) return
        stopRef.current?.()
        setError('A sonda/interface foi desconectada. Reconecte o cabo USB/P2 e toque em iniciar novamente.')
      }
      levels.current = []
      setIsDemo(demoMode)
      setInfo({
        label: e.trackLabel,
        settings: e.trackSettings,
        channels: e.hardwareChannels,
        sampleRate: e.sampleRate,
        baseLatency: e.ctx.baseLatency,
        outputLatency: e.ctx.outputLatency,
      })
      setRunning(true)
      if (!demoMode) refreshDevices()
      try {
        engine.current.wakeLock = await navigator.wakeLock?.request('screen')
      } catch {
        /* wake lock is optional */
      }
    } catch (err) {
      let msg = 'Erro ao inicializar o áudio.'
      if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        msg = 'Dispositivo de microfone não encontrado. Conecte o sensor/interface ou selecione "Padrão do Sistema".'
      } else if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        msg = 'Permissão de acesso ao microfone negada. Autorize o microfone no navegador ou teste em Modo Demo.'
      } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
        msg = 'O microfone está em uso por outro aplicativo ou bloqueado pelo sistema.'
      } else if (err.name === 'OverconstrainedError') {
        msg = 'As configurações exigidas para o microfone não são suportadas por este aparelho.'
      } else if (err.name === 'SecurityError') {
        msg = 'Acesso bloqueado por segurança. Acesse através de uma conexão HTTPS.'
      } else {
        msg = `${err.name}: ${err.message || 'Erro inesperado ao acessar o microfone'}`
      }
      setError(msg)
    }
  }

  stopRef.current = stop

  async function stop() {
    if (recording) await finishRecordingSession()
    setRunning(false)
    setIsDemo(false)
    await engine.current?.wakeLock?.release?.()
    await engine.current?.stop()
    engine.current = null
    setReadout({ curDb: null, minDb: null, peakHz: null, clip: false, limiterDb: 0 })
  }

  function describeFilter(mode, fLo, fHi) {
    if (mode === 'bypass') return 'Sem filtro'
    if (mode === 'highpass') return `Corta graves < ${fLo} Hz`
    if (mode === 'lowpass') return `Corta agudos > ${fHi} Hz`
    return `Faixa ${fLo}–${fHi} Hz`
  }

  async function finishRecordingSession() {
    const e = engine.current
    const meta = recMetaRef.current
    if (!meta || meta.finishing) return
    meta.finishing = true
    clearInterval(recordTimerRef.current)
    recordTimerRef.current = null

    const elapsedSec = Math.max(0.2, (Date.now() - meta.startMs) / 1000)
    const blob = await e?.stopRecording()
    setRecording(false)
    setRecordElapsedSec(0)
    recMetaRef.current = null

    if (blob && blob.size > 0) {
      const ext = blob.type.includes('wav') ? 'wav' : blob.type.includes('mp4') ? 'm4a' : 'webm'
      const filename = buildRecordingFilename({
        filterMode: meta.filterMode,
        lo: meta.lo,
        hi: meta.hi,
        ext,
      })
      const url = URL.createObjectURL(blob)
      const clip = {
        id: Date.now(),
        filename,
        url,
        blob,
        sizeKb: Math.max(1, Math.round(blob.size / 1024)),
        durationSec: meta.targetSec > 0 ? Math.min(meta.targetSec, elapsedSec) : elapsedSec,
        filterLabel: describeFilter(meta.filterMode, meta.lo, meta.hi),
      }
      setRecordings((prev) => [clip, ...prev].slice(0, 6))
      downloadBlob(blob, filename)
    }
  }

  async function toggleRecording() {
    const e = engine.current
    if (!e) return
    if (!recording) {
      const started = e.startRecording()
      if (!started) return
      const startMs = Date.now()
      const targetSec = recordDurationSec
      recMetaRef.current = {
        startMs,
        targetSec,
        filterMode: activeFilterMode,
        lo,
        hi,
        finishing: false,
      }
      setRecordElapsedSec(0)
      setRecording(true)
      clearInterval(recordTimerRef.current)
      recordTimerRef.current = setInterval(() => {
        const elapsed = (Date.now() - startMs) / 1000
        setRecordElapsedSec(elapsed)
        if (targetSec > 0 && elapsed >= targetSec) {
          finishRecordingSession()
        }
      }, 100)
    } else {
      await finishRecordingSession()
    }
  }

  function removeRecording(id) {
    setRecordings((prev) => {
      const found = prev.find((c) => c.id === id)
      if (found) URL.revokeObjectURL(found.url)
      return prev.filter((c) => c.id !== id)
    })
  }

  async function savePoint() {
    setSaving(true)
    const snap = { ...live.current }
    const pos = await getPosition()
    setPoints((p) => [
      ...p,
      {
        id: Date.now(),
        name: `P${p.length + 1}`,
        time: new Date().toISOString(),
        minDb: snap.minDb,
        curDb: snap.curDb,
        peakHz: snap.peakHz,
        lo: band.current.filterMode === 'bandpass' || band.current.filterMode === 'highpass' ? band.current.lo : null,
        hi: band.current.filterMode === 'bandpass' || band.current.filterMode === 'lowpass' ? band.current.hi : null,
        gainDb,
        filterMode: band.current.filterMode,
        material: '',
        note: '',
        ...(pos || {}),
      },
    ])
    setSaving(false)
  }

  function updatePoint(updated) {
    setPoints((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
  }

  function exportCsv() {
    const csv = pointsToCsv(points)
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'geofone-pontos.csv')
  }

  function choosePreset(key) {
    setPreset(key)
    if (key !== 'custom') {
      const target = PRESETS[key]
      setLo(target.lo)
      setHi(target.hi)
      if (target.hi > maxF) setMaxF(6000)
    }
  }

  function applySignature(sig) {
    setPreset(PRESETS[sig.id] ? sig.id : 'custom')
    setFilterMode(sig.mode || 'bandpass')
    setLo(sig.lo)
    setHi(sig.hi)
    if (sig.hi > maxF) setMaxF(6000)
  }

  // Render loop: spectrum, waterfall, level metrics.
  useEffect(() => {
    if (!running) return
    let raf
    let lastUi = 0
    const loop = (now) => {
      const e = engine.current
      if (!e || !e.ctx) return
      const { filtDb, limiterReductionDb, sourcePeak, chDb, speakerMuted } = e.read()
      const inputDb = e.hardwareChannels >= 2 ? Math.max(chDb[0], chDb[1]) : chDb[0]
      const t = now / 1000
      levels.current.push({ t, db: filtDb })
      while (levels.current.length && levels.current[0].t < t - MIN_WINDOW_S) levels.current.shift()
      const minDb = percentile(levels.current.map((l) => l.db), 0.1)

      const { lo: bLo, hi: bHi, filterMode: fMode, maxF: mF } = band.current
      const binHz = e.sampleRate / e.analyserRaw.fftSize
      const spec = e.filtSpec
      const peakHz = findPeakHz(spec, binHz, bLo, bHi, mF, fMode)
      live.current = { minDb, curDb: filtDb, peakHz }

      const mode = viewModeRef.current
      if (mode === 'all' || mode === 'waveform') {
        drawWaveform(waveCanvas.current, e.filtTime, e.rawTime, {
          sampleRate: e.sampleRate,
          bypass: fMode === 'bypass',
        })
      }
      if (mode === 'all' || mode === 'spectrum') {
        const range = getEffectiveBandRange(fMode, bLo, bHi, mF)
        drawSpectrum(specCanvas.current, spec, binHz, mF, range, peakHz, {
          mode: fMode,
          lo: bLo,
          hi: bHi,
          rawSpec: e.rawSpec,
        })
        drawWaterfall(fallCanvas.current, spec, binHz, mF)
      }

      if (now - lastUi > 150) {
        lastUi = now
        setReadout({
          curDb: filtDb,
          minDb,
          peakHz,
          clip: sourcePeak >= 0.98,
          sourcePeak,
          inputDb,
          chDb,
          limiterDb: limiterReductionDb || 0,
          speakerMuted: !!speakerMuted,
        })
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [running])

  const { strongestId, refDb } = summarizePoints(points)

  // Diagnóstico da conexão: o sinal está chegando? Está no canal certo? É o microfone certo?
  const inputSignal = classifyInputSignal(running ? readout.inputDb : null, readout.sourcePeak)
  const suggestedChannel = running && !isDemo ? suggestChannel(readout.chDb, info?.channels) : null
  const usingBuiltInMic =
    running && !isDemo && classifyInputDevice(info?.label) === 'Microfone Interno'
  const hasExternalInput = devices.some((d) =>
    ['Interface / Microfone USB', 'P2 / P3 / Interface Analógica', 'Entrada de Áudio Externa'].includes(
      classifyInputDevice(d.label),
    ),
  )

  const selectedDevice = devices.find((d) => d.deviceId === deviceId)
  const sourceLabel = isDemo ? 'Simulação (Modo Demo)' : running ? info?.label : selectedDevice?.label
  const sourceKind = isDemo ? 'demo' : sourceOfLabel(sourceLabel)
  const sourceText = isDemo
    ? 'Simulação (Modo Demo)'
    : sourceLabel
      ? `${sourceKind === 'mic' ? 'Microfone do celular (só para teste)' : sourceLabel}`
      : 'Padrão do celular — toque para escolher a sonda'

  const statusText = running
    ? isDemo
      ? '● Simulação ativa'
      : '● Escuta ao vivo'
    : '○ Em espera'

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-zone">
          <img src="/logo-inovar.jpg" alt="Inovar Tecnologia" className="brand-logo" />
          <div className="brand-text">
            <span className="brand-eyebrow">Inovar Tecnologia</span>
            <h1 className="brand-title">Geofone Eletrônico</h1>
          </div>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn-icon-label"
            onClick={() => setHelpOpen(true)}
            aria-label="Ajuda e Pinagens"
          >
            <IconHelp size={16} />
            <span className="hide-mobile">Ajuda</span>
          </button>

          <button
            type="button"
            className="btn-icon-label"
            onClick={() => setHardwareOpen(true)}
            aria-label="Diagnóstico de Hardware"
          >
            <IconInfo size={16} />
            <span className="hide-mobile">Diagnóstico</span>
          </button>

          {!running ? (
            <button type="button" className="primary topbar-cta" onClick={() => start(false)}>
              <IconPlay size={15} />
              <span className="cta-label-full">Iniciar Escuta</span>
              <span className="cta-label-short">Escutar</span>
            </button>
          ) : (
            <button type="button" className="danger topbar-cta" onClick={stop}>
              <IconStop size={15} />
              <span>Parar</span>
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="error-banner" role="alert">
          <IconAlert size={18} />
          <span className="error-msg">{error}</span>
          <div className="error-actions">
            {!running && (
              <button type="button" className="btn-compact" onClick={() => start(true)}>
                Modo Demo
              </button>
            )}
            <button
              type="button"
              className="btn-compact"
              onClick={() => setError('')}
              aria-label="Dispensar aviso"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      <main className="workspace">
        {/* Left / Primary Diagnostic Stage */}
        <div className="stage-col">
          {/* Telemetry Meters Strip */}
          {/* De onde vem o som agora — sempre visível, com atalho para trocar */}
          <button
            type="button"
            className={`source-chip ${mobileTab === 'listen' ? '' : 'mobile-hidden'} ${sourceKind === 'mic' && !isDemo ? 'warn' : ''}`}
            onClick={() => setOnb({ sourceOnly: true })}
          >
            <span className="source-chip-label">Origem do som</span>
            <span className="source-chip-value">{sourceText}</span>
            <span className="source-chip-action">Trocar</span>
          </button>
          <section className={`meters ${mobileTab === 'points' ? 'mobile-hidden' : ''}`} aria-label="Medições acústicas">
            <div className="meter highlight intensity-meter">
              <span className="meter-label">Intensidade do vazamento</span>
              <div className="intensity-track" aria-hidden="true">
                <div className="intensity-fill" style={{ width: `${intensityPercent(readout.minDb == null ? null : readout.minDb - gainDb)}%` }} />
              </div>
              <span className="meter-sub">
                {readout.minDb == null
                  ? 'Inicie a escuta'
                  : `${formatMetric(readout.minDb - gainDb)} dB · menor nível em ${MIN_WINDOW_S}s, sem o ganho`}
              </span>
            </div>
            <div className="meter">
              <span className="meter-label">Frequência mais forte</span>
              <strong className="meter-value">
                {formatMetric(readout.peakHz, 0)} <small>Hz</small>
              </strong>
            </div>
            <div className={`meter input-meter is-${inputSignal.state} ${readout.clip ? 'clip' : ''}`}>
              <span className="meter-label">Sinal da sonda</span>
              <div className="input-track" aria-hidden="true">
                <div
                  className="input-fill"
                  style={{ width: `${intensityPercent(readout.inputDb, -100, -10)}%` }}
                />
              </div>
              <strong className="meter-value input-state">{running ? inputSignal.label : '—'}</strong>
              {running && inputSignal.hint && <span className="meter-sub">{inputSignal.hint}</span>}
            </div>
          </section>

          {/* Avisos de conexão da sonda */}
          {(suggestedChannel && suggestedChannel !== channelMode) || (usingBuiltInMic && hasExternalInput) ? (
            <div className="connection-alerts" role="status">
              {suggestedChannel && suggestedChannel !== channelMode && (
                <div className="connection-alert">
                  <span>
                    A sonda só está chegando no {suggestedChannel === 'left' ? 'canal 1' : 'canal 2'}. Usar só esse
                    canal deixa o som mais limpo.
                  </span>
                  <button type="button" className="btn-compact sel" onClick={() => setChannelMode(suggestedChannel)}>
                    Usar {suggestedChannel === 'left' ? 'canal 1' : 'canal 2'}
                  </button>
                </div>
              )}
              {usingBuiltInMic && hasExternalInput && (
                <div className="connection-alert warn">
                  <span>
                    Você está ouvindo o microfone do próprio aparelho, não a sonda. Pare a escuta, abra
                    "Entrada de áudio e canal" e escolha a interface.
                  </span>
                </div>
              )}
            </div>
          ) : null}

          {/* Waveform + Spectrum + Waterfall Canvas */}
          <div className={mobileTab === 'listen' ? '' : 'mobile-hidden'}>
            <SpectrumCanvas
              waveCanvasRef={waveCanvas}
              specCanvasRef={specCanvas}
              fallCanvasRef={fallCanvas}
              viewMode={viewMode}
              onChangeViewMode={setViewMode}
              maxF={maxF}
              onChangeMaxF={setMaxF}
              lo={lo}
              hi={hi}
              filterMode={activeFilterMode}
              bypass={activeFilterMode === 'bypass'}
              running={running}
              isDemo={isDemo}
              onStartMic={() => start(false)}
              onStartDemo={() => start(true)}
            />

            {/* Master Output Gain / Volume Control */}
            <div className={`master-gain-bar ${!monitor ? 'is-muted' : ''}`}>
              <div className="master-gain-head">
                <div className="master-gain-title-group">
                  <span className="master-gain-title">Ganho Master (Saída p/ Fone)</span>
                  {readout.limiterDb < -0.5 && (
                    <span className="limiter-badge" title="Proteção auditiva ativa limitando picos">
                      Limiter {readout.limiterDb.toFixed(1)} dB
                    </span>
                  )}
                </div>
                <div className="master-gain-actions">
                  <span className="range-val">{formatMasterGain(masterGainDb)}</span>
                  <button
                    type="button"
                    className="btn-compact"
                    onClick={() => setMasterGainDb(0)}
                    disabled={masterGainDb === 0}
                    title="Definir ganho unitário (0 dB / 100%)"
                  >
                    0 dB
                  </button>
                </div>
              </div>
              <input
                type="range"
                min={MASTER_GAIN_MIN_DB}
                max={MASTER_GAIN_MAX_DB}
                step="1"
                value={masterGainDb}
                aria-label="Ganho Master de Saída em dB"
                onChange={(e) => setMasterGainDb(+e.target.value)}
              />
              <div className="master-gain-scale" aria-hidden="true">
                <span>−40 dB (Mudo)</span>
                <span>0 dB (100%)</span>
                <span>+24 dB (Boost)</span>
              </div>
            </div>

            <details className="fold">
              <summary>Tonalidade e realce <span className="fold-hint">opcional</span></summary>
            {/* Amplificador: Grave / Médio / Agudo + Realce */}
            <div className="amp-panel">
              <div className="amp-head">
                <span className="master-gain-title">Amplificador (Tonalidade)</span>
                <div className="amp-actions">
                  <button
                    type="button"
                    className={eq.boost ? 'sel btn-compact' : 'btn-compact'}
                    onClick={() => setEq((v) => ({ ...v, boost: !v.boost }))}
                    title="Comprime o sinal: sons fracos da sonda ficam mais altos e os picos não estouram"
                  >
                    Realce de sinal fraco: {eq.boost ? 'Ligado' : 'Desligado'}
                  </button>
                  <button
                    type="button"
                    className="btn-compact"
                    onClick={() => setEq((v) => ({ ...v, bass: 0, mid: 0, treble: 0 }))}
                    disabled={!eq.bass && !eq.mid && !eq.treble}
                  >
                    Zerar
                  </button>
                </div>
              </div>
              <div className="amp-knobs">
                {[
                  ['bass', 'Grave', '250 Hz'],
                  ['mid', 'Médio', '1 kHz'],
                  ['treble', 'Agudo', '3 kHz'],
                ].map(([k, label, hz]) => (
                  <label key={k} className="amp-knob">
                    <span className="amp-knob-label">
                      {label} <small>{hz}</small>
                    </span>
                    <input
                      type="range"
                      min="-12"
                      max="12"
                      step="1"
                      value={eq[k]}
                      aria-label={`${label} em dB`}
                      onChange={(e) => setEq((v) => ({ ...v, [k]: +e.target.value }))}
                    />
                    <span className="range-val">{eq[k] > 0 ? '+' : ''}{eq[k]} dB</span>
                  </label>
                ))}
              </div>
            </div>

            </details>

            {/* Quick Field Action Bar directly under Spectrum */}
            <div className="quick-action-strip">
              <button
                type="button"
                className="primary quick-save-btn mobile-only-btn"
                disabled={!running || saving}
                onClick={savePoint}
              >
                <IconPin size={16} />
                <span>{saving ? 'Capturando GPS...' : 'Salvar Ponto Atual'}</span>
              </button>
              <button
                type="button"
                className={monitor ? 'sel' : 'btn-secondary'}
                onClick={() => setMonitor(!monitor)}
              >
                {monitor ? <IconHeadphones size={16} /> : <IconVolumeOff size={16} />}
                <span>{readout.speakerMuted && monitor ? 'Conecte o fone' : monitor ? 'Retorno Ativo' : 'Mudo'}</span>
              </button>
              <button
                type="button"
                className={recording ? 'danger' : 'btn-secondary'}
                disabled={!running}
                onClick={toggleRecording}
              >
                <IconRecord size={14} />
                <span>
                  {recording
                    ? recordDurationSec > 0
                      ? `Parar (${formatRecordingTime(Math.max(0, recordDurationSec - recordElapsedSec))})`
                      : `Parar (${formatRecordingTime(recordElapsedSec)})`
                    : recordDurationSec > 0
                      ? `Gravar Filtrado (${recordDurationSec}s)`
                      : 'Gravar Filtrado'}
                </span>
              </button>
            </div>

            <details className="fold">
              <summary>Gravar áudio filtrado <span className="fold-hint">por tempo</span></summary>
            {/* Timed Filtered Audio Recording Card */}
            <section className="panel recording-panel" aria-label="Gravação de áudio filtrado por tempo definido">
              <div className="recording-head">
                <div className="panel-heading-group">
                  <h3 className="panel-title">Gravação Processada (Com Filtros Ativos)</h3>
                  <span className="panel-meta">
                    {recording
                      ? `Capturando: ${describeFilter(recMetaRef.current?.filterMode || activeFilterMode, recMetaRef.current?.lo ?? lo, recMetaRef.current?.hi ?? hi)}`
                      : `Sinal pós-filtro (${describeFilter(activeFilterMode, lo, hi)})`}
                  </span>
                </div>

                <div className="segmented-group recording-durations" role="group" aria-label="Duração da gravação">
                  {RECORDING_DURATIONS.map((d) => (
                    <button
                      key={d.seconds}
                      type="button"
                      className={`seg-btn ${recordDurationSec === d.seconds ? 'active' : ''}`}
                      disabled={recording}
                      onClick={() => setRecordDurationSec(d.seconds)}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              {recording && (
                <div className="recording-progress-wrap" role="status">
                  <div className="recording-progress-meta">
                    <span className="recording-live-dot">● Gravando áudio filtrado</span>
                    <span className="mono-val">
                      {recordDurationSec > 0
                        ? `${formatRecordingTime(recordElapsedSec)} / ${formatRecordingTime(recordDurationSec)}`
                        : formatRecordingTime(recordElapsedSec)}
                    </span>
                  </div>
                  <div className="recording-progress-track">
                    <div
                      className={`recording-progress-fill ${recordDurationSec === 0 ? 'indeterminate' : ''}`}
                      style={
                        recordDurationSec > 0
                          ? { width: `${Math.min(100, (recordElapsedSec / recordDurationSec) * 100)}%` }
                          : undefined
                      }
                    />
                  </div>
                </div>
              )}

              {recordings.length > 0 && (
                <div className="recordings-list">
                  {recordings.map((clip) => (
                    <div key={clip.id} className="recording-clip">
                      <div className="recording-clip-head">
                        <div className="recording-clip-info">
                          <strong className="recording-clip-name">{clip.filename}</strong>
                          <span className="recording-clip-meta">
                            {clip.filterLabel} · {clip.durationSec.toFixed(1)}s · {clip.sizeKb} KB
                          </span>
                        </div>
                        <div className="recording-clip-actions">
                          <button
                            type="button"
                            className="btn-compact"
                            onClick={() => downloadBlob(clip.blob, clip.filename)}
                            aria-label={`Baixar ${clip.filename}`}
                          >
                            <IconDownload size={14} />
                            <span>Baixar</span>
                          </button>
                          <button
                            type="button"
                            className="btn-icon-danger"
                            onClick={() => removeRecording(clip.id)}
                            aria-label={`Excluir ${clip.filename}`}
                          >
                            <IconTrash size={14} />
                          </button>
                        </div>
                      </div>
                      <audio controls src={clip.url} className="recording-audio-player" preload="metadata" />
                    </div>
                  ))}
                </div>
              )}
            </section>
            </details>
          </div>

          {/* Acoustic Points Mapping */}
          <div className={mobileTab === 'points' ? '' : 'mobile-hidden'}>
            <AcousticPointsPanel
              points={points}
              running={running}
              saving={saving}
              onSavePoint={savePoint}
              onExportCsv={exportCsv}
              onRequestClear={() => setConfirmState({ open: true, type: 'clear', point: null })}
              onSelectPoint={(p) => setSelectedPoint(p)}
              onRequestDeletePoint={(p) => setConfirmState({ open: true, type: 'delete', point: p })}
            />
          </div>
        </div>

        {/* Right / Controls & Filter Rack */}
        <aside className={`controls-col ${mobileTab === 'filters' ? '' : 'mobile-hidden'}`}>
          {/* Digital Audio Filters & Amplification Card */}
          <section className="panel">
            <div className="panel-header">
              <div className="panel-heading-group">
                <h2 className="panel-title">Filtros Digitais & Ganho</h2>
                <span className="panel-meta">
                  {FILTER_MODES.find((m) => m.id === filterMode)?.hint}
                </span>
              </div>
            </div>

            <div className="filter-mode-group" role="group" aria-label="Tipo de filtro digital">
              {FILTER_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`seg-btn ${filterMode === m.id ? 'active' : ''}`}
                  onClick={() => setFilterMode(m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="filter-extras">
              <button
                type="button"
                className={`seg-btn ${notch5060 ? 'active' : ''}`}
                onClick={() => setNotch5060(!notch5060)}
                title="Corta o zumbido da rede elétrica em 50 Hz e 60 Hz"
              >
                ⚡ Notch 50/60 Hz: {notch5060 ? 'Ligado' : 'Desligado'}
              </button>
              {readout.peakHz && (
                <button
                  type="button"
                  className="seg-btn"
                  onClick={() => {
                    // Faixa de 2/3 de oitava centrada no pico (1/3 de oitava para cada lado).
                    const p = Math.round(readout.peakHz)
                    setLo(Math.max(20, Math.round(p / MIN_BAND_RATIO)))
                    setHi(Math.min(8000, Math.round(p * MIN_BAND_RATIO)))
                    setPreset('custom')
                    setFilterMode('bandpass')
                  }}
                  title="Isola uma faixa em volta da frequência mais forte agora"
                >
                  🎯 Auto-Sintonia no Pico ({Math.round(readout.peakHz)} Hz)
                </button>
              )}
            </div>

            <div className="preset-grid" role="group" aria-label="Perfis de tubulação">
              {Object.entries(PRESETS).map(([k, p]) => (
                <button
                  key={k}
                  type="button"
                  className={`preset-btn ${preset === k && filterMode === 'bandpass' ? 'sel' : ''}`}
                  onClick={() => {
                    choosePreset(k)
                    setFilterMode('bandpass')
                  }}
                >
                  <span className="preset-name">{p.label}</span>
                  <span className="preset-range">
                    {k === 'custom' ? 'Ajuste livre' : `${p.lo}–${p.hi} Hz`}
                  </span>
                </button>
              ))}
            </div>

            <div className="sliders-stack">
              <label className={`slider-field ${!hpEnabled ? 'is-disabled' : ''}`}>
                <div className="range-label-row">
                  <span>Cortar graves abaixo de</span>
                  <span className="range-val">{hpEnabled ? `${lo} Hz` : 'Desativado (10 Hz)'}</span>
                </div>
                <input
                  type="range"
                  min="20"
                  max="4000"
                  step="10"
                  value={lo}
                  disabled={!hpEnabled}
                  aria-label="Cortar graves abaixo de (Hz)"
                  onChange={(e) => {
                    setPreset('custom')
                    const next = clampBand(lo, hi, 'lo', +e.target.value, MIN_BAND_RATIO, filterMode)
                    setLo(next.lo)
                    setHi(next.hi)
                  }}
                />
              </label>

              <label className={`slider-field ${!lpEnabled ? 'is-disabled' : ''}`}>
                <div className="range-label-row">
                  <span>Cortar agudos acima de</span>
                  <span className="range-val">{lpEnabled ? `${hi} Hz` : 'Desativado (Nyquist)'}</span>
                </div>
                <input
                  type="range"
                  min="100"
                  max="8000"
                  step="10"
                  value={hi}
                  disabled={!lpEnabled}
                  aria-label="Cortar agudos acima de (Hz)"
                  onChange={(e) => {
                    setPreset('custom')
                    const next = clampBand(lo, hi, 'hi', +e.target.value, MIN_BAND_RATIO, filterMode)
                    setLo(next.lo)
                    setHi(next.hi)
                  }}
                />
              </label>

              <label className="slider-field">
                <div className="range-label-row">
                  <span>Ganho Pré-Amp (Entrada)</span>
                  <span className="range-val">{gainDb > 0 ? '+' : ''}{gainDb} dB</span>
                </div>
                <input
                  type="range"
                  min="-12"
                  max="40"
                  step="1"
                  value={gainDb}
                  onChange={(e) => setGainDb(+e.target.value)}
                />
              </label>
            </div>

            <button
              type="button"
              className={`hold ${abHold ? 'active' : ''}`}
              disabled={filterMode === 'bypass'}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                setAbHold(true)
              }}
              onPointerUp={() => setAbHold(false)}
              onPointerCancel={() => setAbHold(false)}
              onContextMenu={(e) => e.preventDefault()}
            >
              {abHold ? 'Ouvindo SEM Filtro (Teste A/B Ativo)' : 'Pressione e segure para Teste A/B (Sem Filtro)'}
            </button>
          </section>

          {/* Audio Input Card */}
          <details className="fold" open={!running}>
            <summary>
              Entrada de áudio e canal{' '}
              <span className="fold-hint">{running ? 'avançado' : 'escolha antes de escutar'}</span>
            </summary>
          <section className="panel">
            <div className="panel-header">
              <div className="panel-heading-group">
                <h2 className="panel-title">Entrada de Áudio</h2>
                <span className={`panel-meta ${running ? 'meta-active' : ''}`}>{statusText}</span>
              </div>
              <div className="panel-head-btns">
                <button
                  type="button"
                  className="btn-compact"
                  onClick={() => setHelpOpen(true)}
                >
                  Pinagens
                </button>
                <button
                  type="button"
                  className="btn-compact"
                  onClick={() => setHardwareOpen(true)}
                >
                  Detalhes
                </button>
              </div>
            </div>

            <div className="device-select-row">
              <select
                aria-label="Selecionar dispositivo de entrada de áudio"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                disabled={running}
                onFocus={refreshDevices}
              >
                <option value="">Padrão do sistema</option>
                {devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Microfone (${d.deviceId.slice(0, 8)})`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn-compact btn-refresh"
                onClick={refreshDevices}
                disabled={running}
                aria-label="Atualizar lista de dispositivos"
                title="Detectar novos cabos P2/USB"
              >
                <IconRefresh size={14} />
              </button>
            </div>

            <div className="channel-row">
              <span className="channel-label">Canal (USB / P2 Estéreo)</span>
              <div className="segmented-group" role="group" aria-label="Canal de entrada">
                {Object.entries(CHANNEL_MODES).map(([key, item]) => (
                  <button
                    key={key}
                    type="button"
                    className={`seg-btn ${channelMode === key ? 'active' : ''}`}
                    onClick={() => setChannelMode(key)}
                  >
                    {item.short}
                  </button>
                ))}
              </div>
            </div>

            {info && (
              <div className="input-telemetry-summary">
                <span>{classifyInputDevice(info.label)}</span>
                <span>·</span>
                <span>{info.channels || 1}ch</span>
                <span>·</span>
                <span>{info.sampleRate} Hz</span>
                <span>·</span>
                <span>{formatMetric((info.baseLatency || 0) * 1000, 0)} ms</span>
              </div>
            )}

          </section>
          </details>

        </aside>
      </main>

      <footer className="app-footer">
        <strong>Inovar Tecnologia Inteligente</strong> · Geofone Eletrônico Acústico · O nível mínimo contínuo indica a proximidade do vazamento.
      </footer>

      {/* Mobile Bottom Navigation Bar (hidden on tablet/desktop >= 640px) */}
      <nav className="mobile-bottom-nav" aria-label="Navegação principal">
        <button
          type="button"
          className={`mobile-nav-item ${mobileTab === 'listen' ? 'active' : ''}`}
          onClick={() => setMobileTab('listen')}
        >
          <IconWaves size={18} />
          <span>Escuta</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-item ${mobileTab === 'filters' ? 'active' : ''}`}
          onClick={() => setMobileTab('filters')}
        >
          <IconSliders size={18} />
          <span>Filtros</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-item ${mobileTab === 'points' ? 'active' : ''}`}
          onClick={() => setMobileTab('points')}
        >
          <IconPin size={18} />
          <span>Pontos ({points.length})</span>
        </button>
      </nav>

      {/* Modals */}
      <PointModal
        point={selectedPoint}
        isStrongest={selectedPoint?.id === strongestId}
        relativeText={selectedPoint ? formatRelativeDb(pointLevelDb(selectedPoint), refDb) : '—'}
        onSave={updatePoint}
        onDelete={(id) => setPoints((prev) => prev.filter((p) => p.id !== id))}
        onClose={() => setSelectedPoint(null)}
      />

      <ConfirmModal
        open={confirmState.open}
        title={confirmState.type === 'clear' ? 'Limpar todos os pontos?' : `Excluir ponto ${confirmState.point?.name}?`}
        message={
          confirmState.type === 'clear'
            ? `Esta ação removerá permanentemente todos os ${points.length} pontos registrados neste aparelho.`
            : 'Os dados acústicos e coordenadas GPS deste ponto serão removidos permanentemente.'
        }
        confirmLabel={confirmState.type === 'clear' ? 'Limpar tudo' : 'Excluir ponto'}
        onConfirm={() => {
          if (confirmState.type === 'clear') {
            setPoints([])
          } else if (confirmState.point) {
            setPoints((prev) => prev.filter((p) => p.id !== confirmState.point.id))
          }
        }}
        onClose={() => setConfirmState({ open: false, type: null, point: null })}
      />

      <HardwareModal
        open={hardwareOpen}
        onClose={() => setHardwareOpen(false)}
        info={info}
        running={running}
        isDemo={isDemo}
      />

      <Onboarding
        open={!!onb}
        sourceOnly={!!onb?.sourceOnly}
        devices={devices}
        onRefreshDevices={refreshDevices}
        onClose={closeOnboarding}
        onDemo={() => {
          closeOnboarding()
          start(true)
        }}
        onFinish={(id) => {
          closeOnboarding()
          setDeviceId(id)
          setMobileTab('listen')
          start(false, id)
        }}
      />

      <HelpModal
        onReplayIntro={() => {
          setHelpOpen(false)
          setOnb({ sourceOnly: false })
        }}
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        onOpenDiagnostics={() => setHardwareOpen(true)}
        onApplySignature={applySignature}
      />
    </div>
  )
}
