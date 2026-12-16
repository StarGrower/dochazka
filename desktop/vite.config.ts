import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { devBackend } from './dev/backend.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [react(), devBackend()],
  // Jádro leží mimo tuhle složku a knihovny by hledalo v mobilním node_modules.
  resolve: { alias: { fflate: here('./node_modules/fflate'), qrcode: here('./node_modules/qrcode') } },
  server: { port: 1420, strictPort: true, fs: { allow: [here('..')] } },
  build: { target: 'es2022' },
});
