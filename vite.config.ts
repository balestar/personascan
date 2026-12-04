import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** Serve scrambled Authenticator APK path (same as Netlify redirect). */
function scrambledApkPlugin(): Plugin {
  const rewrite = (req: { url?: string }) => {
    if (req.url && req.url.split('?')[0] === '/dl/x7k9qm2p/psa') {
      req.url = '/downloads/persona-scan-authenticator.apk'
    }
  }
  return {
    name: 'scrambled-apk',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        rewrite(req)
        next()
      })
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => {
        rewrite(req)
        next()
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), scrambledApkPlugin()],
  server: {
    headers: {
      'Permissions-Policy': 'clipboard-read=(self), clipboard-write=(self)',
    },
    proxy: {
      '/api': {
        target: 'http://localhost:8888',
        changeOrigin: true,
      },
    },
  },
})
