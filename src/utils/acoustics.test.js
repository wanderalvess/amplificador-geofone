import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildRecordingFilename,
  butterworth8AttenuationDb,
  clampBand,
  classifyInputDevice,
  computeAutoScale,
  computeChannelGains,
  computeWaveformStats,
  dbToLinearGain,
  findPeakHz,
  findTriggerIndex,
  formatMasterGain,
  formatMetric,
  formatRecordingTime,
  getEffectiveBandRange,
  LEAK_SIGNATURES,
  percentile,
  pointsToCsv,
  PRESETS,
  resolveFilterCutoffs,
  summarizePoints,
  MIN_BAND_RATIO,
  pointLevelDb,
  formatRelativeDb,
  intensityPercent,
  describePointFilter,
  classifyInputSignal,
  suggestChannel,
  FREQ_SLIDER_STEPS,
  freqToSlider,
  sliderToFreq,
  nextPointName,
  pointBarPercent,
} from './acoustics.js'

test('percentile returns null on empty array and computes 10th percentile', () => {
  assert.equal(percentile([], 0.1), null)
  assert.equal(percentile([-80, -70, -60, -50, -40, -30, -20, -10, -90, -100], 0.1), -90)
})

test('clampBand keeps at least 1/3 octave in bandpass and unlocks full range in single-edge modes', () => {
  // 800 / 2^(1/3) = 634.96 -> lo máx. 634
  assert.deepEqual(clampBand(100, 800, 'lo', 790), { lo: 634, hi: 800 })
  // 500 * 2^(1/3) = 629.96 -> hi mín. 630
  assert.deepEqual(clampBand(500, 800, 'hi', 510), { lo: 500, hi: 630 })
  assert.deepEqual(clampBand(100, 800, 'lo', 5), { lo: 20, hi: 800 })
  // Corta graves: o limite superior não trava o inferior
  assert.deepEqual(clampBand(100, 800, 'lo', 1500, MIN_BAND_RATIO, 'highpass'), { lo: 1500, hi: 1890 })
  // Corta agudos: o limite inferior não trava o superior
  assert.deepEqual(clampBand(500, 800, 'hi', 300, MIN_BAND_RATIO, 'lowpass'), { lo: 238, hi: 300 })
  // A faixa 4000–4050 Hz (estreita demais) não é mais possível
  const r = clampBand(4000, 5000, 'hi', 4050)
  assert.ok(r.hi / r.lo >= MIN_BAND_RATIO - 0.001)
})

test('resolveFilterCutoffs configures HP/LP frequencies for bandpass, highpass, lowpass, and bypass', () => {
  assert.deepEqual(resolveFilterCutoffs('bandpass', 200, 1200, 24000), {
    mode: 'bandpass',
    hpHz: 200,
    lpHz: 1200,
    hpActive: true,
    lpActive: true,
  })
  assert.deepEqual(resolveFilterCutoffs('highpass', 400, 1200, 24000), {
    mode: 'highpass',
    hpHz: 400,
    lpHz: 23760,
    hpActive: true,
    lpActive: false,
  })
  assert.deepEqual(resolveFilterCutoffs('lowpass', 400, 900, 24000), {
    mode: 'lowpass',
    hpHz: 10,
    lpHz: 900,
    hpActive: false,
    lpActive: true,
  })
  assert.deepEqual(resolveFilterCutoffs('bypass', 400, 900, 24000), {
    mode: 'bypass',
    hpHz: 10,
    lpHz: 23760,
    hpActive: false,
    lpActive: false,
  })
})

test('getEffectiveBandRange and butterworth8AttenuationDb reflect active filter topology', () => {
  assert.deepEqual(getEffectiveBandRange('highpass', 350, 800, 3000), [350, 3000])
  assert.deepEqual(getEffectiveBandRange('lowpass', 350, 800, 3000), [0, 800])
  assert.equal(getEffectiveBandRange('bypass', 350, 800, 3000), null)

  // -3 dB at exact cutoff for 8th-order Butterworth
  const atCutoff = butterworth8AttenuationDb(500, 'highpass', 500, 1500)
  assert.ok(Math.abs(atCutoff + 3.0103) < 0.05)
  // Passband well above high-pass cutoff is ~0 dB
  assert.ok(butterworth8AttenuationDb(2000, 'highpass', 500, 1500) > -0.01)
  // One octave below 500 Hz HP cutoff is ~ -48 dB
  const octBelow = butterworth8AttenuationDb(250, 'highpass', 500, 1500)
  assert.ok(octBelow < -47 && octBelow > -49)
})

test('findPeakHz finds peak within selected band, highpass, lowpass, or full scale in bypass', () => {
  const spec = new Float32Array(100).fill(-110)
  // binHz = 50 -> bin 5 = 250 Hz, bin 20 = 1000 Hz
  spec[5] = -55
  spec[20] = -40
  assert.equal(findPeakHz(spec, 50, 100, 800, 3000, false), 250)
  assert.equal(findPeakHz(spec, 50, 100, 800, 3000, 'lowpass'), 250)
  assert.equal(findPeakHz(spec, 50, 400, 800, 3000, 'highpass'), 1000)
  assert.equal(findPeakHz(spec, 50, 100, 800, 3000, true), 1000)
})

test('summarizePoints compares points by level without the input gain', () => {
  const pts = [
    { id: 1, name: 'P1', minDb: -72.4, gainDb: 0, lo: 100, hi: 800 },
    { id: 2, name: 'P2', minDb: -58.1, gainDb: 20, lo: 100, hi: 800 }, // -78.1 sem o ganho
    { id: 3, name: 'P3', minDb: -65.0, gainDb: 0, lo: 100, hi: 800 },
  ]
  const s = summarizePoints(pts)
  assert.equal(s.strongestId, 3)
  assert.equal(s.refId, 1)
  assert.equal(s.refDb, -72.4)
  assert.equal(s.minDb, -78.1)
  assert.equal(s.mixedFilters, false)
  assert.equal(formatRelativeDb(pointLevelDb(pts[2]), s.refDb), '+7,4 dB')
  assert.equal(formatRelativeDb(pointLevelDb(pts[0]), s.refDb), '0 dB')
})

test('summarizePoints warns when points were measured with different filters', () => {
  const pts = [
    { id: 1, minDb: -70, gainDb: 0, filterMode: 'bandpass', lo: 100, hi: 800 },
    { id: 2, minDb: -60, gainDb: 0, filterMode: 'bandpass', lo: 500, hi: 2000 },
  ]
  assert.equal(summarizePoints(pts).mixedFilters, true)
  assert.equal(summarizePoints([]).strongestId, null)
})

test('intensityPercent maps dB into a 0–100% bar', () => {
  assert.equal(intensityPercent(null), 0)
  assert.equal(intensityPercent(-100), 0)
  assert.equal(intensityPercent(-60), 50)
  assert.equal(intensityPercent(0), 100)
})

test('describePointFilter labels saved points in plain words', () => {
  assert.equal(describePointFilter({ filterMode: 'bandpass', lo: 100, hi: 800 }), '100–800 Hz')
  assert.equal(describePointFilter({ lo: null, hi: null }), 'Sem filtro')
  assert.equal(describePointFilter({ filterMode: 'highpass', lo: 300, hi: null }), '> 300 Hz')
})

test('pointsToCsv writes a spreadsheet that opens correctly in Brazilian Excel', () => {
  const csv = pointsToCsv([
    { name: 'P1; Calçada', time: new Date(2026, 10, 12, 9, 5, 7).toISOString(), minDb: -61.24, gainDb: 10, peakHz: 541.9, lo: 100, hi: 800, lat: -23.5505, lon: -46.6333, acc: 4.6, note: 'Som "forte" perto' },
    { name: 'P2', minDb: -61.24, gainDb: 0, lo: 100, hi: 800, note: '=1+1', demo: true },
  ])
  assert.ok(csv.startsWith('\uFEFFPonto;Data e hora;Intensidade sem ganho (dB);'))
  const [, p1, p2] = csv.split('\r\n')
  assert.equal(
    p1,
    '"P1; Calçada";12/11/2026 09:05:07;-71,2;0,0;542;100–800 Hz;10;-23,550500;-46,633300;5;https://maps.google.com/?q=-23.5505,-46.6333;;"Som ""forte"" perto";Medição',
  )
  // Sem data nem GPS: células vazias; texto com "=" não vira fórmula.
  assert.equal(p2, "P2;;-61,2;10,0;;100–800 Hz;0;;;;;;'=1+1;Simulação")
})

test('nextPointName never repeats a name after deleting points', () => {
  assert.equal(nextPointName([]), 'P1')
  assert.equal(nextPointName([{ name: 'P2' }]), 'P3')
  assert.equal(nextPointName([{ name: 'P3 Registro' }, { name: 'Calçada' }]), 'P4')
})

test('pointBarPercent keeps tiny differences looking tiny', () => {
  assert.equal(pointBarPercent(-40, -60, -40), 100)
  assert.equal(pointBarPercent(-60, -60, -40), 18)
  assert.ok(pointBarPercent(-40.2, -40.2, -40) > 95)
  assert.equal(pointBarPercent(-40, -40, -40), 100)
})

test('frequency sliders are logarithmic and never get stuck with the arrow keys', () => {
  for (const [min, max] of [[20, 4000], [100, 8000]]) {
    assert.equal(sliderToFreq(0, min, max), min)
    assert.equal(sliderToFreq(FREQ_SLIDER_STEPS, min, max), max)
    for (const dir of [1, -1]) {
      let f = dir > 0 ? min : max
      let presses = 0
      while (f !== (dir > 0 ? max : min)) {
        const next = sliderToFreq(freqToSlider(f, min, max) + dir, min, max)
        assert.ok(dir > 0 ? next > f : next < f, `preso em ${f} Hz`)
        f = next
        assert.ok(++presses < 200)
      }
    }
  }
})

test('findPeakHz reports nothing when there is only digital silence', () => {
  assert.equal(findPeakHz(new Float32Array(100).fill(-Infinity), 50, 100, 800, 8000, 'bandpass'), null)
  assert.equal(findPeakHz(new Float32Array(100).fill(-140), 50, 100, 800, 8000, 'bandpass'), null)
  assert.equal(findPeakHz(new Float32Array(100).fill(-60), 50, 4000, 8000, 3000, 'bandpass'), null)
})

test('formatMetric handles null, NaN, and finite numbers', () => {
  assert.equal(formatMetric(null), '—')
  assert.equal(formatMetric(Number.NaN), '—')
  assert.equal(formatMetric(-64.28, 1), '-64,3')
  assert.equal(formatMetric(820.4, 0), '820')
})

test('computeChannelGains handles mono and stereo USB inputs without attenuating mono', () => {
  assert.deepEqual(computeChannelGains('mix', 1), { left: 1, right: 0 })
  assert.deepEqual(computeChannelGains('left', 2), { left: 1, right: 0 })
  assert.deepEqual(computeChannelGains('right', 2), { left: 0, right: 1 })
  assert.deepEqual(computeChannelGains('mix', 2), { left: 0.707, right: 0.707 })
})

test('classifyInputDevice detects USB, P2/iRig, Bluetooth, and built-in mics', () => {
  assert.equal(classifyInputDevice('Scarlett 2i2 USB'), 'Interface / Microfone USB')
  assert.equal(classifyInputDevice('iRig Headset Mic'), 'P2 / P3 / Interface Analógica')
  assert.equal(classifyInputDevice('AirPods Hands-Free'), 'Bluetooth (não recomendado p/ baixa freq.)')
  assert.equal(classifyInputDevice('MacBook Pro Microphone (Built-in)'), 'Microfone Interno')
  // Nomes do Chrome no Android e do Safari no iPhone
  assert.equal(classifyInputDevice('Headset earpiece'), 'Microfone Interno')
  assert.equal(classifyInputDevice('Speakerphone'), 'Microfone Interno')
  assert.equal(classifyInputDevice('iPhone Microphone'), 'Microfone Interno')
  assert.equal(classifyInputDevice('Wired headset'), 'P2 / P3 / Interface Analógica')
  assert.equal(classifyInputDevice('USB audio'), 'Interface / Microfone USB')
  assert.equal(classifyInputDevice('Default'), 'Padrão do Sistema')
  // Nomes do APK: vale o tipo na frente, não o nome do produto
  assert.equal(classifyInputDevice('USB – USB-C Headphone Jack'), 'Interface / Microfone USB')
  assert.equal(classifyInputDevice('Microfone interno – SM-A546E'), 'Microfone Interno')
})

test('findTriggerIndex locates rising zero-crossing for waveform stabilization', () => {
  const wave = new Float32Array([-0.2, -0.1, -0.02, 0.05, 0.2, -0.1, 0.1])
  assert.equal(findTriggerIndex(wave, 10), 3)
  assert.equal(findTriggerIndex(new Float32Array([0.1, 0.2, 0.3]), 10), 0)
  assert.equal(findTriggerIndex([], 10), 0)
})

test('computeWaveformStats computes peak, rms, peakToPeak, and clipping status', () => {
  const stats = computeWaveformStats(new Float32Array([-0.5, 0.5, -0.5, 0.5]))
  assert.equal(stats.peak, 0.5)
  assert.equal(stats.peakToPeak, 1.0)
  assert.ok(Math.abs(stats.rms - 0.5) < 1e-6)
  assert.equal(stats.clipping, false)

  const clipped = computeWaveformStats(new Float32Array([0.1, 0.99, -0.2]))
  assert.equal(clipped.clipping, true)
})

test('computeAutoScale scales low-level signals up without clipping display', () => {
  assert.equal(computeAutoScale(0.8), 1)
  assert.equal(computeAutoScale(0.3), 2)
  assert.equal(computeAutoScale(0.15), 4)
  assert.equal(computeAutoScale(0.06), 8)
  assert.equal(computeAutoScale(0.01), 16)
})

test('dbToLinearGain converts dB to linear gain with mute floor and boost clamping', () => {
  assert.equal(dbToLinearGain(-40), 0)
  assert.equal(dbToLinearGain(-60), 0)
  assert.equal(dbToLinearGain(0), 1)
  assert.ok(Math.abs(dbToLinearGain(-20) - 0.1) < 1e-6)
  assert.ok(Math.abs(dbToLinearGain(20) - 10) < 1e-6)
  assert.ok(Math.abs(dbToLinearGain(50) - Math.pow(10, 24 / 20)) < 1e-6)
})

test('formatMasterGain formats mute, attenuation, unity, and boost values cleanly', () => {
  assert.equal(formatMasterGain(-40), 'Mudo (-∞)')
  assert.equal(formatMasterGain(-10), '-10 dB (32%)')
  assert.equal(formatMasterGain(0), '0 dB (100%)')
  assert.equal(formatMasterGain(6), '+6 dB (200%)')
})

test('PRESETS and LEAK_SIGNATURES have valid ordered frequency bands and modes', () => {
  for (const [key, preset] of Object.entries(PRESETS)) {
    assert.ok(preset.lo >= 20 && preset.hi <= 8000, `preset ${key} within bounds`)
    assert.ok(preset.hi - preset.lo >= 50, `preset ${key} keeps >= 50 Hz gap`)
  }
  assert.ok(LEAK_SIGNATURES.length >= 4)
  for (const sig of LEAK_SIGNATURES) {
    assert.ok(sig.lo < sig.hi)
    assert.ok(['bandpass', 'highpass', 'lowpass', 'bypass'].includes(sig.mode))
  }
})

test('formatRecordingTime and buildRecordingFilename format countdowns and active filter names', () => {
  assert.equal(formatRecordingTime(0), '00:00')
  assert.equal(formatRecordingTime(9.2), '00:10')
  assert.equal(formatRecordingTime(65), '01:05')

  assert.equal(
    buildRecordingFilename({ filterMode: 'bandpass', lo: 100, hi: 800, ext: 'webm', timestamp: '2026-11-12T12:00:00' }),
    'geofone-bandpass-100-800Hz-2026-11-12T12-00-00.webm',
  )
  assert.equal(
    buildRecordingFilename({ filterMode: 'highpass', lo: 400, hi: 800, ext: 'm4a', timestamp: '2026-11-12T12:00:00' }),
    'geofone-highpass-400Hz-2026-11-12T12-00-00.m4a',
  )
  assert.equal(
    buildRecordingFilename({ filterMode: 'lowpass', lo: 100, hi: 500, ext: 'webm', timestamp: '2026-11-12T12:00:00' }),
    'geofone-lowpass-500Hz-2026-11-12T12-00-00.webm',
  )
})





test('classifyInputSignal tells if the probe signal is arriving', () => {
  assert.equal(classifyInputSignal(null).state, 'idle')
  assert.equal(classifyInputSignal(-110).state, 'none')
  assert.equal(classifyInputSignal(-75).state, 'weak')
  assert.equal(classifyInputSignal(-40).state, 'good')
  assert.equal(classifyInputSignal(-40, 0.99).state, 'clip')
})

test('suggestChannel picks the only stereo channel that carries the probe', () => {
  assert.equal(suggestChannel([-40, -120], 2), 'left')
  assert.equal(suggestChannel([-120, -45], 2), 'right')
  assert.equal(suggestChannel([-40, -42], 2), null)
  assert.equal(suggestChannel([-40, -120], 1), null)
  assert.equal(suggestChannel(undefined, 2), null)
})
