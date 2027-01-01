import { MASTER_GAIN_DEFAULT_DB, computeChannelGains, dbToLinearGain, resolveFilterCutoffs } from './utils/acoustics'

// resume() pode nunca responder (iOS fora de um toque): não deixa a tela presa em "Abrindo…".
async function resumeContext(ctx) {
  if (ctx.state !== 'suspended') return
  await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1500))])
}

// Signal chain:
// mic/USB/P2 -> [ChannelSplitter(L,R) -> chGain(L,R)] -> inputGain -> [analyserRaw]
//                                                                  -> HP x4 -> LP x4 -> [analyserFilt] -> volume -> limiter -> clipper -> fone
export class AudioEngine {
  constructor() {
    this.ctx = null
    this.stream = null
    this.recorder = null
    this.hardwareChannels = 1
    this.channelMode = 'mix'
  }

  async start(deviceId, channelMode = 'mix') {
    this.channelMode = channelMode

    // iOS Safari 16.4+: reset audioSession before getUserMedia, then lock to play-and-record
    if (typeof navigator !== 'undefined' && navigator.audioSession) {
      try {
        navigator.audioSession.type = 'auto'
      } catch {
        /* ignore */
      }
    }

    const rawConstraints = {
      // Leak noise is stationary broadband noise: OS voice processing would erase it.
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      voiceIsolation: false,
      channelCount: { ideal: 2 },
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...rawConstraints,
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        },
      })
    } catch (err) {
      // Permissão negada: tentar de novo só abriria o mesmo pedido mais três vezes.
      if (err.name === 'NotAllowedError' || err.name === 'SecurityError') throw err
      console.warn('Falha ao abrir dispositivo exato, tentando modo compatibilidade:', err)
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...rawConstraints,
            ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
          },
        })
      } catch {
        try {
          this.stream = await navigator.mediaDevices.getUserMedia({
            audio: rawConstraints,
          })
        } catch {
          this.stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
          })
        }
      }
    }

    if (typeof navigator !== 'undefined' && navigator.audioSession) {
      try {
        navigator.audioSession.type = 'play-and-record'
      } catch {
        /* ignore */
      }
    }

    const track = this.stream.getAudioTracks()[0]
    this.trackSettings = track.getSettings()
    this.trackLabel = track.label
    this.hardwareChannels = this.trackSettings?.channelCount || 1

    // Detecta desconexão (cabo USB/P2 removido) para a UI poder avisar em vez de ficar muda.
    track.addEventListener('ended', () => this.onTrackEnded?.())

    // Usa a taxa nativa da interface: evita reamostragem (chiado/estalos) e erro no Firefox.
    const rate = this.trackSettings?.sampleRate
    const ctxOpts = { latencyHint: 'interactive' }
    let ctx
    try {
      ctx = new AudioContext(rate && rate >= 22050 && rate <= 192000 ? { ...ctxOpts, sampleRate: rate } : ctxOpts)
    } catch {
      ctx = new AudioContext(ctxOpts)
    }
    this.ctx = ctx
    await resumeContext(ctx)

    const src = ctx.createMediaStreamSource(this.stream)
    // Use actual source channelCount if track.getSettings didn't report it
    if (!this.trackSettings?.channelCount && src.channelCount) {
      this.hardwareChannels = src.channelCount
    }
    this._initGraph(ctx, src)
  }

  async startDemo(channelMode = 'mix') {
    this.isDemo = true
    this.channelMode = channelMode
    this.hardwareChannels = 2
    this.trackLabel = 'Simulador Acústico (Vazamento PVC/Metálico)'
    this.trackSettings = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      voiceIsolation: false,
      sampleRate: 48000,
      channelCount: 2,
    }

    const ctx = new AudioContext({ latencyHint: 'interactive' })
    this.ctx = ctx
    await resumeContext(ctx)

    // Synthesize stereo pipe leak: Ch1 = 540 Hz + pink noise, Ch2 = 1120 Hz + pink noise
    const len = ctx.sampleRate * 4
    const buf = ctx.createBuffer(2, len, ctx.sampleRate)
    for (let c = 0; c < 2; c++) {
      const ch = buf.getChannelData(c)
      let b0 = 0, b1 = 0, b2 = 0
      const fMain = c === 0 ? 540 : 1120
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1
        b0 = 0.99765 * b0 + w * 0.099046
        b1 = 0.96300 * b1 + w * 0.2965164
        b2 = 0.57000 * b2 + w * 1.0526913
        const t = i / ctx.sampleRate
        const resonance = 0.03 * Math.sin(2 * Math.PI * fMain * t)
        ch[i] = ((b0 + b1 + b2 + w * 0.1848) * 0.035) + resonance
      }
    }

    const bufSrc = ctx.createBufferSource()
    bufSrc.buffer = buf
    bufSrc.loop = true

    const lfo = ctx.createOscillator()
    lfo.frequency.value = 0.35
    const lfoGain = ctx.createGain()
    lfoGain.gain.value = 0.15
    const modGain = ctx.createGain()
    modGain.gain.value = 0.85
    lfo.connect(lfoGain).connect(modGain.gain)

    const dest = ctx.createMediaStreamDestination()
    this.stream = dest.stream

    bufSrc.connect(modGain)
    modGain.connect(dest)
    bufSrc.start()
    lfo.start()
    this.demoNodes = [bufSrc, lfo]

    this._initGraph(ctx, modGain)
  }

  _initGraph(ctx, src) {
    this.splitter = ctx.createChannelSplitter(2)
    this.chLeftGain = ctx.createGain()
    this.chRightGain = ctx.createGain()
    this.inputGain = ctx.createGain()

    src.connect(this.splitter)
    this.splitter.connect(this.chLeftGain, 0)
    this.splitter.connect(this.chRightGain, 1)

    // Medidores por canal ANTES de qualquer ganho: mostram se a sonda está chegando
    // de verdade em cada canal e se a própria interface está saturando.
    this.chAnalysers = [0, 1].map((ch) => {
      const a = ctx.createAnalyser()
      a.fftSize = 2048
      this.splitter.connect(a, ch)
      return a
    })
    this.chTime = new Float32Array(2048)
    this.chLeftGain.connect(this.inputGain)
    this.chRightGain.connect(this.inputGain)

    this.setChannelMode(this.channelMode)

    this.analyserRaw = ctx.createAnalyser()
    this.analyserRaw.fftSize = 8192
    this.analyserRaw.smoothingTimeConstant = 0.5
    this.analyserRaw.minDecibels = -130
    this.analyserRaw.maxDecibels = -10

    // Filtros Notch para eliminar zumbido da rede elétrica (50 Hz e 60 Hz)
    this.notch60 = ctx.createBiquadFilter()
    this.notch60.type = 'notch'
    this.notch60.frequency.value = 60
    this.notch60.Q.value = 12
    this.notch50 = ctx.createBiquadFilter()
    this.notch50.type = 'notch'
    this.notch50.frequency.value = 50
    this.notch50.Q.value = 12

    // 8th-order Butterworth (48 dB/octave) = 4 cascaded biquads with these Qs.
    const BUTTER8_Q = [0.5098, 0.6013, 0.9, 2.5629]
    const mk = (type, q) => {
      const f = ctx.createBiquadFilter()
      f.type = type
      f.Q.value = 20 * Math.log10(q) // Web Audio uses dB for highpass/lowpass Q
      return f
    }
    this.hp = BUTTER8_Q.map((q) => mk('highpass', q))
    this.lp = BUTTER8_Q.map((q) => mk('lowpass', q))

    this.analyserFilt = ctx.createAnalyser()
    this.analyserFilt.fftSize = 2048

    // Espectro do som DEPOIS do filtro (o que se ouve), na mesma resolução do bruto.
    this.analyserFiltSpec = ctx.createAnalyser()
    this.analyserFiltSpec.fftSize = 8192
    this.analyserFiltSpec.smoothingTimeConstant = 0.5
    this.analyserFiltSpec.minDecibels = -130
    this.analyserFiltSpec.maxDecibels = -10

    this.masterGain = ctx.createGain()
    this.masterGain.gain.value = dbToLinearGain(MASTER_GAIN_DEFAULT_DB)
    this.volume = this.masterGain

    // Protects the ears from the huge transient when the probe tip is knocked.
    this.limiter = ctx.createDynamicsCompressor()
    this.limiter.threshold.value = -12
    this.limiter.knee.value = 0
    this.limiter.ratio.value = 20
    this.limiter.attack.value = 0.001
    this.limiter.release.value = 0.15

    this.clipper = ctx.createWaveShaper()
    const n = 2048
    const curve = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1
      // Soft-clip (tanh) com teto ~ -6 dBFS: quando estoura, satura suave em vez de "rachar" o som.
      curve[i] = 0.5 * Math.tanh(x / 0.5)
    }
    this.clipper.curve = curve

    // Começa mudo: a UI libera o som depois de aplicar filtros e volume (evita um estalo sem filtro).
    this.monitor = ctx.createGain()
    this.monitor.gain.value = 0
    this.recordDest = ctx.createMediaStreamDestination()

    this.inputGain.connect(this.analyserRaw)
    const chain = [...this.hp, ...this.lp]
    // Roteamento com chave por ganho: notch ligado (caminho 1) ou sinal direto (caminho 2).
    // Não usamos Q baixo para "desligar" o notch: Q ~0 atenua o sinal inteiro (~-36 dB em 1 kHz).
    this.notchSend = ctx.createGain()
    this.directSend = ctx.createGain()
    this.directSend.gain.value = 0
    this.inputGain.connect(this.notchSend)
    this.notchSend.connect(this.notch60)
    this.notch60.connect(this.notch50)
    this.notch50.connect(chain[0])
    this.inputGain.connect(this.directSend)
    this.directSend.connect(chain[0])
    for (let i = 0; i < chain.length - 1; i++) chain[i].connect(chain[i + 1])
    chain[chain.length - 1].connect(this.analyserFilt)
    chain[chain.length - 1].connect(this.analyserFiltSpec)
    this.analyserFilt.connect(this.recordDest)
    // Caminho de escuta (estilo amplificador de geofone): EQ grave/médio/agudo -> realce -> volume.
    // Fica depois do analyserFilt para não alterar as medições em dB nem a gravação.
    this.eqBass = ctx.createBiquadFilter()
    this.eqBass.type = 'lowshelf'
    this.eqBass.frequency.value = 250
    this.eqMid = ctx.createBiquadFilter()
    this.eqMid.type = 'peaking'
    this.eqMid.frequency.value = 1000
    this.eqMid.Q.value = 0.8
    this.eqTreble = ctx.createBiquadFilter()
    this.eqTreble.type = 'highshelf'
    this.eqTreble.frequency.value = 3000
    // Compressor "realce": traz sons fracos para cima sem deixar picos estourarem.
    this.booster = ctx.createDynamicsCompressor()
    this.booster.knee.value = 12
    this.booster.attack.value = 0.005
    this.booster.release.value = 0.3
    this.setBoost(false)
    this.analyserFilt.connect(this.eqBass)
    this.eqBass.connect(this.eqMid)
    this.eqMid.connect(this.eqTreble)
    this.eqTreble.connect(this.booster)
    this.booster.connect(this.masterGain)
    this.masterGain.connect(this.limiter)
    this.limiter.connect(this.clipper)
    this.clipper.connect(this.monitor)
    this.monitor.connect(ctx.destination)

    this.rawTime = new Float32Array(this.analyserRaw.fftSize)
    this.filtTime = new Float32Array(this.analyserFilt.fftSize)
    this.rawSpec = new Float32Array(this.analyserRaw.frequencyBinCount)
    this.filtSpec = new Float32Array(this.analyserFiltSpec.frequencyBinCount)
  }

  get sampleRate() {
    return this.ctx ? this.ctx.sampleRate : 48000
  }

  setChannelMode(mode) {
    this.channelMode = mode
    if (!this.ctx || !this.chLeftGain || !this.chRightGain) return
    const { left, right } = computeChannelGains(mode, this.hardwareChannels)
    const t = this.ctx.currentTime
    this.chLeftGain.gain.setTargetAtTime(left, t, 0.015)
    this.chRightGain.gain.setTargetAtTime(right, t, 0.015)
  }

  setNotch(active) {
    if (!this.ctx || !this.notchSend) return
    const t = this.ctx.currentTime
    this.notchSend.gain.setTargetAtTime(active ? 1 : 0, t, 0.02)
    this.directSend.gain.setTargetAtTime(active ? 0 : 1, t, 0.02)
  }

  setBand(lo, hi, filterModeOrBypass = 'bandpass') {
    if (!this.ctx) return
    const t = this.ctx.currentTime
    const nyq = this.sampleRate / 2
    const { hpHz, lpHz } = resolveFilterCutoffs(filterModeOrBypass, lo, hi, nyq)
    this.hp.forEach((f) => f.frequency.setTargetAtTime(hpHz, t, 0.02))
    this.lp.forEach((f) => f.frequency.setTargetAtTime(lpHz, t, 0.02))
  }

  setInputGainDb(db) {
    if (this.inputGain && this.ctx) this.inputGain.gain.setTargetAtTime(Math.pow(10, db / 20), this.ctx.currentTime, 0.02)
  }

  setVolume(v) {
    if (this.masterGain && this.ctx) this.masterGain.gain.setTargetAtTime(Math.max(0, v), this.ctx.currentTime, 0.02)
  }

  setMasterGainDb(db) {
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(dbToLinearGain(db), this.ctx.currentTime, 0.015)
    }
  }

  setEq(bassDb, midDb, trebleDb) {
    if (!this.ctx || !this.eqBass) return
    const t = this.ctx.currentTime
    this.eqBass.gain.setTargetAtTime(bassDb, t, 0.02)
    this.eqMid.gain.setTargetAtTime(midDb, t, 0.02)
    this.eqTreble.gain.setTargetAtTime(trebleDb, t, 0.02)
  }

  setBoost(on) {
    if (!this.booster) return
    // Desligado: ratio 1 = transparente (sem compressão nem ganho de compensação).
    this.booster.threshold.value = on ? -50 : 0
    this.booster.ratio.value = on ? 6 : 1
  }

  setMonitor(on) {
    if (this.monitor && this.ctx) this.monitor.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.01)
  }

  // Returns { rawPeak, filtDb, limiterReductionDb } and fills this.rawSpec (dBFS per bin).
  read() {
    this.analyserRaw.getFloatTimeDomainData(this.rawTime)
    this.analyserFilt.getFloatTimeDomainData(this.filtTime)
    this.analyserRaw.getFloatFrequencyData(this.rawSpec)
    this.analyserFiltSpec.getFloatFrequencyData(this.filtSpec)
    let peak = 0
    for (let i = 0; i < this.rawTime.length; i++) {
      const a = Math.abs(this.rawTime[i])
      if (a > peak) peak = a
    }
    let sum = 0
    for (let i = 0; i < this.filtTime.length; i++) sum += this.filtTime[i] * this.filtTime[i]
    const rms = Math.sqrt(sum / this.filtTime.length)

    // Nível e pico de cada canal na entrada (antes do ganho)
    const chDb = []
    let sourcePeak = 0
    for (const a of this.chAnalysers || []) {
      a.getFloatTimeDomainData(this.chTime)
      let s = 0
      for (let i = 0; i < this.chTime.length; i++) {
        const v = this.chTime[i]
        s += v * v
        const av = Math.abs(v)
        if (av > sourcePeak) sourcePeak = av
      }
      chDb.push(Math.max(-150, 20 * Math.log10(Math.sqrt(s / this.chTime.length) + 1e-12)))
    }
    return {
      rawPeak: peak,
      sourcePeak,
      chDb,
      filtDb: Math.max(-150, 20 * Math.log10(rms + 1e-12)),
      limiterReductionDb: this.limiter ? this.limiter.reduction : 0,
    }
  }

  startRecording() {
    const targetStream = this.recordDest?.stream || this.stream
    if (!targetStream || typeof MediaRecorder === 'undefined') return false
    const types = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm']
    const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t))
    this.chunks = []
    this.recorder = new MediaRecorder(targetStream, mimeType ? { mimeType } : undefined)
    this.recorder.ondataavailable = (e) => e.data?.size && this.chunks.push(e.data)
    this.recorder.start(250)
    return true
  }

  stopRecording() {
    return new Promise((resolve) => {
      const rec = this.recorder
      if (!rec || rec.state === 'inactive') {
        this.recorder = null
        return resolve(null)
      }
      rec.onstop = () => {
        const mime = rec.mimeType || 'audio/webm'
        const blob = new Blob(this.chunks, { type: mime })
        this.recorder = null
        resolve(blob)
      }
      rec.stop()
    })
  }

  async stop() {
    if (this.recorder) await this.stopRecording()
    if (this.demoNodes) {
      this.demoNodes.forEach((n) => {
        try { n.stop() } catch { /* ignore */ }
      })
      this.demoNodes = null
    }
    this.stream?.getTracks().forEach((t) => t.stop())
    this.recordDest?.stream?.getTracks().forEach((t) => t.stop())
    this.recordDest = null
    await this.ctx?.close()
    this.ctx = null
    this.stream = null
    this.isDemo = false

    if (typeof navigator !== 'undefined' && navigator.audioSession) {
      try {
        navigator.audioSession.type = 'playback'
        navigator.audioSession.type = 'auto'
      } catch {
        /* ignore */
      }
    }
  }
}
