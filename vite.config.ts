
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  const disableHmr = process.env.DISABLE_HMR === 'true';

  return {
    // IMPORTANT: Must match your GitHub repository name
    base: process.env.GITHUB_ACTIONS === 'true'
      ? '/hrms-main/'
      : '/',

    plugins: [
      react(),
      tailwindcss(),
    ],

    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },

    server: {
      port: 3000,
      host: '0.0.0.0',
      allowedHosts: true,
      hmr: disableHmr ? false : true,
      watch: disableHmr
        ? { ignored: ['**/*'] }
        : {},
    },

    build: {
      outDir: 'dist',
      assetsDir: 'assets',
      emptyOutDir: true,
    },
  };
});
