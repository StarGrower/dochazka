import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { devBackend } from './dev/backend.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [react(), devBackend()],
  // Jádro leží mimo tuhle složku a fflate by hledalo v mobilním node_modules.
  resolve: { alias: { fflate: here('./node_modules/fflate') } },
  server: { port: 1420, strictPort: true, fs: { allow: [here('..')] } },
  build: { target: 'es2022' },
});
