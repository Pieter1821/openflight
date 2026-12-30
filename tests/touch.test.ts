import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Glide, Thumb, soften } from '../src/ui/touch.ts';
import { FAIR, readSettings, usual } from '../src/game/settings.ts';

test('the stick does nothing in the middle, little near it and everything at the rim', () => {
  for (const keen of [0, 0.35, 1]) { assert.equal(soften(0.05, keen), 0); assert.equal(soften(-0.05, keen), 0); assert.ok(Math.abs(soften(1, keen) - 1) < 1e-9); assert.ok(Math.abs(soften(-1, keen) + 1) < 1e-9); let last = 0; for (let v = 0; v <= 1; v += 0.01) { const now = soften(v, keen); assert.ok(now >= last && now <= v + 1e-9, `${v} gives ${now}`); last = now; } }
  assert.ok(soften(0.4, 0.35) < 0.4 * (0.4 + 0.6 * 0.16) * 0.8, 'the usual setting is calmer than the old stick'); assert.ok(soften(0.4, 0) < soften(0.4, 0.5) && soften(0.4, 0.5) < soften(0.4, 1));
});
test('touching the stick beside its middle is not a sudden hard turn, and every direction can still be reached', () => {
  const t = new Thumb(); t.press(0.45, 0.1); assert.deepEqual([t.x, t.y], [0, 0]); t.press(0.95, 0); assert.ok(t.x > 0.3 && t.x < 0.5, `${t.x}`); assert.ok(soften(t.x, 0.35) < 0.2, 'the old stick gave almost everything here');
  for (const [px, py] of [[0, 0], [0.5, 0], [-0.9, 0.2], [0.3, 0.8]]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { t.press(px, py); t.move(dx * 1.55, dy * 1.55); assert.ok(t.x * dx + t.y * dy > 0.9, `from ${px},${py} to ${dx},${dy}: ${t.x},${t.y}`); assert.ok(Math.hypot(t.x, t.y) <= 1 + 1e-9); }
  t.release(); assert.deepEqual([t.x, t.y, ...t.settle(0.1)], [0, 0, 0, 0]);
});
test('the stick follows a finger within a twentieth of a second, however slow the phone is', () => {
  for (const fps of [20, 30, 60]) { const t = new Thumb(); t.press(0, 0); t.move(1, 0); let at = 0, s = 0; while (at < 0.05) { s = t.settle(1 / fps)[0]; at += 1 / fps; } assert.ok(s > 0.6, `${fps} fps: ${s}`); for (let i = 0; i < fps; i++) s = t.settle(1 / fps)[0]; assert.ok(s > 0.999); }
});
test('the view turns smoothly after a finger: the same total, never too fast, and it stops soon', () => {
  const sum = (fps: number, px: number) => { const g = new Glide(); let x = 0, most = 0; for (let i = 0; i < fps / 2; i++) { g.push(px / (fps / 2), 0, 0.35); const [d] = g.take(1 / fps); x += d; most = Math.max(most, d * fps); } let after = 0; for (let i = 0; i < fps / 4; i++) after += g.take(1 / fps)[0]; return { x: x + after, after, most, rest: Math.abs(g.take(1 / fps)[0]) }; };
  const a = sum(30, 200), b = sum(60, 200); assert.ok(Math.abs(a.x - b.x) < 0.02, `${a.x} and ${b.x}`); assert.ok(Math.abs(a.x - 200 * (0.0015 + 0.0036 * 0.35)) < 0.02); assert.ok(a.x < 200 * 0.0045 * 0.7, 'calmer than before'); assert.ok(a.after < 0.12 && a.rest < 0.002);
  const wild = sum(30, 6000); assert.ok(wild.most <= 2.2 + 1e-9, `${wild.most}`); assert.ok(wild.after <= 0.31);
});
test('the touch settings are kept, stay within their range, and old saved settings get the calm ones', () => {
  assert.equal(readSettings('{"rain":0.3}').steer, FAIR.steer); assert.equal(readSettings('{"steer":0.8,"view":0}').steer, 0.8); assert.equal(readSettings('{"steer":0.8,"view":0}').view, 0); assert.equal(readSettings('{"steer":7,"view":-3}').steer, 1); assert.equal(readSettings('{"steer":7,"view":-3}').view, 0); assert.equal(readSettings('{"steer":"fast"}').steer, FAIR.steer);
  assert.equal(readSettings('{}').pilot, true); assert.equal(readSettings('{"pilot":false}').pilot, false); assert.equal(usual(true).pilot, true);
});
test('every shader asks for exact pictures: many phones read them with sixteen bits otherwise, which spoils distance and haze', () => {
  for (const dir of ['src/render', 'src/world']) for (const f of readdirSync(dir)) { if (!f.endsWith('.ts')) continue; const text = readFileSync(`${dir}/${f}`, 'utf8'); for (const line of text.split('\n')) if (/precision highp float;/.test(line)) assert.match(line, /precision highp sampler2D;/, `${f}: ${line.slice(0, 80)}`); }
});
test('a sign never lies over your aircraft when there is room above it', async () => {
  Object.assign(globalThis, { innerHeight: 700, innerWidth: 390 }); const { Screens } = await import('../src/ui/screens.ts'), plane = { l: 80, r: 310, t: 260, b: 440 }, clear = (x: number, y: number) => (Screens.prototype.clear as (x: number, y: number, half: number, tall: number) => number).call({ plane }, x, y, 90, 40);
  for (let x = 90; x < 390; x += 10) for (let y = 60; y < 690; y += 7) { const to = clear(x, y); assert.ok(x + 90 <= plane.l || x - 90 >= plane.r || to <= plane.t || to - 40 >= plane.b, `${x},${y} goes to ${to}`); if (y < 250) assert.equal(to, y, 'it only moves when it has to'); }
});
test('a name on the map stands right beside its place, or is left out', async () => {
  const { besides } = await import('../src/ui/map.ts'), wide = 360; for (let x = 0; x <= wide; x += 3) for (const w of [40, 110, 200]) for (const from of [0, 120, 250]) { const l = besides(x, w, (k) => k >= 5 && k + w <= wide - 5 && !(k < from + 40 && k + w > from)); if (l === undefined) continue; assert.ok(l >= 5 && l + w <= wide - 5); assert.ok(Math.min(Math.abs(l - x), Math.abs(l + w - x)) <= 30, `${Math.min(Math.abs(l - x), Math.abs(l + w - x))} away from its place`); }
});
test('no distance is written that the small number format cannot hold', () => { const text = readFileSync('src/render/frame.ts', 'utf8'); assert.doesNotMatch(text, /oD=vec4\(1e[5-9]\)/); assert.match(text, /oD=vec4\(6e4\)/); });
