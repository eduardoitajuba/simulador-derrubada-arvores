import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Cada modo vira um HTML autocontido em dist/. O vite-plugin-singlefile não aceita
// várias entradas num mesmo build, então `npm run build` roda uma passada por página.
const PAGES = { didatico: 'index.html', realista: 'realista.html' };

export default defineConfig(({ command, mode }) => {
  if (command === 'serve') return {};                 // dev: as duas páginas servidas normalmente
  const page = PAGES[mode];
  if (!page) throw new Error(`Use --mode ${Object.keys(PAGES).join(' | ')} (recebido: ${mode})`);
  return {
    plugins: [viteSingleFile()],
    build: { emptyOutDir: false, rollupOptions: { input: page } }
  };
});
