import { Modal } from './Modal'
import { classifyInputDevice, formatMetric } from '../utils/acoustics'

export function HardwareModal({ open, onClose, info, running, isDemo }) {
  const secureOk = typeof window !== 'undefined' && window.isSecureContext
  const mediaOk = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)
  const geoOk = typeof navigator !== 'undefined' && Boolean(navigator.geolocation)

  const flags = info?.settings
    ? [
        {
          key: 'echoCancellation',
          label: 'Cancelamento de Eco',
          val: info.settings.echoCancellation,
        },
        {
          key: 'noiseSuppression',
          label: 'Supressão de Ruído (DSP)',
          val: info.settings.noiseSuppression,
        },
        {
          key: 'autoGainControl',
          label: 'Controle Automático de Ganho',
          val: info.settings.autoGainControl,
        },
        {
          key: 'voiceIsolation',
          label: 'Isolamento de Voz do Sistema',
          val: info.settings.voiceIsolation,
        },
      ]
    : []

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Diagnóstico de Hardware & Áudio"
      subtitle="Verificação da cadeia de entrada, navegador e parâmetros de processamento bruto"
      maxWidth={560}
      footer={
        <button type="button" className="primary" onClick={onClose}>
          Entendido
        </button>
      }
    >
      <div className="diag-section">
        <h3 className="diag-heading">Ambiente do Navegador</h3>
        <div className="diag-rows">
          <div className="diag-row">
            <span>Contexto Seguro (HTTPS)</span>
            <span className={secureOk ? 'status-ok' : 'status-bad'}>
              {secureOk ? '● Ativo' : '✖ Requer HTTPS'}
            </span>
          </div>
          <div className="diag-row">
            <span>API de Captura de Áudio</span>
            <span className={mediaOk ? 'status-ok' : 'status-bad'}>
              {mediaOk ? '● Suportada' : '✖ Indisponível'}
            </span>
          </div>
          <div className="diag-row">
            <span>Geolocalização (GPS)</span>
            <span className={geoOk ? 'status-ok' : 'status-warn'}>
              {geoOk ? '● Disponível' : '▲ Não disponível'}
            </span>
          </div>
        </div>
      </div>

      <div className="diag-section">
        <h3 className="diag-heading">Interface Ativa</h3>
        {running && info ? (
          <>
            <div className="diag-rows">
              <div className="diag-row">
                <span>Dispositivo</span>
                <strong className="mono-val">{info.label || (isDemo ? 'Simulador Acústico' : 'Entrada Padrão')}</strong>
              </div>
              <div className="diag-row">
                <span>Tipo Detectado</span>
                <span className="mono-val">{classifyInputDevice(info.label)}</span>
              </div>
              <div className="diag-row">
                <span>Canais / Amostragem</span>
                <strong className="mono-val">
                  {info.channels || 1} {info.channels > 1 ? 'canais' : 'canal'} · {info.sampleRate} Hz
                </strong>
              </div>
              <div className="diag-row">
                <span>Latência Base / Saída</span>
                <strong className="mono-val">
                  {formatMetric((info.baseLatency || 0) * 1000, 0)} ms
                  {info.outputLatency ? ` + ${formatMetric(info.outputLatency * 1000, 0)} ms` : ''}
                </strong>
              </div>
            </div>

            <div className="diag-flags">
              {flags.map((f) => {
                const isIdeal = f.val === false
                const isUnknown = f.val == null
                return (
                  <div key={f.key} className="diag-row">
                    <span>{f.label}</span>
                    <span className={isIdeal ? 'status-ok' : isUnknown ? 'status-muted' : 'status-bad'}>
                      {isIdeal ? '● Desativado (Ideal)' : isUnknown ? 'Não informado' : '▲ Ativo (Pode atenuar vazamento)'}
                    </span>
                  </div>
                )
              })}
            </div>
          </>
        ) : (
          <p className="diag-empty">
            Nenhuma captura em execução. Inicie a escuta com o sensor conectado (iRig, P2/P3 TRRS ou USB) para inspecionar canais, taxa de amostragem e flags do sistema.
          </p>
        )}
      </div>

      <div className="diag-section">
        <h3 className="diag-heading">Recomendações de Operação em Campo</h3>
        <ul className="diag-list">
          <li>Utilize fone de ouvido fechado para evitar realimentação acústica (microfonia) entre o retorno e o geofone.</li>
          <li>Em interfaces USB estéreo de 2 entradas, use o seletor de Canal 1 / Canal 2 caso o som entre apenas em um dos lados.</li>
          <li>Aguarde pelo menos 3 segundos de estabilização na haste antes de registrar o ponto para leitura precisa do nível mínimo contínuo.</li>
        </ul>
      </div>
    </Modal>
  )
}
