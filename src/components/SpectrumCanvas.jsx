import { useEffect, useRef } from 'react'
import {
  SCALE_OPTIONS,
  VIEW_MODES,
  computeAutoScale,
  computeWaveformStats,
  formatMetric,
  findTriggerIndex,
  getEffectiveBandRange,
} from '../utils/acoustics'

// Aba escondida no celular (display: none): não desenha nem encolhe o canvas para 1×1,
// senão a cascata perdia o histórico ao voltar para a Escuta.
const isHidden = (c) => !c || !c.clientWidth || !c.clientHeight

// Texto com contorno escuro: continua legível por cima das linhas do gráfico.
function label(g, text, x, y, dpr) {
  g.lineWidth = 3 * dpr
  g.lineJoin = 'round'
  g.strokeStyle = 'rgba(5, 8, 13, 0.9)'
  g.strokeText(text, x, y)
  g.fillText(text, x, y)
}

function fitCanvas(c) {
  if (!c) return false
  const dpr = window.devicePixelRatio || 1
  const w = Math.max(1, Math.round(c.clientWidth * dpr))
  const h = Math.max(1, Math.round(c.clientHeight * dpr))
  if (c.width !== w || c.height !== h) {
    c.width = w
    c.height = h
    return true
  }
  return false
}

export function drawWaveform(c, filtSamples, rawSamples, options = {}) {
  if (isHidden(c)) return
  fitCanvas(c)
  const g = c.getContext('2d')
  const { width: w, height: h } = c
  const dpr = window.devicePixelRatio || 1
  const { sampleRate = 48000, bypass = false } = options

  g.fillStyle = '#05080d'
  g.fillRect(0, 0, w, h)

  const midY = h / 2
  const ampH = h * 0.43

  // Horizontal amplitude rails (+50%, 0, -50%)
  g.strokeStyle = 'rgba(148, 163, 184, 0.08)'
  g.lineWidth = 1 * dpr
  for (const frac of [-0.5, 0.5]) {
    const y = midY - frac * ampH
    g.beginPath()
    g.moveTo(0, y)
    g.lineTo(w, y)
    g.stroke()
  }

  // Zero-crossing baseline
  g.strokeStyle = 'rgba(148, 163, 184, 0.22)'
  g.beginPath()
  g.moveTo(0, midY)
  g.lineTo(w, midY)
  g.stroke()

  const primary = !bypass && filtSamples?.length ? filtSamples : rawSamples
  const windowSamples = primary?.length ? Math.min(1024, Math.max(256, Math.floor(primary.length * 0.5))) : 1024
  const windowMs = (windowSamples / sampleRate) * 1000

  // Vertical time divisions
  g.strokeStyle = 'rgba(148, 163, 184, 0.08)'
  g.fillStyle = 'rgba(148, 163, 184, 0.5)'
  g.font = `${10 * dpr}px "JetBrains Mono", ui-monospace, monospace`
  const divs = 4
  for (let i = 1; i < divs; i++) {
    const x = (i / divs) * w
    g.beginPath()
    g.moveTo(x, 0)
    g.lineTo(x, h)
    g.stroke()
    const ms = formatMetric((i / divs) * windowMs)
    g.fillText(`${ms} ms`, x + 4 * dpr, h - 6 * dpr)
  }

  if (!primary || !primary.length) {
    g.fillStyle = 'rgba(148, 163, 184, 0.55)'
    g.fillText('Forma de onda · 0 dB', 8 * dpr, 15 * dpr)
    return
  }

  const filtStats = computeWaveformStats(primary)
  const rawStats = rawSamples?.length ? computeWaveformStats(rawSamples) : filtStats
  const refPeak = Math.max(filtStats.peak, bypass ? 0 : rawStats.peak * 0.65)
  const scale = computeAutoScale(refPeak)
  const trigger = findTriggerIndex(primary, Math.min(512, primary.length - windowSamples))
  const count = Math.min(windowSamples, primary.length - trigger)

  // Secondary raw-input trace when band-pass filter is active
  if (!bypass && rawSamples?.length && rawSamples !== primary) {
    // Os dois buffers terminam no mesmo instante, mas o bruto pode ser mais longo:
    // alinha pelo fim para comparar o mesmo trecho de som.
    const offset = rawSamples.length - primary.length
    const rawTrigger = Math.max(0, Math.min(trigger + offset, rawSamples.length - count))
    const step = Math.max(1, Math.floor(count / Math.max(1, w)))
    g.strokeStyle = 'rgba(148, 163, 184, 0.34)'
    g.lineWidth = 1.1 * dpr
    g.beginPath()
    for (let i = 0; i < count; i += step) {
      const x = (i / Math.max(1, count - 1)) * w
      const v = Math.max(-1, Math.min(1, rawSamples[rawTrigger + i] * scale))
      const y = midY - v * ampH
      i === 0 ? g.moveTo(x, y) : g.lineTo(x, y)
    }
    g.stroke()
  }

  // Primary filtered (or bypass) waveform with soft area fill
  const step = Math.max(1, Math.floor(count / Math.max(1, w)))
  const strokeColor = rawStats.clipping ? '#fb7185' : '#38bdf8'
  const fillColor = rawStats.clipping ? 'rgba(251, 113, 133, 0.14)' : 'rgba(56, 189, 248, 0.12)'

  g.beginPath()
  g.moveTo(0, midY)
  for (let i = 0; i < count; i += step) {
    const x = (i / Math.max(1, count - 1)) * w
    const v = Math.max(-1, Math.min(1, primary[trigger + i] * scale))
    const y = midY - v * ampH
    g.lineTo(x, y)
  }
  g.lineTo(w, midY)
  g.closePath()
  g.fillStyle = fillColor
  g.fill()

  g.strokeStyle = strokeColor
  g.lineWidth = 1.8 * dpr
  g.beginPath()
  for (let i = 0; i < count; i += step) {
    const x = (i / Math.max(1, count - 1)) * w
    const v = Math.max(-1, Math.min(1, primary[trigger + i] * scale))
    const y = midY - v * ampH
    i === 0 ? g.moveTo(x, y) : g.lineTo(x, y)
  }
  g.stroke()

  // Corner scale & peak telemetry
  g.fillStyle = 'rgba(148, 163, 184, 0.78)'
  g.fillText(`Onda · Zoom ${scale}×`, 8 * dpr, 14 * dpr)

  const rightLabel = rawStats.clipping
    ? 'SATURAÇÃO (CLIP)'
    : `Vpp ${formatMetric(filtStats.peakToPeak * 100)}%`
  const metrics = g.measureText(rightLabel)
  g.fillStyle = rawStats.clipping ? '#fda4af' : 'rgba(56, 189, 248, 0.85)'
  g.fillText(rightLabel, Math.max(8 * dpr, w - metrics.width - 8 * dpr), 14 * dpr)
}

export function drawSpectrum(c, spec, binHz, maxF, bandRange, peakHz, filterOverlay = null) {
  if (isHidden(c)) return
  fitCanvas(c)
  const g = c.getContext('2d')
  const { width: w, height: h } = c
  const dpr = window.devicePixelRatio || 1
  const dbMin = -130
  const dbMax = -20

  g.fillStyle = '#05080d'
  g.fillRect(0, 0, w, h)

  // Active pass-band highlight (bandpass / highpass / lowpass)
  if (bandRange) {
    const x1 = (bandRange[0] / maxF) * w
    const x2 = (bandRange[1] / maxF) * w
    g.fillStyle = 'rgba(14, 165, 233, 0.11)'
    g.fillRect(x1, 0, Math.max(1, x2 - x1), h)
    g.strokeStyle = 'rgba(56, 189, 248, 0.42)'
    g.lineWidth = 1.2 * dpr
    g.beginPath()
    if (bandRange[0] > 0 && bandRange[0] < maxF) {
      g.moveTo(x1, 0)
      g.lineTo(x1, h)
    }
    if (bandRange[1] > 0 && bandRange[1] < maxF) {
      g.moveTo(x2, 0)
      g.lineTo(x2, h)
    }
    g.stroke()
  }

  // Som bruto da sonda (antes do filtro), em cinza ao fundo, para comparar com o filtrado.
  const rawSpec = filterOverlay?.rawSpec
  if (rawSpec && binHz && filterOverlay.mode !== 'bypass') {
    const nBins = Math.min(rawSpec.length, Math.ceil(maxF / binHz))
    g.strokeStyle = 'rgba(148, 163, 184, 0.35)'
    g.lineWidth = 1.2 * dpr
    g.beginPath()
    for (let i = 1; i < nBins; i++) {
      const x = ((i * binHz) / maxF) * w
      const y = h - ((rawSpec[i] - dbMin) / (dbMax - dbMin)) * h
      i === 1 ? g.moveTo(x, y) : g.lineTo(x, y)
    }
    g.stroke()
  }

  // Horizontal dBFS reference grid (os textos são desenhados por último, por cima do sinal)
  const labels = []
  g.strokeStyle = 'rgba(148, 163, 184, 0.09)'
  g.lineWidth = 1 * dpr
  for (const db of [-40, -70, -100]) {
    const y = h - ((db - dbMin) / (dbMax - dbMin)) * h
    g.beginPath()
    g.moveTo(0, y)
    g.lineTo(w, y)
    g.stroke()
    labels.push([`${db} dB`, 6 * dpr, y - 4 * dpr])
  }

  // Vertical frequency grid
  const step = maxF <= 1500 ? 250 : maxF <= 3000 ? 500 : 1000
  for (let f = step; f < maxF; f += step) {
    const x = (f / maxF) * w
    g.beginPath()
    g.moveTo(x, 0)
    g.lineTo(x, h)
    g.stroke()
    labels.push([f >= 1000 ? `${f / 1000}k` : `${f}`, x + 4 * dpr, h - 6 * dpr])
  }

  if (spec && binHz) {
    const nBins = Math.min(spec.length, Math.ceil(maxF / binHz))
    g.strokeStyle = '#38bdf8'
    g.lineWidth = 1.8 * dpr
    g.beginPath()
    for (let i = 1; i < nBins; i++) {
      const x = ((i * binHz) / maxF) * w
      const y = h - ((spec[i] - dbMin) / (dbMax - dbMin)) * h
      i === 1 ? g.moveTo(x, y) : g.lineTo(x, y)
    }
    g.stroke()
  }

  if (peakHz && peakHz <= maxF) {
    const x = (peakHz / maxF) * w
    g.strokeStyle = '#f59e0b'
    g.lineWidth = 1.5 * dpr
    g.setLineDash([4 * dpr, 4 * dpr])
    g.beginPath()
    g.moveTo(x, 0)
    g.lineTo(x, h)
    g.stroke()
    g.setLineDash([])
  }

  g.fillStyle = 'rgba(182, 194, 209, 0.85)'
  g.font = `${10 * dpr}px "JetBrains Mono", ui-monospace, monospace`
  for (const [text, x, y] of labels) label(g, text, x, y, dpr)
}

function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let r = 0, g = 0, b = 0
  if (h < 60) { r = c; g = x }
  else if (h < 120) { r = x; g = c }
  else if (h < 180) { g = c; b = x }
  else if (h < 240) { g = x; b = c }
  else if (h < 300) { r = x; b = c }
  else { r = c; b = x }
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ]
}

export function drawWaterfall(c, spec, binHz, maxF) {
  if (isHidden(c)) return
  // Trocar a escala (1,5/3/6 kHz) apaga o histórico: as linhas antigas estariam na posição errada.
  const rescaled = c._maxF !== maxF
  c._maxF = maxF
  if (fitCanvas(c) || rescaled) {
    const g = c.getContext('2d')
    g.fillStyle = '#05080d'
    g.fillRect(0, 0, c.width, c.height)
  }
  if (!spec || !binHz) return
  const g = c.getContext('2d')
  const { width: w, height: h } = c
  if (w < 1 || h < 2) return
  g.drawImage(c, 0, 0, w, h - 1, 0, 1, w, h - 1)

  if (!c._rowImg || c._rowImg.width !== w) {
    c._rowImg = g.createImageData(w, 1)
  }
  const data = c._rowImg.data
  const maxBin = spec.length - 1
  for (let x = 0; x < w; x++) {
    const i = Math.min(maxBin, Math.round(((x / w) * maxF) / binHz))
    const v = Math.max(0, Math.min(1, (spec[i] + 120) / 90))
    const [r, gr, b] = hslToRgb(240 - v * 240, 1, 0.15 + v * 0.45)
    const idx = x * 4
    data[idx] = r
    data[idx + 1] = gr
    data[idx + 2] = b
    data[idx + 3] = 255
  }
  g.putImageData(c._rowImg, 0, 0)
}

export function SpectrumCanvas({
  waveCanvasRef,
  specCanvasRef,
  fallCanvasRef,
  viewMode = 'all',
  onChangeViewMode,
  maxF,
  onChangeMaxF,
  lo,
  hi,
  filterMode = 'bandpass',
  bypass,
  running,
  starting,
  isDemo,
  onStartMic,
  onStartDemo,
}) {
  const wrapperRef = useRef(null)
  const showWave = viewMode === 'all' || viewMode === 'waveform'
  const showSpec = viewMode === 'all' || viewMode === 'spectrum'
  const activeMode = bypass ? 'bypass' : filterMode

  // Draw crisp calibrated grids when idle or whenever layout/scale/viewMode/filter changes
  useEffect(() => {
    if (running) return
    const drawIdle = () => {
      if (showWave && waveCanvasRef?.current) {
        drawWaveform(waveCanvasRef.current, null, null, { bypass: activeMode === 'bypass' })
      }
      if (showSpec && specCanvasRef?.current) {
        const range = getEffectiveBandRange(activeMode, lo, hi, maxF)
        drawSpectrum(specCanvasRef.current, null, 0, maxF, range, null, { mode: activeMode, lo, hi })
      }
      if (showSpec && fallCanvasRef?.current) {
        const fall = fallCanvasRef.current
        if (isHidden(fall)) return
        fitCanvas(fall)
        const g = fall.getContext('2d')
        g.fillStyle = '#05080d'
        g.fillRect(0, 0, fall.width, fall.height)
      }
    }
    drawIdle()
    window.addEventListener('resize', drawIdle)
    const observer = typeof ResizeObserver !== 'undefined' && wrapperRef.current
      ? new ResizeObserver(drawIdle)
      : null
    if (observer && wrapperRef.current) observer.observe(wrapperRef.current)
    return () => {
      window.removeEventListener('resize', drawIdle)
      observer?.disconnect()
    }
  }, [running, viewMode, showWave, showSpec, maxF, lo, hi, activeMode, waveCanvasRef, specCanvasRef, fallCanvasRef])

  const panelTitle =
    viewMode === 'waveform'
      ? 'Osciloscópio em Tempo Real'
      : viewMode === 'spectrum'
        ? 'Espectrograma & Cascata Temporal'
        : 'Analisador de Onda & Espectro'

  const filterSummary =
    activeMode === 'bypass'
      ? `Sem filtro (20–${maxF} Hz)`
      : activeMode === 'highpass'
        ? `Corta graves abaixo de ${lo} Hz`
        : activeMode === 'lowpass'
          ? `Corta agudos acima de ${hi} Hz`
          : `Faixa ${lo}–${hi} Hz`

  return (
    <section className="panel spectrum-panel">
      <div className="panel-header">
        <div className="panel-heading-group">
          <h2 className="panel-title">{panelTitle}</h2>
          <span className="panel-meta">
            {filterSummary}
            {running ? (isDemo ? ' · Simulação ativa' : ' · Captura ao vivo') : ' · Em espera'}
          </span>
        </div>

        <div className="visualizer-controls">
          {onChangeViewMode && (
            <div className="segmented-group" role="group" aria-label="Modo de visualização">
              {VIEW_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`seg-btn ${viewMode === m.id ? 'active' : ''}`}
                  aria-pressed={viewMode === m.id}
                  onClick={() => onChangeViewMode(m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}

          {showSpec && (
            <div className="segmented-group" role="group" aria-label="Escala de frequência">
              {SCALE_OPTIONS.map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`seg-btn ${maxF === f ? 'active' : ''}`}
                  aria-pressed={maxF === f}
                  onClick={() => onChangeMaxF(f)}
                >
                  {String(f / 1000).replace('.', ',')} kHz
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="canvas-wrapper">
        <div ref={wrapperRef} className={`canvas-stage view-${viewMode}`}>
          {showWave && (
            <canvas ref={waveCanvasRef} className="wave" data-testid="waveform-canvas" />
          )}
          {showSpec && (
            <>
              <canvas ref={specCanvasRef} className="spec" data-testid="spectrum-canvas" />
              <canvas ref={fallCanvasRef} className="fall" data-testid="waterfall-canvas" />
            </>
          )}

          {!running && (
            <div className="canvas-idle-overlay">
              <div className="canvas-idle-card">
                <p className="canvas-idle-title">Pronto para escutar</p>
                <p className="canvas-idle-desc">
                  Ligue a sonda e inicie a escuta, ou veja uma simulação de vazamento para conhecer a tela.
                </p>
                <div className="canvas-idle-actions">
                  <button type="button" className="primary" onClick={onStartMic} disabled={starting}>
                    {starting ? 'Abrindo…' : 'Iniciar escuta'}
                  </button>
                  <button type="button" className="btn-secondary" onClick={onStartDemo} disabled={starting}>
                    Modo Demo
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="canvas-legend">
          <span>
            {activeMode === 'bypass'
              ? 'Azul: som da sonda, sem filtro'
              : 'Azul: som filtrado (o que você ouve) · Cinza: som bruto da sonda'}
          </span>
          {showSpec && (running || activeMode !== 'bypass') && (
            <span className={running ? 'legend-peak' : ''}>
              {running ? 'Linha laranja: frequência mais forte' : 'Área azul: faixa escolhida no filtro'}
            </span>
          )}
        </div>
      </div>
    </section>
  )
}
