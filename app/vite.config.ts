import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The site is served from https://zach04102.github.io/survey-tool/. Change BASE for a custom domain ("/").
export default defineConfig({
  plugins: [react()],
  base: process.env.BASE || '/survey-tool/',
});
