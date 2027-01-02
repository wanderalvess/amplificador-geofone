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
  fileStamp,
  FILTER_MODES,
  findPeakHz,
  formatMasterGain,
  formatMetric,
  formatRecordingTime,
  freqToSlider,
  FREQ_SLIDER_STEPS,
  getEffectiveBandRange,
  MASTER_GAIN_DEFAULT_DB,
  MASTER_GAIN_MAX_DB,
  MASTER_GAIN_MIN_DB,
  MAX_ANALYSIS_HZ,
  MIN_WINDOW_S,
  nextPointName,
  percentile,
  pointsToCsv,
  PRESETS,
  RECORDING_DURATIONS,
  SETTLE_S,
  sliderToFreq,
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

// Devolve onde o arquivo foi parar, para avisar na tela.
async function downloadBlob(blob, name) {
  if (isNativeApp) {
    // A WebView não baixa blobs: o app nativo grava em Downloads/Geofone.
    const { path } = await saveFileNative(blob, name)
    return path
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  return `Downloads (${name})`
}

// Armazenamento cheio ou bloqueado (aba anônima) não pode derrubar a tela no meio da escuta.
function store(key, value) {
  try {
    localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

const EMPTY_READOUT = {
  levelDb: null,
  peakHz: null,
  waitS: MIN_WINDOW_S,
  clip: false,
  sourcePeak: 0,
  inputDb: null,
  chDb: null,
  limiterDb: 0,
  speakerMuted: false,
}
const LO_RANGE = [20, 4000]
const HI_RANGE = [100, 8000]
const MAX_CLIPS = 6

export default function App() {
  const engine = useRef(null)
  const waveCanvas = useRef(null)
  const specCanvas = useRef(null)
  const fallCanvas = useRef(null)
  // Janela de medição: níveis dos últimos segundos, só com o ajuste atual (key).
  const win = useRef({ key: '', from: 0, levels: [] })
  const live = useRef(null)
  const stopRef = useRef(null)

  const [running, setRunning] = useState(false)
  const runningFlag = useRef(false)
  runningFlag.current = running
  const [starting, setStarting] = useState(false)
  const startingRef = useRef(false)
  // Conta cada motor de áudio aberto: um motor novo precisa receber todos os ajustes de novo,
  // mesmo quando a escuta já estava ligada (troca de origem).
  const [session, setSession] = useState(0)
  const wakeLock = useRef(null)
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
    store('geofone-device', deviceId)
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
  const [readout, setReadout] = useState(EMPTY_READOUT)
  const [recording, setRecording] = useState(false)
  const [recordDurationSec, setRecordDurationSec] = useState(10)
  const [recordElapsedSec, setRecordElapsedSec] = useState(0)
  const [recordings, setRecordings] = useState([])
  const [justSaved, setJustSaved] = useState(false)
  const [gpsPending, setGpsPending] = useState([])
  const [toast, setToast] = useState(null)
  const notify = (text, tone = 'ok') => setToast({ id: Date.now(), text, tone })
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), toast.tone === 'bad' ? 7000 : 4000)
    return () => clearTimeout(timer)
  }, [toast])
  const [abHold, setAbHold] = useState(false)
  const recordTimerRef = useRef(null)
  const recMetaRef = useRef(null)
  const recordingsRef = useRef([])
  recordingsRef.current = recordings

  const [points, setPoints] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY))
      return Array.isArray(saved) ? saved : []
    } catch {
      return []
    }
  })

  // Mobile navigation tab ('listen' | 'filters' | 'points')
  const [mobileTab, setMobileTab] = useState('listen')

  // Modals state
  const [selectedId, setSelectedId] = useState(null)
  const selectedPoint = points.find((p) => p.id === selectedId) || null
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
    store(ONBOARDING_KEY, '1')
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
      else if (b.selectedPoint) setSelectedId(null)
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
  const band = useRef(null)
  band.current = { lo, hi, filterMode: activeFilterMode, maxF, gainDb, channelMode, notch: notch5060, isDemo }
  const viewModeRef = useRef(viewMode)
  viewModeRef.current = viewMode

  useEffect(() => {
    if (!store(STORAGE_KEY, JSON.stringify(points))) {
      notify('Não foi possível guardar os pontos neste aparelho. Exporte o CSV antes de fechar.', 'bad')
    }
  }, [points])

  useEffect(() => engine.current?.setBand(lo, hi, activeFilterMode), [lo, hi, activeFilterMode, session])
  useEffect(() => engine.current?.setNotch(notch5060 && activeFilterMode !== 'bypass'), [notch5060, activeFilterMode, session])
  useEffect(() => engine.current?.setChannelMode(channelMode), [channelMode, session])
  useEffect(() => engine.current?.setInputGainDb(gainDb), [gainDb, session])
  useEffect(() => engine.current?.setMasterGainDb(masterGainDb), [masterGainDb, session])
  useEffect(() => {
    engine.current?.setEq(eq.bass, eq.mid, eq.treble)
    engine.current?.setBoost(eq.boost)
    store('geofone-amp', JSON.stringify(eq))
  }, [eq, session])
  // Por último: o motor começa mudo e só libera o som com os ajustes acima já aplicados.
  useEffect(() => engine.current?.setMonitor(monitor), [monitor, session])

  useEffect(
    () => () => {
      clearInterval(recordTimerRef.current)
      recordingsRef.current.forEach((c) => URL.revokeObjectURL(c.url))
    },
    [],
  )

  // O navegador solta o bloqueio de tela (e às vezes pausa o áudio) quando a página vai para o fundo.
  useEffect(() => {
    if (!running) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      keepScreenOn()
      engine.current?.ctx?.resume?.().catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [running])

  async function keepScreenOn() {
    try {
      const lock = await navigator.wakeLock?.request('screen')
      // A escuta pode ter parado enquanto o pedido estava em andamento.
      if (engine.current) wakeLock.current = lock || null
      else await lock?.release()
    } catch {
      /* wake lock is optional */
    }
  }

  async function refreshDevices() {
    try {
      const list = isNativeApp ? await listNativeInputs() : await navigator.mediaDevices?.enumerateDevices?.()
      if (!list) return
      const inputs = list.filter((d) => d.kind === 'audioinput')
      setDevices(inputs)

      // Antes da permissão do navegador os IDs vêm vazios: não dá para saber o que saiu ou entrou.
      const ids = new Set(inputs.map((d) => d.deviceId).filter(Boolean))
      if (!ids.size && inputs.length) return
      const prev = knownInputs.current
      knownInputs.current = ids
      if (runningFlag.current) return

      // Dispositivo selecionado foi desconectado: volta ao padrão do sistema.
      setDeviceId((cur) => (cur && !ids.has(cur) ? '' : cur))

      // Nova interface/sonda plugada (ex.: USB): seleciona automaticamente.
      if (prev) {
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

  // Web: os nomes dos aparelhos só aparecem depois da permissão do microfone.
  const needsPermission = !isNativeApp && devices.every((d) => !d.label)

  // Devolve false (e avisa) quando o navegador não pode liberar o microfone neste endereço.
  function canUseMic() {
    if (isNativeApp || (window.isSecureContext && navigator.mediaDevices?.getUserMedia)) return true
    setError('Abra a página por HTTPS (ou localhost) para acessar o microfone, ou utilize o Modo Demo.')
    return false
  }

  async function askMicPermission() {
    if (!canUseMic()) return closeOnboarding()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      // Lista antes de soltar o microfone: o Firefox só mostra os nomes com a captura aberta.
      await refreshDevices()
      stream.getTracks().forEach((t) => t.stop())
    } catch (err) {
      closeOnboarding()
      setError(startErrorMessage(err))
    }
  }

  async function start(demoMode = false, deviceOverride) {
    // Um toque duplo abriria dois motores de áudio, e só o último poderia ser parado.
    if (startingRef.current) return
    setError('')
    if (!demoMode && !canUseMic()) return
    startingRef.current = true
    setStarting(true)
    let e = null
    try {
      // Troca de origem com a escuta ligada: encerra por completo (inclusive salva a gravação em curso).
      if (engine.current) await stop()
      e = !demoMode && isNativeApp ? new NativeAudioEngine() : new AudioEngine()
      if (demoMode) {
        await e.startDemo(channelMode)
      } else {
        await e.start(deviceOverride ?? deviceId, channelMode)
      }
      const opened = e
      engine.current = e
      e.onTrackEnded = () => {
        if (engine.current !== opened) return
        stopRef.current?.()
        setError('A sonda/interface foi desconectada. Reconecte o cabo USB/P2 e toque em iniciar novamente.')
      }
      win.current = { key: '', from: 0, levels: [] }
      live.current = null
      // Entrada mono não tem canal 2: manter "Ch 2" deixaria o fone mudo sem explicação.
      if (e.hardwareChannels < 2) setChannelMode('mix')
      setIsDemo(demoMode)
      setInfo({
        label: e.trackLabel,
        settings: e.trackSettings,
        channels: e.hardwareChannels,
        sampleRate: e.sampleRate,
        baseLatency: e.ctx.baseLatency,
        outputLatency: e.ctx.outputLatency,
      })
      setSession((n) => n + 1)
      setRunning(true)
      if (!demoMode) refreshDevices()
      keepScreenOn()
    } catch (err) {
      // Solta o microfone se a abertura falhou no meio do caminho.
      await e?.stop().catch(() => {})
      setError(startErrorMessage(err))
    } finally {
      startingRef.current = false
      setStarting(false)
    }
  }

  function startErrorMessage(err) {
    switch (err.name) {
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return 'Entrada de áudio não encontrada. Conecte a sonda e escolha a origem do som de novo.'
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return isNativeApp
          ? 'O app está sem permissão para usar o microfone. Libere em Configurações → Apps → Geofone → Permissões.'
          : 'O navegador está sem permissão para usar o microfone. Libere no cadeado ao lado do endereço, ou teste no Modo Demo.'
      case 'NotReadableError':
      case 'TrackStartError':
        return 'O microfone está em uso por outro aplicativo ou bloqueado pelo sistema.'
      case 'OverconstrainedError':
        return 'As configurações exigidas para o microfone não são suportadas por este aparelho.'
      case 'SecurityError':
        return 'Acesso bloqueado por segurança. Acesse por um endereço HTTPS.'
      default:
        return `Não foi possível iniciar o áudio (${err.message || err.name || 'erro inesperado'}).`
    }
  }

  stopRef.current = stop

  async function stop() {
    if (recMetaRef.current) await finishRecordingSession()
    const e = engine.current
    engine.current = null
    setRunning(false)
    setIsDemo(false)
    setReadout(EMPTY_READOUT)
    wakeLock.current?.release?.().catch(() => {})
    wakeLock.current = null
    await e?.stop()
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
    let blob = null
    try {
      blob = await e?.stopRecording()
    } catch (err) {
      console.warn('Falha ao encerrar a gravação:', err)
    }
    setRecording(false)
    setRecordElapsedSec(0)
    recMetaRef.current = null

    if (!blob?.size) {
      notify('A gravação saiu vazia e não foi salva. Tente de novo.', 'bad')
      return
    }
    const ext = blob.type.includes('wav') ? 'wav' : blob.type.includes('mp4') ? 'm4a' : 'webm'
    const filename = buildRecordingFilename({
      filterMode: meta.filterMode,
      lo: meta.lo,
      hi: meta.hi,
      ext,
    })
    const clip = {
      id: Date.now(),
      filename,
      url: URL.createObjectURL(blob),
      blob,
      sizeKb: Math.max(1, Math.round(blob.size / 1024)),
      durationSec: meta.targetSec > 0 ? Math.min(meta.targetSec, elapsedSec) : elapsedSec,
      filterLabel: describeFilter(meta.filterMode, meta.lo, meta.hi),
    }
    const kept = [clip, ...recordingsRef.current]
    kept.slice(MAX_CLIPS).forEach((c) => URL.revokeObjectURL(c.url))
    setRecordings(kept.slice(0, MAX_CLIPS))
    await saveFile(blob, filename, 'Gravação salva em')
  }

  async function saveFile(blob, filename, okText) {
    try {
      notify(`${okText} ${await downloadBlob(blob, filename)}`)
    } catch (err) {
      console.warn('Falha ao salvar arquivo:', err)
      notify(`Não foi possível salvar ${filename} no aparelho.`, 'bad')
    }
  }

  async function toggleRecording() {
    const e = engine.current
    if (!e) return
    if (!recording) {
      let started = false
      try {
        started = e.startRecording()
      } catch (err) {
        console.warn('Falha ao iniciar a gravação:', err)
      }
      if (!started) {
        notify('Este navegador não consegue gravar áudio.', 'bad')
        return
      }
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
    const found = recordings.find((c) => c.id === id)
    if (found) URL.revokeObjectURL(found.url)
    setRecordings((prev) => prev.filter((c) => c.id !== id))
  }

  // O ponto é salvo na hora, com a medição deste instante. O GPS pode levar até 8 s e entra depois:
  // esperar por ele atrasava o trabalho e gravava o filtro que estivesse na tela no fim da espera.
  async function savePoint() {
    const snap = live.current
    if (!snap?.stable || justSaved) return
    setJustSaved(true)
    setTimeout(() => setJustSaved(false), 1200)

    const { filterMode: mode } = snap
    const point = {
      id: Date.now(),
      name: nextPointName(points),
      time: new Date().toISOString(),
      minDb: snap.minDb,
      curDb: snap.curDb,
      peakHz: snap.peakHz,
      lo: mode === 'bandpass' || mode === 'highpass' ? snap.lo : null,
      hi: mode === 'bandpass' || mode === 'lowpass' ? snap.hi : null,
      gainDb: snap.gainDb,
      filterMode: mode,
      material: '',
      note: '',
      ...(snap.isDemo ? { demo: true } : {}),
    }
    setPoints((prev) => [...prev, point])
    const level = `${formatMetric(pointLevelDb(point))} dB`
    const { refDb: ref } = summarizePoints(points)
    notify(
      ref == null
        ? `${point.name} salvo: ${level}`
        : `${point.name} salvo: ${level} (${formatRelativeDb(pointLevelDb(point), ref)} em relação ao 1º ponto)`,
    )

    setGpsPending((ids) => [...ids, point.id])
    const pos = await getPosition()
    if (pos) setPoints((prev) => prev.map((p) => (p.id === point.id ? { ...p, ...pos } : p)))
    setGpsPending((ids) => ids.filter((id) => id !== point.id))
  }

  function updatePoint(id, changes) {
    setPoints((prev) => prev.map((p) => (p.id === id ? { ...p, ...changes } : p)))
  }

  function exportCsv() {
    const blob = new Blob([pointsToCsv(points)], { type: 'text/csv;charset=utf-8' })
    saveFile(blob, `geofone-pontos-${fileStamp()}.csv`, 'Planilha salva em')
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
      raf = requestAnimationFrame(loop)
      const e = engine.current
      if (!e || !e.ctx) return
      const { filtDb, limiterReductionDb, sourcePeak, chDb, speakerMuted } = e.read()
      const inputDb = e.hardwareChannels >= 2 ? Math.max(chDb[0], chDb[1]) : chDb[0]
      const t = now / 1000
      const cfg = band.current
      const { lo: bLo, hi: bHi, filterMode: fMode, maxF: mF } = cfg

      // Mudou filtro, ganho ou canal: os níveis antigos não valem mais e a medição recomeça.
      // Sem isso, subir o ganho em 30 dB derrubava a intensidade em 30 dB por 3 s.
      const key = [fMode, bLo, bHi, cfg.gainDb, cfg.channelMode, cfg.notch].join('|')
      const w = win.current
      if (w.key !== key) win.current = { key, from: t + SETTLE_S, levels: [] }
      else if (t >= w.from) {
        w.levels.push({ t, db: filtDb })
        while (w.levels.length && w.levels[0].t < t - MIN_WINDOW_S) w.levels.shift()
        // Página ficou parada no fundo: só sobrou a amostra de agora, então recomeça a contagem.
        if (w.levels.length === 1) w.from = t
      }
      const { from, levels } = win.current
      const waitS = Math.min(MIN_WINDOW_S, Math.max(0, from + MIN_WINDOW_S - t))
      const minDb = percentile(levels.map((l) => l.db), 0.1)

      const binHz = e.sampleRate / e.analyserRaw.fftSize
      const spec = e.filtSpec
      const peakHz = findPeakHz(spec, binHz, bLo, bHi, MAX_ANALYSIS_HZ, fMode)
      live.current = { ...cfg, minDb, curDb: filtDb, peakHz, stable: minDb != null && waitS === 0 }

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
          // Nível sem o ganho de entrada, para valer entre pontos medidos com ganhos diferentes.
          levelDb: minDb == null ? null : minDb - cfg.gainDb,
          waitS,
          peakHz,
          clip: sourcePeak >= 0.98,
          sourcePeak,
          inputDb,
          chDb,
          limiterDb: limiterReductionDb || 0,
          speakerMuted: !!speakerMuted,
        })
      }
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [running, session])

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
      ? sourceKind === 'mic' ? 'Microfone do aparelho (só para teste)' : sourceLabel
      : 'Padrão do aparelho. Toque para escolher a sonda'

  const measuring = running && readout.waitS > 0
  const waitText = `${Math.max(1, Math.ceil(readout.waitS))} s`
  const canSave = running && !measuring && !justSaved
  const saveLabel = justSaved ? 'Ponto salvo' : measuring ? `Medindo… ${waitText}` : 'Salvar ponto'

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
            <button type="button" className="primary topbar-cta" disabled={starting} onClick={() => start(false)}>
              <IconPlay size={15} />
              <span className="cta-label-full">{starting ? 'Abrindo…' : 'Iniciar escuta'}</span>
              <span className="cta-label-short">{starting ? 'Abrindo…' : 'Escutar'}</span>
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
                <div
                  className={`intensity-fill ${measuring ? 'measuring' : ''}`}
                  style={{ '--level': `${intensityPercent(readout.levelDb)}%` }}
                />
              </div>
              <span className="meter-sub">
                {!running
                  ? 'Inicie a escuta'
                  : readout.levelDb == null
                    ? 'Medindo… fique parado'
                    : measuring
                      ? `${formatMetric(readout.levelDb)} dB · medindo, fique parado ${waitText}`
                      : `${formatMetric(readout.levelDb)} dB · menor nível em ${MIN_WINDOW_S} s, sem o ganho`}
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
                    Há uma sonda conectada, mas você está ouvindo o microfone do próprio aparelho.
                  </span>
                  <button type="button" className="btn-compact" onClick={() => setOnb({ sourceOnly: true })}>
                    Trocar para a sonda
                  </button>
                </div>
              )}
            </div>
          ) : null}

          {/* Ações de campo logo abaixo dos medidores: salvar o ponto não pode exigir rolagem */}
          <div className={`quick-action-strip ${mobileTab === 'listen' ? '' : 'mobile-hidden'}`}>
            <button type="button" className="primary quick-save-btn" disabled={!canSave} onClick={savePoint}>
              <IconPin size={16} />
              <span>{saveLabel}</span>
            </button>
            <button
              type="button"
              className={monitor ? 'sel' : 'btn-secondary'}
              aria-pressed={monitor}
              onClick={() => setMonitor(!monitor)}
            >
              {monitor && !readout.speakerMuted ? <IconHeadphones size={16} /> : <IconVolumeOff size={16} />}
              <span>{!monitor ? 'Fone mudo' : readout.speakerMuted ? 'Conecte o fone' : 'Fone ligado'}</span>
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
                  ? `Parar (${formatRecordingTime(recordDurationSec > 0 ? recordDurationSec - recordElapsedSec : recordElapsedSec)})`
                  : recordDurationSec > 0
                    ? `Gravar ${recordDurationSec} s`
                    : 'Gravar'}
              </span>
            </button>
          </div>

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
              starting={starting}
              isDemo={isDemo}
              onStartMic={() => start(false)}
              onStartDemo={() => start(true)}
            />

            {/* Master Output Gain / Volume Control */}
            <div className={`master-gain-bar ${!monitor ? 'is-muted' : ''}`}>
              <div className="master-gain-head">
                <div className="master-gain-title-group">
                  <span className="master-gain-title">Volume do fone</span>
                  {readout.limiterDb < -0.5 && (
                    <span className="limiter-badge" title="Proteção auditiva ativa limitando picos">
                      Limitando {formatMetric(readout.limiterDb)} dB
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
                aria-label="Volume do fone em dB"
                onChange={(e) => setMasterGainDb(+e.target.value)}
              />
              <div className="master-gain-scale" aria-hidden="true">
                <span>Mudo</span>
                <span className="at-zero">0 dB</span>
                <span>+24 dB</span>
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
                    aria-pressed={eq.boost}
                    onClick={() => setEq((v) => ({ ...v, boost: !v.boost }))}
                    title="Comprime o sinal: sons fracos da sonda ficam mais altos e os picos não estouram"
                  >
                    Realçar som fraco: {eq.boost ? 'Ligado' : 'Desligado'}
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

            <details className="fold">
              <summary>
                Gravações{recordings.length > 0 ? ` (${recordings.length})` : ''}{' '}
                <span className="fold-hint">duração e arquivos</span>
              </summary>
            {/* Timed Filtered Audio Recording Card */}
            <section className="panel recording-panel" aria-label="Gravação de áudio filtrado por tempo definido">
              <div className="recording-head">
                <div className="panel-heading-group">
                  <h3 className="panel-title">Duração da gravação</h3>
                  <span className="panel-meta">
                    {recording
                      ? `Capturando: ${describeFilter(recMetaRef.current?.filterMode || activeFilterMode, recMetaRef.current?.lo ?? lo, recMetaRef.current?.hi ?? hi)}`
                      : `Grava o som já filtrado (${describeFilter(activeFilterMode, lo, hi)})`}
                  </span>
                </div>

                <div className="segmented-group recording-durations" role="group" aria-label="Duração da gravação">
                  {RECORDING_DURATIONS.map((d) => (
                    <button
                      key={d.seconds}
                      type="button"
                      className={`seg-btn ${recordDurationSec === d.seconds ? 'active' : ''}`}
                      aria-pressed={recordDurationSec === d.seconds}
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
                            {clip.filterLabel} · {formatMetric(clip.durationSec)} s · {clip.sizeKb} KB
                          </span>
                        </div>
                        <div className="recording-clip-actions">
                          <button
                            type="button"
                            className="btn-compact"
                            onClick={() => saveFile(clip.blob, clip.filename, 'Gravação salva em')}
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
              canSave={canSave}
              saveLabel={saveLabel}
              gpsPending={gpsPending}
              onSavePoint={savePoint}
              onExportCsv={exportCsv}
              onRequestClear={() => setConfirmState({ open: true, type: 'clear', point: null })}
              onSelectPoint={(p) => setSelectedId(p.id)}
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
                <h2 className="panel-title">Filtros e ganho</h2>
                <span className="panel-meta">Filtro atual: {describeFilter(activeFilterMode, lo, hi)}</span>
              </div>
            </div>

            <h3 className="group-label">Tipo de cano</h3>
            <div className="preset-grid" role="group" aria-label="Perfis de tubulação">
              {Object.entries(PRESETS).map(([k, p]) => (
                <button
                  key={k}
                  type="button"
                  className={`preset-btn ${preset === k && filterMode === 'bandpass' ? 'sel' : ''}`}
                  aria-pressed={preset === k && filterMode === 'bandpass'}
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

            <h3 className="group-label">O que cortar</h3>
            <div className="filter-mode-group" role="group" aria-label="Tipo de filtro digital">
              {FILTER_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`seg-btn ${filterMode === m.id ? 'active' : ''}`}
                  aria-pressed={filterMode === m.id}
                  onClick={() => setFilterMode(m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <p className="group-hint">{FILTER_MODES.find((m) => m.id === filterMode)?.hint}</p>

            <div className="sliders-stack">
              <label className={`slider-field ${!hpEnabled ? 'is-disabled' : ''}`}>
                <div className="range-label-row">
                  <span>Cortar graves abaixo de</span>
                  <span className="range-val">{hpEnabled ? `${lo} Hz` : 'Desligado'}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max={FREQ_SLIDER_STEPS}
                  step="1"
                  value={freqToSlider(lo, ...LO_RANGE)}
                  aria-valuetext={`${lo} Hz`}
                  disabled={!hpEnabled}
                  aria-label="Cortar graves abaixo de (Hz)"
                  onChange={(e) => {
                    setPreset('custom')
                    const next = clampBand(lo, hi, 'lo', sliderToFreq(+e.target.value, ...LO_RANGE), MIN_BAND_RATIO, filterMode)
                    setLo(next.lo)
                    setHi(next.hi)
                  }}
                />
              </label>

              <label className={`slider-field ${!lpEnabled ? 'is-disabled' : ''}`}>
                <div className="range-label-row">
                  <span>Cortar agudos acima de</span>
                  <span className="range-val">{lpEnabled ? `${hi} Hz` : 'Desligado'}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max={FREQ_SLIDER_STEPS}
                  step="1"
                  value={freqToSlider(hi, ...HI_RANGE)}
                  aria-valuetext={`${hi} Hz`}
                  disabled={!lpEnabled}
                  aria-label="Cortar agudos acima de (Hz)"
                  onChange={(e) => {
                    setPreset('custom')
                    const next = clampBand(lo, hi, 'hi', sliderToFreq(+e.target.value, ...HI_RANGE), MIN_BAND_RATIO, filterMode)
                    setLo(next.lo)
                    setHi(next.hi)
                  }}
                />
              </label>

              <label className="slider-field">
                <div className="range-label-row">
                  <span>Ganho da sonda (entrada)</span>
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

            <div className="filter-extras">
              <button
                type="button"
                className={`seg-btn ${notch5060 ? 'active' : ''}`}
                aria-pressed={notch5060}
                onClick={() => setNotch5060(!notch5060)}
              >
                Tirar zumbido da rede (50/60 Hz): {notch5060 ? 'ligado' : 'desligado'}
              </button>
              <button
                type="button"
                className="seg-btn"
                disabled={!readout.peakHz}
                onClick={() => {
                  // Faixa de 2/3 de oitava centrada no pico (1/3 de oitava para cada lado).
                  const p = Math.round(readout.peakHz)
                  setLo(Math.max(20, Math.round(p / MIN_BAND_RATIO)))
                  setHi(Math.min(8000, Math.round(p * MIN_BAND_RATIO)))
                  setPreset('custom')
                  setFilterMode('bandpass')
                }}
              >
                Focar na frequência mais forte{readout.peakHz ? ` (${Math.round(readout.peakHz)} Hz)` : ''}
              </button>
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
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') setAbHold(true)
              }}
              onKeyUp={() => setAbHold(false)}
              onBlur={() => setAbHold(false)}
              onContextMenu={(e) => e.preventDefault()}
            >
              {abHold ? 'Ouvindo sem filtro' : 'Segure para ouvir sem filtro'}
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
                    aria-pressed={channelMode === key}
                    disabled={running && key !== 'mix' && info?.channels < 2}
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
          aria-current={mobileTab === 'listen' ? 'page' : undefined}
          onClick={() => setMobileTab('listen')}
        >
          <IconWaves size={18} />
          <span>Escuta</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-item ${mobileTab === 'filters' ? 'active' : ''}`}
          aria-current={mobileTab === 'filters' ? 'page' : undefined}
          onClick={() => setMobileTab('filters')}
        >
          <IconSliders size={18} />
          <span>Filtros</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-item ${mobileTab === 'points' ? 'active' : ''}`}
          aria-current={mobileTab === 'points' ? 'page' : undefined}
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
        gpsPending={gpsPending.includes(selectedId)}
        onDelete={(p) => {
          setSelectedId(null)
          setConfirmState({ open: true, type: 'delete', point: p })
        }}
        onClose={() => setSelectedId(null)}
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
        currentDeviceId={deviceId}
        needsPermission={needsPermission}
        autoMutesSpeaker={isNativeApp}
        onRefreshDevices={refreshDevices}
        onAskPermission={askMicPermission}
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

      <div className="toast-region" role="status" aria-live="polite">
        {toast && (
          <div key={toast.id} className={`toast ${toast.tone}`}>
            {toast.text}
          </div>
        )}
      </div>
    </div>
  )
}
