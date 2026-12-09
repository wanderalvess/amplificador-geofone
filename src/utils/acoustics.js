export const PRESETS = {
  pvc: { label: 'PVC / plástico', lo: 100, hi: 800, mode: 'bandpass' },
  pvcLow: { label: 'PVC baixa pressão', lo: 40, hi: 350, mode: 'bandpass' },
  metal: { label: 'Cano metálico', lo: 500, hi: 2000, mode: 'bandpass' },
  solo: { label: 'Escuta no solo', lo: 100, hi: 1500, mode: 'bandpass' },
  orifice: { label: 'Furo alta pressão', lo: 800, hi: 3500, mode: 'bandpass' },
  custom: { label: 'Personalizado', lo: 200, hi: 1200, mode: 'bandpass' },
}

export const LEAK_SIGNATURES = [
  {
    id: 'pvcLow',
    title: 'PVC / PEAD Enterrado (Longa Distância ou Baixa Pressão)',
    bandLabel: '40 – 350 Hz',
    lo: 40,
    hi: 350,
    mode: 'bandpass',
    behavior: 'O plástico absorve agudos rapidamente (amortecimento viscoelástico), restando energia grave no fluido.',
  },
  {
    id: 'pvc',
    title: 'PVC / Plástico (Escuta Próxima ao Ponto)',
    bandLabel: '100 – 800 Hz',
    lo: 100,
    hi: 800,
    mode: 'bandpass',
    behavior: 'Turbulência do jato na terra próxima à tubulação gera faixa média estável.',
  },
  {
    id: 'metal',
    title: 'Tubo Metálico (Ferro Fundido, Aço, Cobre)',
    bandLabel: '500 – 2000 Hz',
    lo: 500,
    hi: 2000,
    mode: 'bandpass',
    behavior: 'Paredes rígidas propagam vibrações médias e agudas por dezenas de metros com baixa atenuação.',
  },
  {
    id: 'orifice',
    title: 'Furo Pequeno / Alta Pressão (Pinhole)',
    bandLabel: '800 – 3500 Hz',
    lo: 800,
    hi: 3500,
    mode: 'bandpass',
    behavior: 'Orifícios estreitos sob alta pressão produzem chiado fino deslocado para frequências agudas.',
  },
  {
    id: 'crack',
    title: 'Trinca Longitudinal / Vazamento em Junta',
    bandLabel: 'Low-Pass < 500 Hz',
    lo: 40,
    hi: 500,
    mode: 'lowpass',
    behavior: 'Aberturas longas ou juntas soltas têm fluxo mais livre e assinatura concentrada nos graves.',
  },
]

export const SCALE_OPTIONS = [1500, 3000, 6000]
export const MIN_WINDOW_S = 3
export const STORAGE_KEY = 'geofone-mvp-points'

export function percentile(values, p) {
  if (!values || !values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))
  return sorted[idx]
}

export function colorForDb(db) {
  const v = Math.max(0, Math.min(1, (db + 120) / 90))
  const hue = 240 - v * 240
  return `hsl(${hue}, 100%, ${15 + v * 45}%)`
}

export function formatMetric(v, decimals = 1) {
  return v == null || !Number.isFinite(v) ? '—' : v.toFixed(decimals)
}

export const FILTER_MODES = [
  { id: 'bandpass', label: 'Faixa', hint: 'Ouve só a faixa escolhida (corta graves e agudos)' },
  { id: 'highpass', label: 'Corta graves', hint: 'Remove roncos de trânsito, passos e vento' },
  { id: 'lowpass', label: 'Corta agudos', hint: 'Remove chiados agudos' },
  { id: 'bypass', label: 'Sem filtro', hint: 'Som direto da sonda' },
]

// Largura mínima da faixa: 1/3 de oitava (hi >= lo * 1,26).
// Faixas mais estreitas que isso não isolam nada com um filtro de 8ª ordem:
// o meio da faixa perde volume e as frequências vizinhas passam.
export const MIN_BAND_RATIO = Math.pow(2, 1 / 3)

export function clampBand(lo, hi, changed, value, minRatio = MIN_BAND_RATIO, filterMode = 'bandpass') {
  if (changed === 'lo') {
    const maxLo = filterMode === 'highpass' ? 4000 : Math.min(4000, Math.floor(hi / minRatio))
    const nextLo = Math.max(20, Math.min(value, maxLo))
    const nextHi = Math.max(hi, Math.min(8000, Math.ceil(nextLo * minRatio)))
    return { lo: nextLo, hi: nextHi }
  }
  const minHi = filterMode === 'lowpass' ? 100 : Math.max(100, Math.ceil(lo * minRatio))
  const nextHi = Math.min(8000, Math.max(value, minHi))
  const nextLo = Math.min(lo, Math.max(20, Math.floor(nextHi / minRatio)))
  return { lo: nextLo, hi: nextHi }
}

export function resolveFilterCutoffs(filterMode = 'bandpass', lo = 100, hi = 800, nyquist = 24000) {
  const mode = filterMode === true ? 'bypass' : filterMode === false ? 'bandpass' : filterMode
  const safeNyq = Math.max(200, nyquist * 0.99)
  if (mode === 'bypass') {
    return { mode: 'bypass', hpHz: 10, lpHz: safeNyq, hpActive: false, lpActive: false }
  }
  if (mode === 'highpass') {
    return { mode: 'highpass', hpHz: lo, lpHz: safeNyq, hpActive: true, lpActive: false }
  }
  if (mode === 'lowpass') {
    return { mode: 'lowpass', hpHz: 10, lpHz: hi, hpActive: false, lpActive: true }
  }
  return { mode: 'bandpass', hpHz: lo, lpHz: hi, hpActive: true, lpActive: true }
}

export function getEffectiveBandRange(filterMode = 'bandpass', lo = 100, hi = 800, maxF = 3000) {
  const mode = filterMode === true ? 'bypass' : filterMode === false ? 'bandpass' : filterMode
  if (mode === 'bypass') return null
  if (mode === 'highpass') return [Math.min(lo, maxF), maxF]
  if (mode === 'lowpass') return [0, Math.min(hi, maxF)]
  return [Math.min(lo, maxF), Math.min(hi, maxF)]
}

export function butterworth8AttenuationDb(freq, filterMode = 'bandpass', lo = 100, hi = 800) {
  if (!Number.isFinite(freq) || freq <= 0) return -120
  const { hpActive, lpActive, hpHz, lpHz } = resolveFilterCutoffs(filterMode, lo, hi)
  let db = 0
  if (hpActive) {
    const ratio = hpHz / freq
    db += -10 * Math.log10(1 + Math.pow(ratio, 16))
  }
  if (lpActive) {
    const ratio = freq / lpHz
    db += -10 * Math.log10(1 + Math.pow(ratio, 16))
  }
  return Math.max(-120, db)
}

export function findPeakHz(spec, binHz, lo, hi, maxF, filterModeOrBypass) {
  if (!spec || !spec.length || !binHz) return null
  const mode = filterModeOrBypass === true ? 'bypass' : filterModeOrBypass === false ? 'bandpass' : (filterModeOrBypass || 'bandpass')
  const fLo = mode === 'bypass' || mode === 'lowpass' ? 20 : lo
  const fHi = mode === 'bypass' || mode === 'highpass' ? maxF : Math.min(hi, maxF)
  const startBin = Math.max(1, Math.round(fLo / binHz))
  const endBin = Math.min(spec.length - 1, Math.round(fHi / binHz))
  if (endBin < startBin) return startBin * binHz

  let peakBin = startBin
  for (let i = startBin; i <= endBin; i++) {
    if (spec[i] > spec[peakBin]) peakBin = i
  }
  return peakBin * binHz
}

// Nível do ponto descontando o ganho de entrada usado na hora: assim um ponto medido
// com ganho maior não "vence" só por causa do ganho.
export function pointLevelDb(p) {
  if (!p || p.minDb == null || !Number.isFinite(p.minDb)) return null
  return p.minDb - (Number.isFinite(p.gainDb) ? p.gainDb : 0)
}

function bandKey(p) {
  return `${p.filterMode || (p.lo || p.hi ? 'bandpass' : 'bypass')}:${p.lo ?? ''}-${p.hi ?? ''}`
}

export function summarizePoints(points) {
  const valid = (points || []).filter((p) => pointLevelDb(p) != null)
  if (!valid.length) {
    return { validCount: 0, minDb: null, maxDb: null, strongestId: null, refId: null, refDb: null, mixedFilters: false }
  }
  let minDb = Infinity
  let maxDb = -Infinity
  let strongestId = null
  for (const p of valid) {
    const db = pointLevelDb(p)
    if (db < minDb) minDb = db
    if (db > maxDb) {
      maxDb = db
      strongestId = p.id
    }
  }
  const ref = valid[0]
  const mixedFilters = valid.some((p) => bandKey(p) !== bandKey(ref))
  return { validCount: valid.length, minDb, maxDb, strongestId, refId: ref.id, refDb: pointLevelDb(ref), mixedFilters }
}

// Estado do sinal que chega da sonda/interface (nível RMS antes do ganho, em dBFS).
// Abaixo de ~-85 dBFS é praticamente o ruído digital da interface: nada conectado.
export const INPUT_SILENT_DB = -85
export const INPUT_WEAK_DB = -65

export function classifyInputSignal(db, sourcePeak = 0) {
  if (db == null || !Number.isFinite(db)) return { state: 'idle', label: '—', hint: '' }
  if (sourcePeak >= 0.98) {
    return { state: 'clip', label: 'Saturando', hint: 'Baixe o volume da interface ou afaste a sonda de batidas' }
  }
  if (db < INPUT_SILENT_DB) {
    return { state: 'none', label: 'Sem sinal', hint: 'Confira o cabo da sonda, a entrada escolhida e o canal' }
  }
  if (db < INPUT_WEAK_DB) {
    return { state: 'weak', label: 'Sinal fraco', hint: 'Normal em silêncio; se não mudar ao bater na sonda, aumente o ganho' }
  }
  return { state: 'good', label: 'Chegando bem', hint: '' }
}

// Em entradas estéreo, se só um canal tem sinal, sugere usar só ele
// (a soma L+R com um canal vazio só acrescenta ruído e perde 3 dB).
export function suggestChannel(chDb, hardwareChannels = 1) {
  if (hardwareChannels < 2 || !chDb || chDb.length < 2) return null
  const [l, r] = chDb
  if (!Number.isFinite(l) || !Number.isFinite(r)) return null
  if (l - r >= 15 && r < INPUT_SILENT_DB) return 'left'
  if (r - l >= 15 && l < INPUT_SILENT_DB) return 'right'
  return null
}

export function describePointFilter(p) {
  const mode = p.filterMode || (p.lo && p.hi ? 'bandpass' : p.lo ? 'highpass' : p.hi ? 'lowpass' : 'bypass')
  if (mode === 'bypass') return 'Sem filtro'
  if (mode === 'highpass') return `> ${p.lo} Hz`
  if (mode === 'lowpass') return `< ${p.hi} Hz`
  return `${p.lo}–${p.hi} Hz`
}

export function formatRelativeDb(db, refDb) {
  if (db == null || refDb == null) return '—'
  const d = db - refDb
  if (Math.abs(d) < 0.05) return '0 dB'
  return `${d > 0 ? '+' : ''}${d.toFixed(1)} dB`
}

// Converte o nível mínimo (dB) numa barra de 0 a 100% para leitura rápida em campo.
export function intensityPercent(db, floorDb = -100, ceilDb = -20) {
  if (db == null || !Number.isFinite(db)) return 0
  return Math.max(0, Math.min(100, ((db - floorDb) / (ceilDb - floorDb)) * 100))
}

function escapeCsvCell(val) {
  const str = val == null ? '' : String(val)
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function pointsToCsv(points) {
  const cols = ['name', 'time', 'minDb', 'curDb', 'peakHz', 'lo', 'hi', 'gainDb', 'lat', 'lon', 'acc', 'material', 'note']
  const rows = (points || []).map((p) => cols.map((c) => escapeCsvCell(p[c])).join(','))
  return [cols.join(','), ...rows].join('\n')
}

export const CHANNEL_MODES = {
  mix: { label: 'Soma (L+R)', short: 'L+R' },
  left: { label: 'Canal 1 (Esq)', short: 'Ch 1' },
  right: { label: 'Canal 2 (Dir)', short: 'Ch 2' },
}

export function computeChannelGains(mode, hardwareChannels = 1) {
  if (hardwareChannels < 2) {
    // Mono input: route channel 0 at unity unless user explicitly isolates channel 2
    if (mode === 'right') return { left: 0, right: 1 }
    return { left: 1, right: 0 }
  }
  if (mode === 'left') return { left: 1, right: 0 }
  if (mode === 'right') return { left: 0, right: 1 }
  // Equal-power stereo sum (-3 dB per channel)
  return { left: 0.707, right: 0.707 }
}

export function classifyInputDevice(label = '') {
  const s = label.toLowerCase()
  if (!s) return 'Padrão do Sistema'
  if (s.includes('simulador')) return 'Simulação Digital'
  if (s.includes('bluetooth') || s.includes('hands-free') || s.includes('airpods') || s.includes('headset bt')) {
    return 'Bluetooth (não recomendado p/ baixa freq.)'
  }
  if (s.includes('irig') || s.includes('trrs') || s.includes('headset') || s.includes('line in') || s.includes('p2') || s.includes('jack')) {
    return 'P2 / P3 / Interface Analógica'
  }
  if (s.includes('usb') || s.includes('scarlett') || s.includes('behringer') || s.includes('umc') || s.includes('focusrite') || s.includes('audio codec') || s.includes('pnp')) {
    return 'Interface / Microfone USB'
  }
  if (s.includes('built-in') || s.includes('interno') || s.includes('internal') || s.includes('macbook') || s.includes('array')) {
    return 'Microfone Interno'
  }
  return 'Entrada de Áudio Externa'
}

export const VIEW_MODES = [
  { id: 'all', label: 'Tudo' },
  { id: 'waveform', label: 'Onda' },
  { id: 'spectrum', label: 'Espectro' },
]

export function findTriggerIndex(samples, maxSearch = 512) {
  if (!samples || samples.length < 2) return 0
  const limit = Math.min(samples.length - 1, Math.max(1, maxSearch))
  for (let i = 1; i < limit; i++) {
    if (samples[i - 1] < 0 && samples[i] >= 0) {
      return i
    }
  }
  return 0
}

export function computeWaveformStats(samples) {
  if (!samples || !samples.length) {
    return { peak: 0, min: 0, max: 0, rms: 0, peakToPeak: 0, clipping: false }
  }
  let min = Infinity
  let max = -Infinity
  let sumSq = 0
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]
    if (s < min) min = s
    if (s > max) max = s
    sumSq += s * s
  }
  const peak = Math.max(Math.abs(min), Math.abs(max))
  const rms = Math.sqrt(sumSq / samples.length)
  return {
    peak,
    min,
    max,
    rms,
    peakToPeak: max - min,
    clipping: peak >= 0.98,
  }
}

export function computeAutoScale(peak) {
  if (!Number.isFinite(peak) || peak <= 0) return 8
  if (peak >= 0.5) return 1
  if (peak >= 0.25) return 2
  if (peak >= 0.12) return 4
  if (peak >= 0.05) return 8
  return 16
}

export const MASTER_GAIN_MIN_DB = -40
export const MASTER_GAIN_MAX_DB = 24
export const MASTER_GAIN_DEFAULT_DB = -10

export function dbToLinearGain(db, muteFloorDb = MASTER_GAIN_MIN_DB) {
  if (!Number.isFinite(db) || db <= muteFloorDb) return 0
  const clamped = Math.min(MASTER_GAIN_MAX_DB, db)
  return Math.pow(10, clamped / 20)
}

export function formatMasterGain(db, muteFloorDb = MASTER_GAIN_MIN_DB) {
  if (!Number.isFinite(db) || db <= muteFloorDb) return 'Mudo (-∞)'
  const clamped = Math.min(MASTER_GAIN_MAX_DB, db)
  const pct = Math.round(dbToLinearGain(clamped, muteFloorDb) * 100)
  const sign = clamped > 0 ? '+' : ''
  return `${sign}${clamped} dB (${pct}%)`
}

export const RECORDING_DURATIONS = [
  { seconds: 5, label: '5s' },
  { seconds: 10, label: '10s' },
  { seconds: 15, label: '15s' },
  { seconds: 30, label: '30s' },
  { seconds: 60, label: '60s' },
  { seconds: 0, label: 'Livre' },
]

export function formatRecordingTime(totalSeconds) {
  const s = Math.max(0, Math.ceil(Number.isFinite(totalSeconds) ? totalSeconds : 0))
  const mins = Math.floor(s / 60)
  const secs = s % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function buildRecordingFilename({ filterMode = 'bandpass', lo = 100, hi = 800, ext = 'webm', timestamp } = {}) {
  const stamp = (timestamp || new Date().toISOString()).replace(/[:.]/g, '-')
  let tag = filterMode
  if (filterMode === 'bandpass') tag = `bandpass-${lo}-${hi}Hz`
  else if (filterMode === 'highpass') tag = `highpass-${lo}Hz`
  else if (filterMode === 'lowpass') tag = `lowpass-${hi}Hz`
  else tag = 'bypass'
  return `geofone-${tag}-${stamp}.${ext}`
}


