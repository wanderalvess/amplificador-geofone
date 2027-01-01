import { Capacitor, registerPlugin } from '@capacitor/core'
import { computeChannelGains, dbToLinearGain, resolveFilterCutoffs } from './utils/acoustics'

// Motor de áudio do APK: captura, filtros e saída rodam em Java (android/.../audio/).
// A WebView só recebe espectro e níveis prontos (~30 quadros/s). Mesma API do AudioEngine web.
export const NativeAudio = registerPlugin('NativeAudio')
export const isNativeApp = Capacitor.isNativePlatform()

const FFT_SIZE = 8192
const FLOOR_DB = -200

function decodeInto(b64, target) {
  const s = atob(b64)
  const bytes = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i)
  const src = new Float32Array(bytes.buffer)
  target.set(src.length > target.length ? src.subarray(0, target.length) : src)
}

export function base64ToBytes(b64) {
  const s = atob(b64)
  const bytes = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i)
  return bytes
}

export async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000))
  return btoa(s)
}

export async function saveFileNative(blob, filename) {
  const base64 = await blobToBase64(blob)
  return NativeAudio.saveToDownloads({ filename, base64, mime: blob.type || 'application/octet-stream' })
}

export async function listNativeInputs() {
  const { devices } = await NativeAudio.listInputs()
  return devices
}

export class NativeAudioEngine {
  constructor() {
    this.ctx = null
    this.hardwareChannels = 1
    this.channelMode = 'mix'
    this.analyserRaw = { fftSize: FFT_SIZE }
    this.rawSpec = new Float32Array(FFT_SIZE / 2).fill(FLOOR_DB)
    this.filtSpec = new Float32Array(FFT_SIZE / 2).fill(FLOOR_DB)
    this.rawTime = new Float32Array(2048)
    this.filtTime = new Float32Array(2048)
    this.last = { rawPeak: 0, sourcePeak: 0, chDb: [-150, -150], filtDb: -150, limiterReductionDb: 0 }
    this.subs = []
  }

  async start(deviceId, channelMode = 'mix') {
    this.channelMode = channelMode
    this.subs.push(await NativeAudio.addListener('frame', (f) => this._onFrame(f)))
    this.subs.push(await NativeAudio.addListener('trackEnded', () => this.onTrackEnded?.()))
    let info
    try {
      info = await NativeAudio.start({ deviceId: deviceId || '' })
    } catch (err) {
      this.subs.forEach((s) => s.remove())
      this.subs = []
      const e = new Error(err?.message || 'Falha ao abrir a entrada de áudio')
      e.name = err?.code || 'NotReadableError'
      throw e
    }
    this.hardwareChannels = info.channels
    this._sampleRate = info.sampleRate
    this.trackLabel = info.label
    // Só a fonte UNPROCESSED garante áudio sem tratamento; nas outras o Android não informa.
    const processing = info.source === 'unprocessed' ? false : undefined
    this.trackSettings = {
      echoCancellation: processing,
      noiseSuppression: processing,
      autoGainControl: processing,
      voiceIsolation: processing,
      sampleRate: info.sampleRate,
      channelCount: info.channels,
      audioSource: info.source,
    }
    this.ctx = { sampleRate: info.sampleRate, baseLatency: info.inputLatency, outputLatency: info.outputLatency }
    this.setChannelMode(channelMode)
  }

  get sampleRate() {
    return this._sampleRate || 48000
  }

  _set(p) {
    if (this.ctx) NativeAudio.setParams(p).catch(() => {})
  }

  setChannelMode(mode) {
    this.channelMode = mode
    const { left, right } = computeChannelGains(mode, this.hardwareChannels)
    this._set({ chLeft: left, chRight: right })
  }

  setNotch(active) {
    this._set({ notch: !!active })
  }

  setBand(lo, hi, filterModeOrBypass = 'bandpass') {
    const { hpHz, lpHz } = resolveFilterCutoffs(filterModeOrBypass, lo, hi, this.sampleRate / 2)
    this._set({ hpHz, lpHz })
  }

  setInputGainDb(db) {
    this._set({ inputGain: Math.pow(10, db / 20) })
  }

  setVolume(v) {
    this._set({ master: Math.max(0, v) })
  }

  setMasterGainDb(db) {
    this._set({ master: dbToLinearGain(db) })
  }

  setEq(bassDb, midDb, trebleDb) {
    this._set({ eqBass: bassDb, eqMid: midDb, eqTreble: trebleDb })
  }

  setBoost(on) {
    this._set({ boost: !!on })
  }

  setMonitor(on) {
    this._set({ monitor: on ? 1 : 0 })
  }

  _onFrame(f) {
    decodeInto(f.rawSpec, this.rawSpec)
    decodeInto(f.filtSpec, this.filtSpec)
    decodeInto(f.rawTime, this.rawTime)
    decodeInto(f.filtTime, this.filtTime)
    this.last = {
      rawPeak: f.rawPeak,
      sourcePeak: f.sourcePeak,
      chDb: [f.ch0, f.ch1],
      filtDb: f.filtDb,
      limiterReductionDb: f.limiterDb,
      speakerMuted: !!f.speakerMuted,
    }
  }

  read() {
    return this.last
  }

  startRecording() {
    if (!this.ctx) return false
    NativeAudio.startRecording().catch(() => {})
    return true
  }

  async stopRecording() {
    const r = await NativeAudio.stopRecording()
    if (!r?.base64) return null
    return new Blob([base64ToBytes(r.base64)], { type: r.mime || 'audio/wav' })
  }

  async stop() {
    this.subs.forEach((s) => s.remove())
    this.subs = []
    await NativeAudio.stop().catch(() => {})
    this.ctx = null
  }
}
