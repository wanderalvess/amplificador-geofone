import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

// HTTPS com certificado autoassinado: o navegador só libera o microfone em contexto seguro,
// então para testar no celular pela rede local (https://IP:3000) o HTTPS precisa estar ligado.
// O `npm run dev` atende só este computador. Para abrir no celular, use `npm run dev:celular`,
// só em rede confiável: ele deixa o servidor visível para todos os aparelhos da rede.
export default defineConfig({
  plugins: [react(), basicSsl()],
  server: { port: 3000 },
})
