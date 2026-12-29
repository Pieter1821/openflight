import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { PROTOCOL } from '../src/net/protocol.ts';
import { Sky, TICK_HZ } from './sky.ts';
import { roomOf } from '../src/game/settings.ts';
import { GET as report } from '../api/metar.ts';

/** One process serves the built game and the shared sky. HOST=0.0.0.0 opens it to your network. */
const PORT = Number(process.env.PORT ?? 8787), HOST = process.env.HOST ?? '127.0.0.1', MAX = Number(process.env.MAX_PILOTS ?? 2000), PER_IP = Number(process.env.PER_IP ?? 200);
const dist = join(fileURLToPath(new URL('..', import.meta.url)), 'dist'), open = new Sky(), perIp = new Map<string, number>();
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.json': 'application/json' };
const work: number[] = [];
/** The public sky is always there. A private room appears with its first pilot and goes with its last. */
const skies = new Map<string, Sky>([['', open]]), MAX_ROOMS = Number(process.env.MAX_ROOMS ?? 1000); let connected = 0;
/** Null when every private room is taken. A room is never swapped for the public sky: whoever asked for one does not want strangers. */
const skyOf = (room: string): Sky | null => { let s = skies.get(room); if (!s) { if (skies.size > MAX_ROOMS) return null; skies.set(room, (s = new Sky(undefined, true))); } return s; };
const sweep = () => { for (const [k, s] of skies) if (k && !s.pilots.size) skies.delete(k); };
const totals = () => { const t = { flying: 0, rooms: skies.size - 1, bytesOut: 0, packetsOut: 0, bytesIn: 0, dropped: 0, rejected: 0 }; for (const s of skies.values()) { t.flying += s.flying; for (const k of ['bytesOut', 'packetsOut', 'bytesIn', 'dropped', 'rejected'] as const) t[k] += s.stats[k]; } return t; };

const http = createServer(async (q, r) => {
  const path = new URL(q.url ?? '/', 'http://x').pathname;
  if (path === '/health') { const s = [...work].sort((a, b) => a - b); r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ connected, tickP50: s[(s.length * 0.5) | 0] ?? 0, tickP99: s[(s.length * 0.99) | 0] ?? 0, cpu: process.cpuUsage(), rss: process.memoryUsage.rss(), ...totals() })); return; }
  if (q.method !== 'GET' && q.method !== 'HEAD') { r.writeHead(405).end(); return; }
  if (path === '/api/metar') { const a = await report(new Request(new URL(q.url ?? '/', 'http://x'))); r.writeHead(a.status, Object.fromEntries(a.headers)).end(await a.text()); return; }
  let file: string; try { file = normalize(join(dist, path === '/' ? 'index.html' : decodeURIComponent(path))); } catch { r.writeHead(400).end(); return; }
  if (!file.startsWith(dist + sep)) { r.writeHead(403).end(); return; }
  /* The page is told that the shared sky is right here. */
  try { let b = await readFile(file); if (file.endsWith('index.html')) b = Buffer.from(b.toString().replace('name="sky" content=""', 'name="sky" content="/ws"')); r.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff' }).end(b); } catch { r.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); }
});

const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 512, perMessageDeflate: false });
wss.on('connection', (ws: WebSocket, req) => {
  const ip = req.socket.remoteAddress ?? '', n = (perIp.get(ip) ?? 0) + 1;
  if (connected >= MAX || n > PER_IP) { ws.send(JSON.stringify({ t: 'bye', why: 'The sky is full right now.' })); ws.close(1013); return; }
  perIp.set(ip, n); connected++; req.socket.setNoDelay(true); ws.binaryType = 'arraybuffer';
  const enter = (s: Sky) => s.join((d) => { if (ws.readyState === ws.OPEN) ws.send(d); }, () => ws.bufferedAmount); let sky = open, p = enter(sky);
  ws.send(JSON.stringify({ t: 'online', n: sky.flying }));
  ws.on('message', (d, binary) => {
    if (ws.readyState !== ws.OPEN) return;
    if (binary) sky.update(p, d as ArrayBuffer);
    else try { const m = JSON.parse(Buffer.from(d as ArrayBuffer).toString()) as { t?: string; v?: number; name?: unknown; livery?: unknown; kind?: unknown; room?: unknown }; if (m.t === 'hello' && m.v === PROTOCOL) { const to = skyOf(roomOf(m.room)); if (!to) { p.send(JSON.stringify({ t: 'bye', why: 'All private rooms are taken right now, so you are flying solo. Try again later.' })); ws.close(1013); return; } if (to !== sky) { const { strikes } = p; sky.leave(p); sky = to; p = enter(sky); p.strikes = strikes + 1; sweep(); } sky.hello(p, m.name, m.livery, m.kind); p.send(JSON.stringify({ t: 'online', n: sky.flying })); } else p.strikes++; } catch { p.strikes++; }
    if (p.strikes > 60) ws.close(1008);
  });
  ws.on('error', () => ws.terminate());
  ws.on('close', () => { sky.leave(p); connected--; sweep(); const k = (perIp.get(ip) ?? 1) - 1; if (k > 0) perIp.set(ip, k); else perIp.delete(ip); });
});

let due = performance.now();
const loop = () => {
  const t = performance.now(); for (const s of skies.values()) s.tick(); work.push(performance.now() - t); if (work.length > 600) work.shift();
  due += 1000 / TICK_HZ; if (due < performance.now() - 500) due = performance.now(); setTimeout(loop, Math.max(0, due - performance.now()));
};
loop(); setInterval(() => { for (const s of skies.values()) s.announce(); }, 4000);
setInterval(() => { for (const s of skies.values()) for (const p of s.pilots.values()) p.strikes = Math.max(0, p.strikes - 10); }, 10000);
http.listen(PORT, HOST, () => console.log(`OpenFlight sky open on http://${HOST}:${PORT}`));
