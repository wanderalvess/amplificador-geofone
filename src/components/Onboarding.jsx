import { useEffect, useState } from 'react'
import { classifyInputDevice } from '../utils/acoustics'
import { IconHeadphones, IconPin, IconPlay, IconRadio, IconSliders, IconWaves } from './Icons'

export const ONBOARDING_KEY = 'geofone-onboarding-v1'

// Três origens possíveis do som. `match` diz se um dispositivo detectado pertence a ela.
const SOURCES = [
  {
    id: 'usb',
    title: 'Sonda USB',
    desc: 'Sonda ou interface de áudio ligada na entrada USB-C do celular (com adaptador OTG se preciso).',
    tip: 'Melhor qualidade. Recomendado para trabalho de campo.',
    match: (label) => classifyInputDevice(label) === 'Interface / Microfone USB',
  },
  {
    id: 'p2',
    title: 'Sonda no P2',
    desc: 'Sonda com cabo P2/P3 ligada na entrada de fone do celular (ou em adaptador P2→USB-C).',
    tip: 'O cabo precisa ser de 4 polos (TRRS) para o celular reconhecer como microfone.',
    match: (label) => classifyInputDevice(label) === 'P2 / P3 / Interface Analógica',
  },
  {
    id: 'mic',
    title: 'Microfone do celular',
    desc: 'Usa o microfone do próprio aparelho. Serve para conhecer o app e testar, não para achar vazamento.',
    tip: 'Capta o ar, não o chão: a leitura não é confiável em campo.',
    match: (label) => classifyInputDevice(label) === 'Microfone Interno',
  },
]

const STEPS = ['intro', 'source', 'headphones', 'howto']

export function sourceOfLabel(label) {
  return SOURCES.find((s) => s.match(label || ''))?.id || null
}

export function Onboarding({ open, sourceOnly = false, devices, onRefreshDevices, onFinish, onDemo, onClose }) {
  // sourceOnly: aberto pelo atalho "Trocar fonte" — só a escolha da origem.
  const steps = sourceOnly ? ['source'] : STEPS
  const [step, setStep] = useState(0)
  const [picked, setPicked] = useState(null)

  useEffect(() => {
    if (!open) return
    setStep(0)
    onRefreshDevices?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sourceOnly])

  const detected = Object.fromEntries(SOURCES.map((s) => [s.id, devices.find((d) => s.match(d.label))]))

  // Sugere sozinho a melhor fonte conectada (USB > P2 > microfone).
  useEffect(() => {
    if (!open) return
    setPicked((cur) => {
      if (cur && detected[cur]) return cur
      return SOURCES.find((s) => detected[s.id])?.id || cur || 'mic'
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, devices])

  if (!open) return null

  const name = steps[step]
  const last = step === steps.length - 1
  const pickedDevice = picked ? detected[picked] : null

  const finish = () => onFinish(pickedDevice?.deviceId || '', picked)

  return (
    <div className="onb-backdrop" role="dialog" aria-modal="true" aria-label="Introdução ao Geofone">
      <div className="onb-panel">
        <div className="onb-top">
          <div className="onb-dots" aria-label={`Passo ${step + 1} de ${steps.length}`}>
            {steps.length > 1 && steps.map((s, i) => (
              <span key={s} className={`onb-dot ${i === step ? 'active' : ''} ${i < step ? 'done' : ''}`} />
            ))}
          </div>
          <button type="button" className="onb-skip" onClick={onClose}>
            {sourceOnly ? 'Cancelar' : 'Pular'}
          </button>
        </div>

        <div className="onb-body">
          {name === 'intro' && (
            <>
              <div className="onb-hero" aria-hidden="true">
                <IconWaves size={40} />
              </div>
              <h2 className="onb-title">Ache o vazamento pelo som</h2>
              <p className="onb-lead">
                A água escapando do cano faz um chiado contínuo no chão. O app amplifica esse som no seu fone e mede
                a intensidade em cada ponto, para você seguir até onde ela é maior.
              </p>
              <ul className="onb-list">
                <li>
                  <IconRadio size={20} /> <span><b>Escute</b> com a sonda encostada no chão ou no registro.</span>
                </li>
                <li>
                  <IconSliders size={20} /> <span><b>Filtre</b> a faixa do tipo de cano para tirar ruído de carro e vento.</span>
                </li>
                <li>
                  <IconPin size={20} /> <span><b>Compare</b> pontos salvos: o mais forte fica em âmbar.</span>
                </li>
              </ul>
            </>
          )}

          {name === 'source' && (
            <>
              <h2 className="onb-title">De onde vem o som?</h2>
              <p className="onb-lead">Ligue a sonda antes de escolher. O app mostra o que já está conectado.</p>
              <div className="onb-sources" role="radiogroup" aria-label="Origem do áudio">
                {SOURCES.map((s) => {
                  const dev = detected[s.id]
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="radio"
                      aria-checked={picked === s.id}
                      className={`onb-source ${picked === s.id ? 'active' : ''}`}
                      onClick={() => setPicked(s.id)}
                    >
                      <span className="onb-source-head">
                        <span className="onb-source-title">{s.title}</span>
                        <span className={`onb-badge ${dev ? 'ok' : ''}`}>{dev ? (s.id === 'mic' ? 'Disponível' : 'Conectada') : 'Não detectada'}</span>
                      </span>
                      <span className="onb-source-desc">{s.desc}</span>
                      {dev && <span className="onb-source-dev">{dev.label}</span>}
                      {picked === s.id && <span className="onb-source-tip">{s.tip}</span>}
                    </button>
                  )
                })}
              </div>
              {picked && !pickedDevice && picked !== 'mic' && (
                <p className="onb-warn">
                  Essa sonda não foi detectada. Confira o cabo e toque em <b>Procurar de novo</b>. Se continuar sem
                  aparecer, o app usa a entrada padrão do celular.
                </p>
              )}
              <button type="button" className="onb-link" onClick={() => onRefreshDevices?.()}>
                Procurar de novo
              </button>
            </>
          )}

          {name === 'headphones' && (
            <>
              <div className="onb-hero" aria-hidden="true">
                <IconHeadphones size={40} />
              </div>
              <h2 className="onb-title">Use fone de ouvido</h2>
              <p className="onb-lead">
                O som amplificado só sai no fone. Pelo alto-falante ele voltaria para a sonda e viraria microfonia
                (apito), então o app deixa o retorno mudo até você conectar um fone.
              </p>
              <ul className="onb-list">
                <li>
                  <span className="onb-num">1</span> <span>Prefira fone <b>fechado</b>, que isola o barulho da rua.</span>
                </li>
                <li>
                  <span className="onb-num">2</span> <span>Comece com o volume baixo: uma batida na haste faz um estalo forte.</span>
                </li>
                <li>
                  <span className="onb-num">3</span> <span>Fone Bluetooth funciona, mas atrasa o som. Com fio é melhor.</span>
                </li>
              </ul>
            </>
          )}

          {name === 'howto' && (
            <>
              <h2 className="onb-title">Como procurar em campo</h2>
              <ol className="onb-steps">
                <li>
                  <b>Escolha o tipo de cano</b> na aba <i>Filtros</i> (PVC, metálico…). Na dúvida, deixe PVC.
                </li>
                <li>
                  <b>Encoste a sonda</b> firme no chão, sobre a linha do cano, e fique parado uns 3 segundos.
                </li>
                <li>
                  <b>Olhe a Intensidade</b> no topo da tela. Ela usa o nível mais baixo dos últimos 3 s, então passos e
                  carros passando não enganam.
                </li>
                <li>
                  <b>Toque em Salvar Ponto</b> e repita a cada 1–2 metros ao longo do cano.
                </li>
                <li>
                  <b>Vá para a aba Pontos:</b> o ponto em <span className="onb-amber">âmbar</span> é o mais forte, o
                  mais perto do vazamento.
                </li>
              </ol>
            </>
          )}
        </div>

        <div className="onb-footer">
          {step > 0 ? (
            <button type="button" className="onb-btn ghost" onClick={() => setStep(step - 1)}>
              Voltar
            </button>
          ) : sourceOnly ? (
            <span />
          ) : (
            <button type="button" className="onb-btn ghost" onClick={onDemo}>
              Ver demonstração
            </button>
          )}
          {last ? (
            <button type="button" className="onb-btn primary" onClick={finish}>
              <IconPlay size={16} /> Começar a escutar
            </button>
          ) : (
            <button type="button" className="onb-btn primary" onClick={() => setStep(step + 1)}>
              Continuar
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
