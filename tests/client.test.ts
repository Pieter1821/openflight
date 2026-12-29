import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';
import { Net } from '../src/net/client.ts';
import { PROTOCOL } from '../src/net/protocol.ts';

/** A connection that does only what the test tells it to. */
class Line { static OPEN = 1; static all: Line[] = []; readyState = 0; binaryType = ''; sent: string[] = []; onopen = () => {}; onclose = () => {}; onmessage = (_: { data: unknown }) => {}; constructor() { Line.all.push(this); } send(d: string) { this.sent.push(d); } close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose(); } open() { this.readyState = 1; this.onopen(); } hear(m: unknown) { this.onmessage({ data: typeof m === 'string' || m instanceof ArrayBuffer ? m : JSON.stringify(m) }); } }
function start() { Line.all = []; Object.assign(globalThis, { WebSocket: Line, document: { querySelector: () => ({ content: '/ws' }) }, location: { href: 'http://x/' } }); const net = new Net(), said: string[] = []; net.onRefused = (w) => said.push(w); net.fly('A', 0, 0, 'crew'); net.connect(); Line.all[0].open(); return { net, said }; }

test('unreadable messages are skipped and the next one still counts', () => {
  const { net } = start(), l = Line.all[0]; for (const bad of ['{', 'null', '{"t":"info"}', '{"t":"gone"}', new ArrayBuffer(3)]) assert.doesNotThrow(() => l.hear(bad)); l.hear({ t: 'online', n: 4 }); assert.equal(net.online, 4);
});
test('after a goodbye it stays away until the next flight', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); const { net, said } = start(), l = Line.all[0]; l.hear({ t: 'online', n: 3 }); l.hear({ t: 'bye', why: 'Full.' }); assert.deepEqual(said, ['Full.']); assert.equal(net.online, null); assert.equal(l.readyState, 3);
  t.mock.timers.tick(3600e3); assert.equal(Line.all.length, 1, 'it knocked again'); net.fly('A', 0, 0, ''); assert.equal(Line.all.length, 2); Line.all[1].open(); assert.match(Line.all[1].sent[0], /"room":""/);
});
test('a dropped line is tried again, and ever more slowly when nobody lets it in', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); start(); Line.all[0].close(); t.mock.timers.tick(1000); assert.equal(Line.all.length, 2); Line.all[1].open(); Line.all[1].close(); t.mock.timers.tick(1000); assert.equal(Line.all.length, 2, 'too soon'); t.mock.timers.tick(900); assert.equal(Line.all.length, 3); Line.all[2].open(); Line.all[2].hear({ t: 'welcome', id: 1, time: 0 }); Line.all[2].close(); t.mock.timers.tick(1000); assert.equal(Line.all.length, 4);
});

test('when every private room is taken the server says no, and never lets you into the public sky', async () => {
  const port = 8792, server = spawn(process.execPath, ['server/index.ts'], { env: { ...process.env, PORT: `${port}`, MAX_ROOMS: '1' }, stdio: 'ignore' }), socks: WebSocket[] = [];
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${port}/health`); break; } catch { await sleep(100); } }
    const enter = async (room: string) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`), got: string[] = []; let code = 0; socks.push(ws); ws.on('message', (d, bin) => { if (!bin) got.push((JSON.parse(String(d)) as { t: string }).t); }); ws.on('close', (c) => { code = c; }); await new Promise((r) => ws.on('open', r)); ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL, name: 'P', livery: 0, kind: 0, room })); await sleep(300); return { ws, got, code: () => code }; };
    const a = await enter('one'), b = await enter('two'), c = await enter('one'), d = await enter(''); assert.ok(a.got.includes('welcome') && c.got.includes('welcome') && d.got.includes('welcome')); assert.ok(b.got.includes('bye') && !b.got.includes('welcome')); assert.equal(b.code(), 1013);
    a.ws.close(); c.ws.close(); await sleep(200); assert.ok((await enter('two')).got.includes('welcome'), 'a free room is not given out');
  } finally { socks.forEach((s) => s.close()); server.kill(); }
});
