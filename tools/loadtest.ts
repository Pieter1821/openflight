/**
 * Simulated pilots for the shared sky. Run the server with PER_IP=5000 MAX_PILOTS=5000, then:
 *   node tools/loadtest.ts <pilots> <seconds> [crowd|spread]
 */
import { fork } from 'node:child_process';
import WebSocket from 'ws';
import { DEG, attitude, nedBasis, add, scale } from '../src/sim/geo.ts';
import { MSG_SNAPSHOT, PROTOCOL, decodeSnapshot, encodeUplink } from '../src/net/protocol.ts';

const URL_WS = process.env.WS ?? 'ws://127.0.0.1:8787/ws', URL_HTTP = URL_WS.replace('ws', 'http').replace('/ws', '/health');
const HUBS = [[-33.97, 18.6], [-45.02, 168.75], [47.26, 11.34], [32.69, -16.78], [37.62, -122.38], [27.69, 86.73]];
const NAMES = ['Thandi', 'Kobus', 'Aisha', 'Marco', 'Lerato', 'Hana', 'Diego', 'Freya', 'Sipho', 'Mei'];

function bots(from: number, count: number, seconds: number, layout: string): void {
  let bytes = 0, packets = 0, planes = 0, late = 0, open = 0, measuring = false;
  for (let i = 0; i < count; i++) setTimeout(() => {
    const id = from + i, hub = HUBS[layout === 'crowd' ? 0 : id % HUBS.length], ws = new WebSocket(URL_WS), r = (layout === 'crowd' ? 1200 + (id % 40) * 90 : 1500 + (id % 60) * 450) / 6371000, h = 220 + (id % 9) * 70, dir = id % 2 ? 1 : -1; let seq = 0, lastAt = 0; ws.binaryType = 'arraybuffer';
    ws.on('open', () => {
      open++; ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, name: `${NAMES[id % 10]} ${id}`, livery: id % 6 }));
      const send = () => { const t = performance.now() / 1000, a = id * 2.4 + (dir * t * 52) / (r * 6371000), lat = hub[0] * DEG + Math.cos(a) * r, lon = hub[1] * DEG + (Math.sin(a) * r) / Math.cos(hub[0] * DEG), hdg = a + (dir * Math.PI) / 2, n = nedBasis(lat, lon);
        ws.send(encodeUplink(seq++, performance.now(), { lat, lon, h, vel: scale(add(scale(n.n, Math.cos(hdg)), scale(n.e, Math.sin(hdg))), 52), q: attitude(lat, lon, hdg, 0.03, dir * 0.2), w: [0, 0, 0], aileron: 0, elevator: 0, rudder: 0, throttle: 0.7, flaps: 0, ground: false })); };
      send(); const k = setInterval(send, 100); ws.on('close', () => clearInterval(k));
    });
    ws.on('message', (d, bin) => { if (!measuring) return; bytes += (d as ArrayBuffer).byteLength ?? 0; packets++; if (!bin) return; const now = performance.now(); if (lastAt && now - lastAt > 250) late++; lastAt = now; const b = d as ArrayBuffer; if (new DataView(b).getUint8(0) === MSG_SNAPSHOT) planes += decodeSnapshot(b)?.list.length ?? 0; });
    ws.on('error', () => {});
  }, (i / count) * 3000);
  setTimeout(() => { measuring = true; }, 7000);
  setTimeout(() => { process.send!({ bytes, packets, planes, late, open }); process.exit(0); }, 7000 + seconds * 1000);
}

if (process.env.BOT) { const [a, b, c, d] = process.env.BOT.split(','); bots(+a, +b, +c, d); }
else {
  const total = Number(process.argv[2] ?? 200), seconds = Number(process.argv[3] ?? 15), layout = process.argv[4] ?? 'crowd', procs = Math.min(4, Math.ceil(total / 250)), each = Math.ceil(total / procs), sum = { bytes: 0, packets: 0, planes: 0, late: 0, open: 0 }; let left = procs;
  type Health = { cpu: { user: number; system: number }; tickP50: number; tickP99: number; rss: number; bytesOut: number; dropped: number; rejected: number; flying: number };
  const health = async () => (await (await fetch(URL_HTTP)).json()) as Health; const later = (ms: number) => new Promise((r) => setTimeout(r, ms)), at = async (ms: number) => { await later(ms); const h = await health(); return { h, t: performance.now() }; };
  // A busy server answers late, so the time between the two readings is measured rather than assumed.
  const first = at(7000), final = at(6500 + seconds * 1000);
  
  for (let i = 0; i < procs; i++) { const n = Math.min(each, total - i * each); const c = fork(new URL(import.meta.url), [], { env: { ...process.env, BOT: `${i * each},${n},${seconds},${layout}` } }); c.on('message', (m: typeof sum) => { for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += m[k]; }); c.on('exit', async () => { if (--left) return; const [{ h: h0, t: t0 }, { h: h1, t: t1 }] = await Promise.all([first, final]); const cpu = (h1.cpu.user + h1.cpu.system - h0.cpu.user - h0.cpu.system) / 1000 / (t1 - t0); console.log(JSON.stringify({ layout, pilots: total, connected: sum.open, flying: h1.flying, kbpsDownEach: +((sum.bytes * 8) / 1000 / seconds / total).toFixed(1), snapshotsPerSec: +(sum.packets / seconds / total).toFixed(1), planesPerSec: +(sum.planes / seconds / total).toFixed(0), lateGapsPercent: +((sum.late / Math.max(1, sum.packets)) * 100).toFixed(2), serverCpuCores: +cpu.toFixed(2), tickP50ms: +h1.tickP50.toFixed(2), tickP99ms: +h1.tickP99.toFixed(2), serverMB: Math.round(h1.rss / 1e6), dropped: h1.dropped - h0.dropped, rejected: h1.rejected - h0.rejected })); }); }
}
