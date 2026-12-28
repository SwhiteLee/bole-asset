import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function ghostscriptNotices() {
  return {
    name: 'ghostscript-notices',
    apply: 'build',
    generateBundle() {
      const directory = dirname(fileURLToPath(import.meta.resolve('@wasm-zoo/ghostscript')));
      const licenses = readdirSync(join(directory, 'THIRD-PARTY-LICENSES')).sort();
      const files = ['BUILDINFO.txt', 'LICENSE', 'LICENSE-Ghostscript.txt', 'LICENSE.wasm-zoo.txt',
        'ghostscript-config.txt', ...licenses.map((name) => 'THIRD-PARTY-LICENSES/' + name)];
      const source = files.map((name) => name + '\n\n' + readFileSync(join(directory, name), 'utf8')).join('\n\n');
      this.emitFile({ type: 'asset', fileName: 'assets/ghostscript-notices.txt', source });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), ghostscriptNotices()],
  server: {
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
  build: {
    outDir: '.lab/frontend',
    emptyOutDir: false,
  },
});
