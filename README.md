# Geofone

App para encontrar vazamentos de água pelo som. A água que escapa do cano faz um chiado contínuo no chão: o app amplifica esse som no fone, filtra o ruído em volta e mede a intensidade em cada ponto, para você seguir até onde ela é maior.

Funciona no navegador e como app Android.

**[Abrir o app](https://geofone-app.web.app)** (sem sonda, toque em *Ver demonstração* na introdução)

## O que ele faz

- **Escuta ao vivo** com sonda USB, sonda no P2/P3 ou o microfone do aparelho. O microfone serve só para testar.
- **Filtros de 8ª ordem (48 dB/oitava)** com perfis prontos por tipo de cano, e filtro contra o zumbido de 50/60 Hz da rede elétrica.
- **Medição pelo nível mínimo dos últimos 3 segundos**: passos e carros passam, o vazamento continua.
- **Pontos salvos** com intensidade, frequência mais forte, GPS, tipo de tubulação e observações. O mais forte aparece em destaque.
- **Exportação em CSV** pronta para o Excel em português, com link do mapa de cada ponto.
- **Gravação** do som já filtrado.
- **Espectro na tela**, com escala de 1,5, 3 ou 6 kHz.
- **Limitador de picos**, para proteger o ouvido quando a sonda leva uma batida.

### Perfis de filtro

| Perfil | Faixa |
|---|---|
| PVC baixa pressão | 40 – 350 Hz |
| PVC / plástico | 100 – 800 Hz |
| Escuta no solo | 100 – 1500 Hz |
| Cano metálico | 500 – 2000 Hz |
| Furo alta pressão | 800 – 3500 Hz |
| Personalizado | você escolhe |

## Como usar em campo

1. Ligue a sonda e um fone de ouvido, de preferência fechado e com fio. Pelo alto-falante, o som volta para a sonda e vira apito.
2. Na aba **Filtros**, escolha o tipo de cano. Na dúvida, use PVC.
3. Encoste a sonda no chão, sobre a linha do cano, e espere uns 3 segundos.
4. Toque em **Salvar Ponto** e repita a cada 1 ou 2 metros.
5. Na aba **Pontos**, veja qual é o mais forte: é o mais perto do vazamento.

### Ligação da sonda

- **USB:** interfaces de áudio USB comuns (padrão USB Audio Class). No Android, pode precisar de adaptador OTG.
- **P2/P3:** o plugue precisa ter 4 contatos (TRRS, padrão CTIA). Com um P2 comum de 3 contatos, o aparelho volta para o microfone interno.
- **Sensor piezoelétrico puro:** use um pré-amplificador, para não perder os graves.

O botão de ajuda do app tem o desenho da pinagem e a lista de conexões.

## Rodar no computador

Precisa do Node.js 22.12 ou mais novo.

```bash
npm install
npm run dev
```

Abra `https://localhost:3000`. O navegador avisa que o certificado não é confiável, o que é esperado: ele é gerado localmente, porque o microfone só é liberado em HTTPS.

| Comando | O que faz |
|---|---|
| `npm run dev:celular` | Abre o servidor para a rede local, para testar no celular. Use só em rede confiável. |
| `npm test` | Roda os testes dos cálculos acústicos |
| `npm run build` | Gera o site em `dist/` |
| `npm run apk` | Gera o `geofone.apk` |
| `npm run deploy` | Publica no Firebase Hosting (precisa de acesso ao projeto) |

### Gerar o APK

Precisa do Android SDK 36 e de um JDK compatível. O app instala a partir do Android 7.0 (API 24).

Para assinar com a chave de release, crie `android/keystore.properties` com `storeFile`, `storePassword`, `keyAlias` e `keyPassword`. Sem esse arquivo, o APK sai com a chave de debug, que serve só para teste. Não envie a chave nem esse arquivo para o Git.

## Como funciona

```
sonda → canal → ganho → filtros → equalizador → volume → limitador → fone
                           ↓
             espectro, intensidade e gravação
```

Há dois motores de áudio com a mesma interface:

- **Web** (`src/audioEngine.js`): usa a Web Audio API.
- **Android** (`src/nativeAudioEngine.js` e `android/.../audio/`): captura, filtros e saída rodam em Java. A tela recebe só o espectro e os níveis prontos.

Nos dois, o app tenta captar o som sem supressão de ruído, cancelamento de eco nem ganho automático, porque esses recursos apagariam o chiado do vazamento. Nem todo aparelho permite: na versão web, o diagnóstico mostra o que ficou ligado.

Os pontos ficam salvos no próprio aparelho.

**Tecnologias:** React 19, Vite, Web Audio API, Capacitor e Java.
