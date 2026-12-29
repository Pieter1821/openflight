import { defineConfig, type Plugin } from 'vite';
import { GET } from './api/metar.ts';

/** The public address of the site, without a slash at the end. Link previews need full addresses. */
const host = process.env.SITE_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL || '';
const site = host && (/^https?:/.test(host) ? host : `https://${host}`).replace(/\/+$/, '');
/** Where the shared sky runs. While developing it is next door. A build without an address flies solo, unless our own server hands out the page. */
const sky = process.env.SKY_SERVER || '';
const address: Plugin = { name: 'address', transformIndexHtml: (html, page) => ({ html: html.replaceAll('%SITE%', site).replaceAll('%SKY%', sky || (page.server ? '/ws' : '')), tags: site ? [{ tag: 'link', attrs: { rel: 'canonical', href: `${site}/` }, injectTo: 'head' }, { tag: 'meta', attrs: { property: 'og:url', content: `${site}/` }, injectTo: 'head' }] : [] }) };

/** Weather reports, passed on the way Vercel does it on the live site. */
const reports: Plugin = { name: 'reports', configureServer: (s) => { s.middlewares.use('/api/metar', async (q, r) => { const a = await GET(new Request(new URL(q.originalUrl ?? '/', 'http://x'))); r.writeHead(a.status, Object.fromEntries(a.headers)).end(await a.text()); }); } };

export default defineConfig({
  plugins: [address, reports],
  server: { port: 5173, strictPort: true, proxy: { '/ws': { target: 'ws://127.0.0.1:8787', ws: true } } },
  // The drawing library changes less often than the game, so browsers can keep it when the game is updated.
  build: { target: 'es2023', sourcemap: false, chunkSizeWarningLimit: 700, rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three/ }] } } } },
  worker: { format: 'es' },
});
