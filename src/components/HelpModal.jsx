import { useState } from 'react'
import { Modal } from './Modal'
import { LEAK_SIGNATURES } from '../utils/acoustics'

const HELP_TABS = [
  { id: 'overview', label: 'Como funciona' },
  { id: 'signatures', label: 'Assinaturas' },
  { id: 'pinout', label: 'Pinagem P2 / P3' },
  { id: 'usb', label: 'USB & Conexões' },
]

export function HelpModal({ open, onClose, onOpenDiagnostics, onApplySignature }) {
  const [tab, setTab] = useState('overview')

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Guia de Uso, Pinagens & Conexões"
      subtitle="Entenda o processamento acústico, assinaturas mapeadas de vazamentos e como ligar sensores P2/P3 e USB"
      maxWidth={660}
      footer={
        <div className="modal-footer-split">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              onClose()
              onOpenDiagnostics?.()
            }}
          >
            Ver Diagnóstico Ativo
          </button>
          <button type="button" className="primary" onClick={onClose}>
            Fechar Guia
          </button>
        </div>
      }
    >
      <div className="help-tabs" role="tablist" aria-label="Tópicos de ajuda">
        {HELP_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`help-tab-btn ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="help-section">
          <div className="help-flow">
            <div className="help-flow-step">
              <span className="help-step-num">01</span>
              <div>
                <strong>Captura Bruta (Sem Filtro de Voz)</strong>
                <p>O navegador solicita áudio sem cancelamento de eco, supressão de ruído ou controle automático de ganho, preservando o chiado contínuo do vazamento.</p>
              </div>
            </div>
            <div className="help-flow-step">
              <span className="help-step-num">02</span>
              <div>
                <strong>Seleção de Canal & Pré-Amp</strong>
                <p>Permite escolher Canal 1, Canal 2 ou soma L+R em interfaces USB estéreo e ajustar o ganho de entrada antes do filtro.</p>
              </div>
            </div>
            <div className="help-flow-step">
              <span className="help-step-num">03</span>
              <div>
                <strong>Filtros Digitais 8ª Ordem (48 dB/oit)</strong>
                <p>Escolha Band-Pass, High-Pass ou Low-Pass para cortar roncos de tráfego/vento ou ruídos agudos e isolar a faixa do vazamento.</p>
              </div>
            </div>
            <div className="help-flow-step">
              <span className="help-step-num">04</span>
              <div>
                <strong>Proteção Auditiva & Nível Mínimo (3s)</strong>
                <p>Um compressor/limiter trava picos bruscos (batida da haste). O indicador principal é o <strong>Nível Mínimo (3s)</strong>: ruídos passageiros somem, mas o vazamento mantém o piso sonoro elevado.</p>
              </div>
            </div>
          </div>

          <div className="help-callout-grid">
            <div className="help-tip-box">
              <strong>Faixas de referência</strong>
              <p>PVC baixa pressão: 40–350 Hz · PVC próximo: 100–800 Hz · Tubo metálico: 500–2000 Hz · Furo alta pressão: 800–3500 Hz.</p>
            </div>
            <div className="help-tip-box">
              <strong>Teste A/B rápido</strong>
              <p>Segure o botão de Teste A/B para ouvir o áudio sem filtro e confirmar se o som é contínuo ou interferência externa.</p>
            </div>
          </div>
        </div>
      )}

      {tab === 'signatures' && (
        <div className="help-section">
          <p className="modal-callout">
            Pesquisas acústicas (<strong>NRC Canada / ISVR Southampton</strong>) e bases públicas de redes de água mostram que a assinatura muda conforme o material do tubo, a pressão e o formato da ruptura. Toque em <strong>Aplicar</strong> para configurar o filtro direto no perfil correspondente.
          </p>

          <div className="sig-list">
            {LEAK_SIGNATURES.map((sig) => (
              <div key={sig.id} className="sig-card">
                <div className="sig-card-head">
                  <div className="sig-title-wrap">
                    <strong className="sig-title">{sig.title}</strong>
                    <span className="sig-band-badge">{sig.bandLabel}</span>
                  </div>
                  {onApplySignature && (
                    <button
                      type="button"
                      className="btn-compact"
                      onClick={() => {
                        onApplySignature(sig)
                        onClose()
                      }}
                    >
                      Aplicar
                    </button>
                  )}
                </div>
                <p className="sig-desc">{sig.behavior}</p>
                <span className="sig-source">Referência: {sig.source}</span>
              </div>
            ))}
          </div>

          <p className="modal-callout">
            <strong>Bases abertas mapeadas (Mendeley Data):</strong> Hong Kong WDN Field Dataset (<code>10.17632/hkn8mxcjyz.1</code>, ~90 vazamentos reais em campo) e PVC Leak Testbed Benchmark (<code>10.17632/tbrnp6vrnj.1</code>, 280 medições de orifício, trinca longitudinal, circunferencial e junta).
          </p>
        </div>
      )}

      {tab === 'pinout' && (
        <div className="help-section">
          <p className="modal-callout">
            Celulares, tablets e notebooks atuais utilizam conector combo <strong>P3 TRRS padrão CTIA</strong> (4 contatos). Ligar um cabo <strong>P2 TRS (3 vias)</strong> comum direto na entrada P3 coloca o pino de microfone em curto com o terra, fazendo o aparelho voltar para o microfone interno.
          </p>

          <div className="pinout-diagram-card">
            <div className="pinout-svg-wrap">
              <svg viewBox="0 0 540 165" className="pinout-svg" role="img" aria-label="Diagrama de pinagem P3 TRRS CTIA de 4 vias">
                {/* Plug barrel & handle */}
                <rect x="20" y="54" width="110" height="56" rx="6" fill="#192434" stroke="#475569" strokeWidth="1.5" />
                <text x="75" y="86" textAnchor="middle" fill="#94a3b8" fontSize="11" fontFamily="monospace">CORPO / CABO</text>

                {/* Sleeve (S) - MIC */}
                <rect x="130" y="62" width="84" height="40" fill="#0284c7" fillOpacity="0.28" stroke="#38bdf8" strokeWidth="1.5" />
                <text x="172" y="86" textAnchor="middle" fill="#38bdf8" fontSize="12" fontWeight="700" fontFamily="monospace">S (MIC)</text>

                {/* Ring 2 (R2) - GND */}
                <rect x="220" y="62" width="66" height="40" fill="#334155" stroke="#94a3b8" strokeWidth="1.5" />
                <text x="253" y="86" textAnchor="middle" fill="#e2e8f0" fontSize="12" fontWeight="700" fontFamily="monospace">R2 (GND)</text>

                {/* Ring 1 (R1) - R */}
                <rect x="292" y="62" width="66" height="40" fill="#1e293b" stroke="#64748b" strokeWidth="1.5" />
                <text x="325" y="86" textAnchor="middle" fill="#cbd5e1" fontSize="12" fontWeight="700" fontFamily="monospace">R1 (R)</text>

                {/* Tip (T) - L */}
                <path d="M364 62 H424 L444 74 V90 L424 102 H364 Z" fill="#1e293b" stroke="#64748b" strokeWidth="1.5" />
                <text x="399" y="86" textAnchor="middle" fill="#cbd5e1" fontSize="12" fontWeight="700" fontFamily="monospace">T (L)</text>

                {/* Insulation bands */}
                <rect x="214" y="62" width="6" height="40" fill="#05080d" />
                <rect x="286" y="62" width="6" height="40" fill="#05080d" />
                <rect x="358" y="62" width="6" height="40" fill="#05080d" />

                {/* Callout lines */}
                <line x1="172" y1="62" x2="172" y2="28" stroke="#38bdf8" strokeWidth="1.2" />
                <text x="172" y="20" textAnchor="middle" fill="#38bdf8" fontSize="11" fontWeight="600">Sinal Geofone (+)</text>

                <line x1="253" y1="102" x2="253" y2="138" stroke="#94a3b8" strokeWidth="1.2" />
                <text x="253" y="153" textAnchor="middle" fill="#cbd5e1" fontSize="11">Terra / Malha (GND)</text>

                <line x1="325" y1="62" x2="325" y2="28" stroke="#64748b" strokeWidth="1.2" />
                <text x="325" y="20" textAnchor="middle" fill="#94a3b8" fontSize="11">Fone Dir (R)</text>

                <line x1="400" y1="102" x2="400" y2="138" stroke="#64748b" strokeWidth="1.2" />
                <text x="400" y="153" textAnchor="middle" fill="#94a3b8" fontSize="11">Fone Esq (L)</text>
              </svg>
            </div>
            <div className="pinout-legend-note">
              Padrão <strong>CTIA</strong> (Apple, Samsung, Motorola, iRig, PCs atuais): Ponta = L · Anel 1 = R · Anel 2 = GND · Base = Microfone (+). No padrão antigo <strong>OMTP</strong>, Anel 2 e Base são invertidos.
            </div>
          </div>

          <div className="diag-rows">
            <div className="diag-row">
              <span>Plugue P2 Estéreo (TRS 3 vias)</span>
              <span className="status-warn">Requer adaptador P3 TRRS (divisor Y)</span>
            </div>
            <div className="diag-row">
              <span>Entrada P2 dedicada de PC (Rosa)</span>
              <span className="status-ok">Ponta (T) = Sinal · Base (S) = Terra (TRS)</span>
            </div>
            <div className="diag-row">
              <span>Sensor Piezoelétrico puro</span>
              <span className="status-warn">Use pré-amp / iRig (evita perda de graves)</span>
            </div>
          </div>
        </div>
      )}

      {tab === 'usb' && (
        <div className="help-section">
          <div className="diag-rows">
            <div className="diag-row">
              <span>Interface USB (Focusrite, Behringer, iRig USB)</span>
              <span className="status-ok">Plug-and-play (UAC1 / UAC2)</span>
            </div>
            <div className="diag-row">
              <span>Interface USB de 2 canais (L/R)</span>
              <span className="status-ok">Selecione Canal 1 ou Canal 2 no app</span>
            </div>
            <div className="diag-row">
              <span>Adaptador USB-C / Lightning → P3</span>
              <span className="status-warn">Exige chip ADC de microfone integrado</span>
            </div>
            <div className="diag-row">
              <span>Fone Bluetooth</span>
              <span className="status-bad">Evite (corta baixas frequências e comprime)</span>
            </div>
          </div>

          <div className="help-callout-grid">
            <div className="help-tip-box">
              <strong>Android (USB-C / OTG)</strong>
              <p>O Chrome nem sempre muda automaticamente para a placa USB-C. Após plugar, toque em <strong>Atualizar</strong> na Entrada de Áudio e selecione o dispositivo USB na lista.</p>
            </div>
            <div className="help-tip-box">
              <strong>iPhone / iPad (iOS Safari)</strong>
              <p>Se usar adaptador Lightning/USB-C e o iPhone continuar no microfone interno, verifique <em>Ajustes → Sons</em> com o cabo plugado e conceda permissão de microfone ao Safari.</p>
            </div>
          </div>

          <p className="modal-callout">
            <strong>Hardware customizado (ESP32 / Arduino):</strong> Placas que enviam números pela porta serial USB (COM/UART) não são reconhecidas como placa de som pelo sistema operacional — para áudio direto no navegador, o hardware precisa operar em modo <strong>USB Audio Class (UAC)</strong> ou passar por uma entrada P2/P3/USB analógica.
          </p>
        </div>
      )}
    </Modal>
  )
}
