import { Modal } from './Modal'
import { GEN_TYPES } from '../testGenerator'
import { IconPlay, IconStop } from './Icons'

export function GeneratorModal({
  open,
  onClose,
  genOn,
  genType,
  genFreq,
  genVol,
  onToggle,
  onChangeFreq,
  onChangeVol,
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Gerador de Sinal & Calibração"
      subtitle="Emita sinais de referência para calibrar sensores e testar filtros em outro dispositivo"
      maxWidth={500}
      footer={
        <div className="modal-footer-split">
          <span className="modal-status-text">
            {genOn ? `● Emitindo: ${GEN_TYPES[genType]}` : '○ Gerador em espera'}
          </span>
          <button type="button" className="primary" onClick={onClose}>
            Concluir
          </button>
        </div>
      }
    >
      <p className="modal-callout">
        Execute este gerador em um aparelho secundário próximo ao ponto de teste para validar a resposta dos filtros band-pass e a sensibilidade da haste sem risco de microfonia no fone.
      </p>

      <div className="gen-grid">
        {Object.entries(GEN_TYPES).map(([k, label]) => {
          const active = genOn && genType === k
          return (
            <button
              key={k}
              type="button"
              className={`gen-btn ${active ? 'sel' : ''}`}
              onClick={() => onToggle(k)}
            >
              {active ? <IconStop size={14} /> : <IconPlay size={14} />}
              <span>{label}</span>
            </button>
          )
        })}
      </div>

      {genType === 'tone' && (
        <label className="slider-field">
          <div className="range-label-row">
            <span>Frequência do Tom Puro</span>
            <span className="range-val">{genFreq} Hz</span>
          </div>
          <input
            type="range"
            min="50"
            max="4000"
            step="10"
            value={genFreq}
            onChange={(e) => onChangeFreq(+e.target.value)}
          />
        </label>
      )}

      <label className="slider-field">
        <div className="range-label-row">
          <span>Amplitude de Saída</span>
          <span className="range-val">{Math.round(genVol * 100)}%</span>
        </div>
        <input
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={genVol}
          onChange={(e) => onChangeVol(+e.target.value)}
        />
      </label>
    </Modal>
  )
}
