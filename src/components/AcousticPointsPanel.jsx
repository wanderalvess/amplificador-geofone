import {
  describePointFilter,
  formatMetric,
  formatRelativeDb,
  pointBarPercent,
  pointLevelDb,
  summarizePoints,
} from '../utils/acoustics'
import { IconDownload, IconPin, IconTrash } from './Icons'

export function AcousticPointsPanel({
  points,
  canSave,
  saveLabel,
  gpsPending,
  onSavePoint,
  onExportCsv,
  onRequestClear,
  onSelectPoint,
  onRequestDeletePoint,
}) {
  const { validCount, minDb, maxDb, strongestId, refDb, mixedFilters } = summarizePoints(points)
  const demoCount = points.filter((p) => p.demo).length
  const subnote = (p) => [p.demo && 'Simulação', p.material, p.note].filter(Boolean).join(' · ')
  const gpsText = (p) =>
    p.lat != null ? `±${Math.round(p.acc || 0)} m` : gpsPending.includes(p.id) ? 'buscando…' : '—'

  return (
    <section className="panel points-panel">
      <div className="panel-header">
        <div className="panel-heading-group">
          <h2 className="panel-title">Mapeamento de Pontos Acústicos</h2>
          <span className="panel-meta">
            {points.length} {points.length === 1 ? 'ponto registrado' : 'pontos registrados'}
            {strongestId != null && validCount > 1 ? ' · Mais forte em âmbar' : ''}
          </span>
          {demoCount > 0 && demoCount < points.length && (
            <span className="points-warning">
              Atenção: há pontos de simulação misturados com medições reais. Exclua-os antes de comparar.
            </span>
          )}
          {mixedFilters && (
            <span className="points-warning">
              Atenção: os pontos foram medidos com filtros diferentes. Para comparar, use o mesmo filtro em todos.
            </span>
          )}
        </div>

        <div className="points-actions">
          <button
            type="button"
            className="primary"
            disabled={!canSave}
            onClick={onSavePoint}
          >
            <IconPin size={15} />
            <span>{saveLabel}</span>
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={!points.length}
            onClick={onExportCsv}
          >
            <IconDownload size={15} />
            <span>Exportar CSV</span>
          </button>
          <button
            type="button"
            className="btn-ghost-danger"
            disabled={!points.length}
            onClick={onRequestClear}
          >
            <IconTrash size={15} />
            <span>Limpar</span>
          </button>
        </div>
      </div>

      {validCount > 0 && (
        <div className="bars-container">
          <div className="bars-caption">
            Intensidade de cada ponto, sem o ganho (barra maior = mais perto do vazamento)
          </div>
          <div className="bars">
            {points
              .filter((p) => pointLevelDb(p) != null)
              .map((p) => {
                const db = pointLevelDb(p)
                const h = pointBarPercent(db, minDb, maxDb)
                const isTop = p.id === strongestId
                return (
                  <button
                    key={p.id}
                    type="button"
                    className="bar"
                    onClick={() => onSelectPoint(p)}
                    title={`${p.name}: ${formatRelativeDb(db, refDb)} em relação ao primeiro ponto`}
                  >
                    <span className="bar-db">{formatRelativeDb(db, refDb)}</span>
                    <span className="bar-track">
                      <span className={`fill ${isTop ? 'top' : ''}`} style={{ height: `${h}%` }} />
                    </span>
                    <span className="bar-name">{p.name}</span>
                  </button>
                )
              })}
          </div>
        </div>
      )}

      {points.length === 0 ? (
        <div className="points-empty">
          Nenhum ponto registrado ainda. Com a escuta ativa, posicione o sensor e toque em <strong>Salvar Ponto</strong> para comparar os locais medidos.
        </div>
      ) : (
        <>
          {/* Desktop / Tablet structured table */}
          <div className="table-container desktop-table">
            <table>
              <thead>
                <tr>
                  <th>Ponto</th>
                  <th>Comparado ao 1º</th>
                  <th>Freq. forte (Hz)</th>
                  <th>Faixa</th>
                  <th>GPS</th>
                  <th className="col-actions">Ações</th>
                </tr>
              </thead>
              <tbody>
                {points.map((p) => {
                  const isTop = p.id === strongestId
                  return (
                    <tr
                      key={p.id}
                      className="table-row-clickable"
                      onClick={(e) => {
                        if (!e.target.closest('button')) onSelectPoint(p)
                      }}
                    >
                      <td>
                        <div className="point-name-cell">
                          <button type="button" className="point-open" onClick={() => onSelectPoint(p)}>
                            {p.name}
                          </button>
                          {subnote(p) && <span className="point-subnote">{subnote(p)}</span>}
                        </div>
                      </td>
                      <td>
                        <span className={isTop ? 'val-strongest' : ''}>
                          {formatRelativeDb(pointLevelDb(p), refDb)}
                        </span>
                      </td>
                      <td>{formatMetric(p.peakHz, 0)}</td>
                      <td>{describePointFilter(p)}</td>
                      <td>
                        {gpsText(p)}
                      </td>
                      <td className="col-actions">
                        <button
                          type="button"
                          className="btn-icon-danger"
                          onClick={() => onRequestDeletePoint(p)}
                          aria-label={`Excluir ${p.name}`}
                        >
                          <IconTrash size={14} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile touch-friendly card list */}
          <div className="mobile-points-list">
            {points.map((p) => {
              const isTop = p.id === strongestId
              return (
                <div key={p.id} className={`mobile-point-card ${isTop ? 'top' : ''}`}>
                  <button
                    type="button"
                    className="mobile-point-main"
                    onClick={() => onSelectPoint(p)}
                  >
                    <div className="mobile-point-top">
                      <strong>{p.name}</strong>
                      <span className={`mobile-point-db ${isTop ? 'top' : ''}`}>
                        {formatRelativeDb(pointLevelDb(p), refDb)}
                      </span>
                    </div>
                    <div className="mobile-point-meta">
                      <span>{formatMetric(p.peakHz, 0)} Hz</span>
                      <span>·</span>
                      <span>{describePointFilter(p)}</span>
                      <span>·</span>
                      <span>{gpsText(p) === '—' ? 'Sem GPS' : `GPS ${gpsText(p)}`}</span>
                    </div>
                    {subnote(p) && <div className="mobile-point-note">{subnote(p)}</div>}
                  </button>
                  <button
                    type="button"
                    className="btn-icon-danger"
                    onClick={() => onRequestDeletePoint(p)}
                    aria-label={`Excluir ${p.name}`}
                  >
                    <IconTrash size={16} />
                  </button>
                </div>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}
