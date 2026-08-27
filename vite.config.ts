import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig({
  optimizeDeps: { include: ['ggwave'] },
  plugins: [
    // getUserMedia (needed for "Listen") requires a secure context: HTTPS or
    // localhost. Without this, opening the app from another device via LAN
    // IP (http://192.168.x.x) breaks with "getUserMedia is undefined".
    // Generates a self-signed certificate automatically (cached in
    // node_modules/.vite-plugin-basic-ssl); the browser will show an
    // untrusted-certificate warning the first time — you need to accept it
    // ("Advanced" → "Proceed anyway") once per device, after which
    // getUserMedia works normally.
    basicSsl(),
  ],
  server: { host: true },
});
