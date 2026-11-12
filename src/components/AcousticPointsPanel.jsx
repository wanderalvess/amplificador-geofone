import { formatMetric, summarizePoints } from '../utils/acoustics'
import { IconDownload, IconPin, IconTrash } from './Icons'

export function AcousticPointsPanel({
  points,
  running,
  saving,
  onSavePoint,
  onExportCsv,
  onRequestClear,
  onSelectPoint,
  onRequestDeletePoint,
}) {
  const { validCount, minDb, maxDb, strongestId } = summarizePoints(points)

  return (
    <section className="panel points-panel">
      <div className="panel-header">
        <div className="panel-heading-group">
          <h2 className="panel-title">Mapeamento de Pontos Acústicos</h2>
          <span className="panel-meta">
            {points.length} {points.length === 1 ? 'ponto registrado' : 'pontos registrados'}
            {strongestId != null && validCount > 1 ? ' · Maior intensidade destacada em âmbar' : ''}
          </span>
        </div>

        <div className="points-actions">
          <button
            type="button"
            className="primary"
            disabled={!running || saving}
            onClick={onSavePoint}
          >
            <IconPin size={15} />
            <span>{saving ? 'Capturando GPS...' : 'Salvar Ponto'}</span>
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
            Comparativo de nível mínimo contínuo (barra maior indica maior proximidade do vazamento)
          </div>
          <div className="bars">
            {points
              .filter((p) => p.minDb != null && Number.isFinite(p.minDb))
              .map((p) => {
                const h = maxDb === minDb ? 100 : 18 + ((p.minDb - minDb) / (maxDb - minDb)) * 82
                const isTop = p.id === strongestId
                return (
                  <button
                    key={p.id}
                    type="button"
                    className="bar"
                    onClick={() => onSelectPoint(p)}
                    title={`${p.name}: ${p.minDb.toFixed(1)} dBFS`}
                  >
                    <span className="bar-db">{p.minDb.toFixed(0)}</span>
                    <div className={`fill ${isTop ? 'top' : ''}`} style={{ height: `${h}%` }} />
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
                  <th>Mín (dBFS)</th>
                  <th>Pico (Hz)</th>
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
                      onClick={() => onSelectPoint(p)}
                    >
                      <td>
                        <div className="point-name-cell">
                          <strong>{p.name}</strong>
                          {(p.material || p.note) && (
                            <span className="point-subnote">
                              {[p.material, p.note].filter(Boolean).join(' · ')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <span className={isTop ? 'val-strongest' : ''}>
                          {formatMetric(p.minDb)}
                        </span>
                      </td>
                      <td>{formatMetric(p.peakHz, 0)}</td>
                      <td>{p.lo ? `${p.lo}–${p.hi} Hz` : 'Bypass'}</td>
                      <td>
                        {p.lat != null ? `±${Math.round(p.acc || 0)}m` : '—'}
                      </td>
                      <td className="col-actions" onClick={(e) => e.stopPropagation()}>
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
                        {formatMetric(p.minDb)} dBFS
                      </span>
                    </div>
                    <div className="mobile-point-meta">
                      <span>Pico {formatMetric(p.peakHz, 0)} Hz</span>
                      <span>·</span>
                      <span>{p.lo ? `${p.lo}–${p.hi} Hz` : 'Bypass'}</span>
                      {p.lat != null && (
                        <>
                          <span>·</span>
                          <span>GPS ±{Math.round(p.acc || 0)}m</span>
                        </>
                      )}
                    </div>
                    {(p.material || p.note) && (
                      <div className="mobile-point-note">
                        {[p.material, p.note].filter(Boolean).join(' · ')}
                      </div>
                    )}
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
