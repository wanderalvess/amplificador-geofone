import { useEffect, useState } from 'react'
import { Modal } from './Modal'
import { formatMetric } from '../utils/acoustics'
import { IconExternal, IconTrash } from './Icons'

const PIPE_OPTIONS = [
  'PVC / Plástico',
  'Ferro Fundido / Aço',
  'Cobre',
  'PEAD',
  'Solo / Asfalto',
  'Outro',
]

export function PointModal({ point, isStrongest, onSave, onDelete, onClose }) {
  const [name, setName] = useState('')
  const [material, setMaterial] = useState('')
  const [note, setNote] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (point) {
      setName(point.name || '')
      setMaterial(point.material || '')
      setNote(point.note || '')
      setCopied(false)
    }
  }, [point])

  if (!point) return null

  const formattedTime = point.time
    ? new Date(point.time).toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—'

  async function copyCoords() {
    if (!point.lat || !point.lon) return
    try {
      await navigator.clipboard.writeText(`${point.lat.toFixed(6)}, ${point.lon.toFixed(6)}`)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // clipboard blocked
    }
  }

  function handleSubmit(e) {
    e.preventDefault()
    onSave({
      ...point,
      name: name.trim() || point.name,
      material: material.trim(),
      note: note.trim(),
    })
    onClose()
  }

  return (
    <Modal
      open={Boolean(point)}
      onClose={onClose}
      title={`Ponto ${point.name}`}
      subtitle={`Registrado em ${formattedTime}${isStrongest ? ' · Maior intensidade acústica' : ''}`}
      maxWidth={540}
      footer={
        <div className="modal-footer-split">
          <button
            type="button"
            className="btn-ghost-danger"
            onClick={() => {
              onDelete(point.id)
              onClose()
            }}
          >
            <IconTrash size={15} />
            Excluir ponto
          </button>
          <div className="modal-footer-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" form="point-edit-form" className="primary">
              Salvar alterações
            </button>
          </div>
        </div>
      }
    >
      <div className="point-telemetry-grid">
        <div className="point-stat">
          <span className="point-stat-label">Nível mínimo (3s)</span>
          <strong className={`point-stat-val ${isStrongest ? 'accent-amber' : ''}`}>
            {formatMetric(point.minDb)} <small>dBFS</small>
          </strong>
        </div>
        <div className="point-stat">
          <span className="point-stat-label">Nível instantâneo</span>
          <strong className="point-stat-val">
            {formatMetric(point.curDb)} <small>dBFS</small>
          </strong>
        </div>
        <div className="point-stat">
          <span className="point-stat-label">Frequência de pico</span>
          <strong className="point-stat-val">
            {formatMetric(point.peakHz, 0)} <small>Hz</small>
          </strong>
        </div>
        <div className="point-stat">
          <span className="point-stat-label">Filtro & Ganho</span>
          <strong className="point-stat-val">
            {point.lo ? `${point.lo}–${point.hi} Hz` : 'Bypass'} · {point.gainDb > 0 ? '+' : ''}{point.gainDb ?? 0} dB
          </strong>
        </div>
      </div>

      <form id="point-edit-form" className="modal-form" onSubmit={handleSubmit}>
        <div className="form-row-2">
          <label className="field-label">
            <span>Identificação do ponto</span>
            <input
              type="text"
              className="text-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              placeholder="Ex: P1 — Registro Calçada"
            />
          </label>
          <label className="field-label">
            <span>Tubulação / Superfície</span>
            <select
              value={material}
              onChange={(e) => setMaterial(e.target.value)}
            >
              <option value="">Não especificado</option>
              {PIPE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </label>
        </div>

        <label className="field-label">
          <span>Observações de campo</span>
          <textarea
            className="text-area"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ex: Ruído contínuo perceptível próximo à válvula de gaveta."
          />
        </label>
      </form>

      <div className="gps-card">
        <div className="gps-card-head">
          <span className="point-stat-label">Localização GPS</span>
          {point.lat != null && (
            <span className="gps-acc">Precisão ±{Math.round(point.acc || 0)} m</span>
          )}
        </div>
        {point.lat != null ? (
          <div className="gps-actions">
            <code className="gps-coords">
              {point.lat.toFixed(6)}, {point.lon.toFixed(6)}
            </code>
            <div className="gps-btns">
              <button type="button" className="btn-compact" onClick={copyCoords}>
                {copied ? 'Copiado' : 'Copiar'}
              </button>
              <a
                className="btn-link"
                href={`https://maps.google.com/?q=${point.lat},${point.lon}`}
                target="_blank"
                rel="noreferrer"
              >
                Abrir Mapa <IconExternal size={13} />
              </a>
            </div>
          </div>
        ) : (
          <p className="gps-empty">Coordenadas GPS não disponíveis no momento da captura.</p>
        )}
      </div>
    </Modal>
  )
}
