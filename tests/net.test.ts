import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEG, attitude, llaToEcef, type Q4 } from '../src/sim/geo.ts';
import { FAR_BYTES, MID_BYTES, NEAR_BYTES, PROTOCOL, cleanName, decodeSnapshot, encodeUplink, packQuat, readState, unpackQuat, type PlaneState } from '../src/net/protocol.ts';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';
import { roomOf } from '../src/game/settings.ts';
import { Sky, TIERS, type Pilot } from '../server/sky.ts';

const plane = (o: Partial<PlaneState> = {}): PlaneState => ({ lat: -33.9 * DEG, lon: 18.5 * DEG, h: 500, vel: [30, -40, 12.5], q: attitude(-33.9 * DEG, 18.5 * DEG, 1, 0.1, -0.3), w: [0.1, -0.2, 0.05], aileron: 0.1, elevator: -0.2, rudder: 0, throttle: 0.75, flaps: 0.35, ground: false, ...o });
const angle = (a: Q4, b: Q4) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) / DEG;

test('state survives the wire within tight limits', () => {
  const s = plane(), r = readState(new DataView(encodeUplink(1, 2, s)), 7, 30), a = llaToEcef(s.lat, s.lon, s.h), b = llaToEcef(r.lat, r.lon, r.h);
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.02); assert.ok(angle(s.q, r.q) < 0.25); s.vel.forEach((v, i) => assert.ok(Math.abs(v - r.vel[i]) < 0.02)); assert.ok(Math.abs(r.throttle - 0.75) < 0.01); assert.ok(Math.abs(r.flaps - 0.35) < 0.01);
  for (let i = 0; i < 500; i++) { const q = attitude(0.5, 1, i * 0.7, Math.sin(i) * 1.5, i * 1.3); assert.ok(angle(q, unpackQuat(packQuat(q))) < 0.3); }
});
test('names are cleaned', () => { assert.equal(cleanName('  <b>Zed</b>\u202e  ', 7), 'bZedb'); assert.equal(cleanName('', 7), 'Pilot 7'); assert.equal(cleanName('x'.repeat(99), 7).length, 16); assert.equal(cleanName('Thandi Mokoena', 7), 'Thandi Mokoena'); });

function setup() {
  let t = 0; const sky = new Sky(() => t), boxes = new Map<number, (ArrayBuffer | string)[]>();
  const add = (s: PlaneState): Pilot => { const box: (ArrayBuffer | string)[] = []; const p = sky.join((d) => box.push(d)); boxes.set(p.id, box); sky.hello(p, 'T', 0); assert.ok(sky.update(p, encodeUplink(0, 0, s))); return p; };
  return { sky, add, boxes, wait: (ms: number) => { t += ms; }, run: (n: number, keep: [Pilot, PlaneState][]) => { for (let i = 0; i < n; i++) { t += 100; for (const [p, s] of keep) sky.update(p, encodeUplink(i, 0, s)); sky.tick(); } } };
}
test('nearby pilots are detailed, distant ones are light, far ones are absent', () => {
  const g = setup(), at = (dLat: number) => plane({ lat: (-33.9 + dLat) * DEG }), me = g.add(at(0)), near = g.add(at(0.01)), mid = g.add(at(0.07)), far = g.add(at(0.4)), gone = g.add(at(3));
  g.run(20, [[me, at(0)], [near, at(0.01)], [mid, at(0.07)], [far, at(0.4)], [gone, at(3)]]);
  const count = new Map<string, number>(); for (const m of g.boxes.get(me.id)!) if (typeof m !== 'string') for (const r of decodeSnapshot(m)!.list) count.set(`${r.id}/${r.tier}`, (count.get(`${r.id}/${r.tier}`) ?? 0) + 1);
  assert.ok(count.get(`${near.id}/0`)! >= 15); const m = count.get(`${mid.id}/1`)!; assert.ok(m >= 4 && m <= 7, `mid ${m}`); const f = count.get(`${far.id}/2`)!; assert.ok(f >= 1 && f <= 2, `far ${f}`); assert.ok(![...count.keys()].some((k) => k.startsWith(`${gone.id}/`)));
});
test('a crowded airport stays inside the bandwidth cap', () => {
  const g = setup(), list: [Pilot, PlaneState][] = []; for (let i = 0; i < 300; i++) { const s = plane({ lat: (-33.9 + (i % 20) * 1e-4) * DEG, lon: (18.5 + ((i / 20) | 0) * 1e-4) * DEG }); list.push([g.add(s), s]); }
  g.run(10, list); const b0 = g.sky.stats.bytesOut; g.run(20, list); const perClient = ((g.sky.stats.bytesOut - b0) / 300 / 2) * 8 / 1000, cap = ((TIERS[0].cap * NEAR_BYTES * 10 + TIERS[1].cap * MID_BYTES * 3.4 + TIERS[2].cap * FAR_BYTES + 80) * 8) / 1000;
  console.log({ kbpsPerPilot: +perClient.toFixed(1), limit: +cap.toFixed(1) }); assert.ok(perClient <= cap);
});
test('impossible updates are refused, a restart is allowed', () => {
  const g = setup(), p = g.add(plane()); g.wait(100);
  assert.equal(g.sky.update(p, encodeUplink(1, 0, plane({ vel: [600, 400, 0] }))), false); assert.equal(g.sky.update(p, encodeUplink(1, 0, plane({ h: 90000 }))), false); assert.equal(g.sky.update(p, new ArrayBuffer(5)), false);
  g.wait(100); assert.equal(g.sky.update(p, encodeUplink(1, 0, plane({ lat: -30 * DEG }))), true); g.wait(100); assert.equal(g.sky.update(p, encodeUplink(1, 0, plane({ lat: -20 * DEG }))), false);
  let ok = 0; for (let i = 0; i < 200; i++) ok += g.sky.update(p, encodeUplink(i, 0, plane({ lat: -30 * DEG }))) ? 1 : 0; assert.ok(ok <= 30, `flood let through ${ok}`);
});
test('neighbours are found across the date line', () => { const g = setup(), a = plane({ lon: 179.98 * DEG, lat: -17 * DEG }), b = plane({ lon: -179.98 * DEG, lat: -17 * DEG }), p = g.add(a), q = g.add(b); g.run(6, [[p, a], [q, b]]); assert.ok(p.known.has(q.id)); });
test('pilots in a private room see each other at any distance', () => {
  let t = 0; const sky = new Sky(() => t, true), got: (ArrayBuffer | string)[] = [], here = plane(), away = plane({ lat: 47 * DEG, lon: 11 * DEG }), a = sky.join((d) => got.push(d)), b = sky.join(() => {}); sky.hello(a, 'A', 0); sky.hello(b, 'B', 16 + 0x3366cc, 4);
  for (let i = 0; i < 30; i++) { t += 100; sky.update(a, encodeUplink(i, 0, here)); sky.update(b, encodeUplink(i, 0, away)); sky.tick(); }
  assert.ok(got.some((m) => typeof m !== 'string' && decodeSnapshot(m)!.list.some((r) => r.id === b.id)), 'friend not heard'); assert.ok(got.some((m) => typeof m === 'string' && m.includes(`[${b.id},"B",${16 + 0x3366cc},4]`)), 'paint colour lost');
});
test('room names are forgiving', () => { assert.equal(roomOf('  Friday Crew! '), 'friday-crew'); assert.equal(roomOf('friday-crew'), 'friday-crew'); assert.equal(roomOf(null), ''); assert.equal(roomOf('<img>'), 'img'); });

/** The real server, on its own port: two friends in a room, one stranger in the public sky. */
test('a room is a separate sky on the real server', async () => {
  const port = 8791, server = spawn(process.execPath, ['server/index.ts'], { env: { ...process.env, PORT: `${port}` }, stdio: 'ignore' }), heard = new Map<string, Set<string>>(), socks: WebSocket[] = [], timers: NodeJS.Timeout[] = [];
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${port}/health`); break; } catch { await sleep(100); } }
    const fly = (name: string, room: string) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`), names = new Set<string>(); let seq = 0; heard.set(name, names); socks.push(ws); ws.on('open', () => { ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, name, livery: 0, kind: 0, room })); timers.push(setInterval(() => ws.send(encodeUplink(seq++, 0, plane())), 100)); }); ws.on('message', (d, bin) => { if (!bin) { const m = JSON.parse(String(d)); if (m.t === 'info') for (const x of m.list) names.add(x[1]); } }); };
    fly('Ann', 'Friday Crew'); fly('Ben', 'friday-crew'); fly('Stranger', ''); await sleep(1800);
    assert.deepEqual([...heard.get('Ann')!], ['Ben']); assert.deepEqual([...heard.get('Ben')!], ['Ann']); assert.deepEqual([...heard.get('Stranger')!], []);
    const h = await (await fetch(`http://127.0.0.1:${port}/health`)).json() as { rooms: number; connected: number }; assert.equal(h.rooms, 1); assert.equal(h.connected, 3); socks[0].close(); socks[1].close(); await sleep(200); assert.equal(((await (await fetch(`http://127.0.0.1:${port}/health`)).json()) as { rooms: number }).rooms, 0);
  } finally { timers.forEach(clearInterval); socks.forEach((s) => s.close()); server.kill(); }
});
