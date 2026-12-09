import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

// HTTPS com certificado autoassinado: o navegador só libera o microfone em contexto seguro,
// então para testar no celular pela rede local (https://IP:3000) o HTTPS precisa estar ligado.
export default defineConfig({
  plugins: [react(), basicSsl()],
  server: { host: '0.0.0.0', port: 3000, allowedHosts: true },
})
