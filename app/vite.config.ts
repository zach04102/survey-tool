import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The site is served from the top of its own address, https://survey.cs.unitegps.com/.
// BASE=/survey-tool/ builds it for a folder instead (backend/test/server.mjs serves it there).
export default defineConfig({
  plugins: [react()],
  base: process.env.BASE || '/',
});
