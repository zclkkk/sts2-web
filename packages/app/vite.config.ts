import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig({
  root: __dirname,
  base: './',
  publicDir: 'public',
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact', keepNames: false },
  resolve: { alias: { '@sts2/core': path.resolve(__dirname, '../core/src/index.ts') } },
  server: { port: 47173, strictPort: true, host: '127.0.0.1', fs: { allow: [path.resolve(__dirname, '../..')] } },
  // Bundle goes to js/ so it never mixes with the game's assets/ tree (copied from public/).
  build: {
    target: 'es2022', chunkSizeWarningLimit: 20000, sourcemap: false, assetsDir: 'js',
    // Emit skeletons as separate binary files.
    assetsInlineLimit: (file) => (file.endsWith('.skel') ? false : undefined),
    rollupOptions: { output: { assetFileNames: (a) => `js/[name]-[hash]${a.names[0]?.endsWith('.skel') ? '.bin' : '[extname]'}` } },
  },
  preview: { port: 47174, strictPort: true, host: '127.0.0.1' },
  optimizeDeps: { include: ['html-to-image'], exclude: ['@sts2/core'] },
});
