/**
 * Two simulated pilots who follow the first person in a room: one exactly on top of them, one off their right wing.
 *   node tools/formation.ts <room> <seconds>
 */
import WebSocket from 'ws';
import { add, ecefToLla, llaToEcef, qToMat, scale } from '../src/sim/geo.ts';
import { PROTOCOL, decodeSnapshot, encodeUplink } from '../src/net/protocol.ts';

const URL_WS = process.env.WS ?? 'ws://127.0.0.1:8787/ws', [room = 'checks', seconds = '60'] = process.argv.slice(2), names = new Map<number, string>();
for (const [name, livery, kind, right, back] of [['Shadow', 1, 0, 0, 0], ['Wingman', 16 + 0x8844cc, 3, 26, 10]] as const) {
  const ws = new WebSocket(URL_WS); let seq = 0, heard = -1e9; ws.binaryType = 'arraybuffer';
  ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, name, livery, kind, room })));
  ws.on('message', (d, bin) => {
    if (!bin) { const m = JSON.parse(String(d)) as { t: string; list?: [number, string][] }; if (m.t === 'info') for (const [id, n] of m.list ?? []) names.set(id, n); return; }
    const lead = decodeSnapshot(d as ArrayBuffer)?.list.find((r) => !/^(Shadow|Wingman)$/.test(names.get(r.id) ?? 'Shadow')); if (!lead) return; heard = performance.now(); const s = lead.state, m = qToMat(s.q), late = 0.12, p = add(add(add(llaToEcef(s.lat, s.lon, s.h), m[1], right), m[0], -back), s.vel, late), l = ecefToLla(p);
    ws.send(encodeUplink(seq++, performance.now(), { ...s, lat: l.lat, lon: l.lon, h: l.h, vel: scale(s.vel, 1) }));
  });
  // The server only speaks to pilots who fly, so say hello from somewhere until the leader is heard.
  const k = setInterval(() => { if (ws.readyState === ws.OPEN && performance.now() - heard > 1000) ws.send(encodeUplink(seq++, performance.now(), { lat: -0.59, lon: 0.32, h: 900, vel: [0, 0, 0], q: [1, 0, 0, 0], w: [0, 0, 0], aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, ground: false })); }, 200);
  setTimeout(() => { clearInterval(k); ws.close(); }, Number(seconds) * 1000);
}
