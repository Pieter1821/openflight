import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEG, wrapPi } from '../src/sim/geo.ts';
import { FIELDS, runwayAt, runwayHeading, runwayPos } from '../src/world/airports.ts';
import { SPECS, aimingPoint, clearOf, exitAhead, flatten, footing, homeOf, planeAt, route, skinAt, specOf, stand, stripes, touchdownZone } from '../src/world/airfield.ts';
import { PAPI, BLUE, GREEN, OFF, RED, WHITE, YELLOW, centreColour, edgeColour, lampsOf } from '../src/world/fieldLights.ts';
import { lookOf, siteOf } from '../src/world/buildings.ts';
import { departure } from '../src/game/atc.ts';

const name = (x: (typeof SPECS)[number]) => `${x.field.id} ${x.runway.a.ident}`;

test('threshold stripes follow the runway width', () => { assert.deepEqual([18, 23, 30, 45, 60].map(stripes), [4, 6, 8, 12, 16]); });

test('aiming point and touchdown zone follow the landing distance', () => {
  assert.deepEqual([700, 1000, 1800, 3000].map((d) => aimingPoint(d).at), [140, 250, 300, 400]); assert.ok(aimingPoint(3000).length >= 45);
  for (const d of [900, 1300, 2000, 3200]) { const { at } = aimingPoint(d), z = touchdownZone(d, at); assert.ok(z.every((v) => v % 150 === 0 && Math.abs(v - at) > 50 && v < d / 2)); } assert.deepEqual(touchdownZone(3200, 400), [150, 300, 600, 750, 900]);
});

test('every runway has markings that fit on it', () => {
  for (const x of SPECS) { const m = x.marks, half = x.runway.width / 2; assert.ok(1.8 + (m.stripes / 2 - 1) * 3.6 + 1.8 <= half + 0.01, `${name(x)} stripes`); assert.ok(m.gap + m.block <= half - 1, `${name(x)} aiming point`); for (const e of m.ends) { assert.ok(e.lda > 300 && e.lda <= x.runway.length, `${name(x)} landing distance ${e.lda}`); assert.ok(e.aim + e.aimLength < e.lda / 2 + 60, `${name(x)} aim`); } }
});

test('edge and centreline lights change colour towards the end, from either side', () => {
  assert.equal(edgeColour(100, 3000, 0), WHITE); assert.equal(edgeColour(2500, 3000, 0), YELLOW); assert.equal(edgeColour(100, 3000, 200), RED); assert.equal(edgeColour(1100, 1500, 0), YELLOW);
  assert.equal(centreColour(1000, 1), WHITE); assert.deepEqual([centreColour(700, 0), centreColour(700, 1)], [WHITE, RED]); assert.equal(centreColour(200, 0), RED);
});

test('approach slope lights: the steepest is nearest the runway, on the pilot\'s left, beside the aiming point', () => {
  assert.deepEqual(PAPI, [...PAPI].sort((a, b) => b - a)); assert.ok(Math.abs((PAPI[1] + PAPI[2]) / 2 - 3) < 1e-9);
  for (const x of SPECS.filter((s) => s.lights.papi)) { const l = lampsOf(x, null).filter((q) => q.kind === 2); assert.equal(l.length, 8, name(x)); for (const [i, end] of x.marks.ends.entries()) { const four = l.slice(i * 4, i * 4 + 4), s = i ? x.runway.length - end.shift - end.aim : end.shift + end.aim; assert.ok(four.every((q) => Math.abs(q.s - s) < 1), name(x)); assert.ok(four.every((q) => (i ? q.y : -q.y) > x.runway.width / 2 + 10), `${name(x)} side`); assert.ok(Math.abs(four[0].y) < Math.abs(four[3].y)); } }
});

test('lit runways show green to land over and red to stop at, seen from both ends', () => {
  for (const x of SPECS) {
    const L = lampsOf(x, null), edge = L.filter((q) => q.kind === 0 && Math.abs(Math.abs(q.y) - x.runway.width / 2 - 1.8) < 0.01); if (!x.lights.edge) { assert.ok(L.every((q) => q.kind === 2), `${name(x)} should be dark`); continue; }
    const s = [...new Set(edge.map((q) => q.s))].sort((a, b) => a - b); for (let i = 1; i < s.length; i++) assert.ok(s[i] - s[i - 1] <= 61.5, `${name(x)} gap ${s[i] - s[i - 1]}`);
    assert.ok(L.some((q) => q.ahead === GREEN && q.s < x.runway.length / 2 && q.kind === 1) && L.some((q) => q.back === GREEN && q.s > x.runway.length / 2 && q.kind === 1), `${name(x)} threshold`); assert.ok(L.some((q) => q.ahead === RED && q.s > x.runway.length) && L.some((q) => q.back === RED && q.s < 0), `${name(x)} end`);
    assert.ok(L.filter((q) => q.loose).every((q) => q.s < 0 || q.s > x.runway.length)); if (x.taxi) assert.ok(L.some((q) => q.ahead === BLUE), `${name(x)} taxiway`); assert.ok(L.length < 4000, `${name(x)} has ${L.length} lamps`); void OFF;
  }
});

test('the ground under a runway is level across, and the wheels know what they are on', () => {
  for (const x of SPECS) { const r = x.runway; for (const t of [0.1, 0.5, 0.9]) { const p = runwayAt(r, r.length * t, 4), q = runwayPos(r, p.lat, p.lon); assert.ok(Math.abs(q.along - r.length * t) < 1.5 && Math.abs(q.across - 4) < 0.5); assert.equal(footing(p.lat, p.lon)?.kind, 'runway', name(x)); const near = x.field.runways.some((o) => { if (o === r) return false; const c = runwayPos(o, p.lat, p.lon); return Math.abs(c.across) < 150 && c.along > -150 && c.along < o.length + 150; }); /* Beside a crossing the ground is on its way to the height of the other runway. */ if (x.index === 0) assert.ok(Math.abs(flatten(p.lat, p.lon, 9999) - planeAt(r, r.length * t)) < (near ? 0.25 : 0.05), name(x)); } }
  const r = FIELDS[0].runways[0], mid = runwayAt(r, 900, 0), off = runwayAt(r, 900, 60); assert.ok(skinAt(mid.lat, mid.lon, 3).paved && !skinAt(off.lat, off.lon, 3).paved); assert.equal(skinAt(mid.lat, mid.lon, 0).water, 0);
});

test('you can taxi from every apron to the runway on pavement all the way', () => {
  for (const f of FIELDS) {
    const x = homeOf(f), at = stand(f, 6); assert.ok(at, f.id); assert.equal(footing(at.lat, at.lon)?.kind, 'apron', f.id);
    for (const flip of [false, true]) {
      const w = route(x, at, flip); assert.ok(w, f.id); const path = [{ s: at.s, y: at.y }, ...(x.taxi!.kind === 'full' ? [{ s: w.points[0].s, y: x.taxi!.side * (x.taxi!.at + x.taxi!.half + 4) }] : []), ...w.points, { s: w.exit.s, y: 0 }]; let off = 0;
      for (let i = 1; i < path.length; i++) for (let k = 0; k <= 1; k += 0.05) { const s = path[i - 1].s + (path[i].s - path[i - 1].s) * k, y = path[i - 1].y + (path[i].y - path[i - 1].y) * k, g = runwayAt(x.runway, s, y); if (!footing(g.lat, g.lon)) off++; } assert.ok(off <= 2, `${f.id} ${flip ? x.runway.b.ident : x.runway.a.ident} leaves the pavement ${off} times`);
      const last = w.points[w.points.length - 1], foot = footing(last.lat, last.lon); assert.ok(clearOf(foot), `${f.id} holding point is not clear of the runway`); assert.ok(exitAhead(x, x.runway.length / 2, flip, 20));
    }
    const p = departure(f, 0); assert.ok(Math.abs(wrapPi(p.hdg - runwayHeading(p.runway))) < 0.01 || Math.abs(Math.abs(wrapPi(p.hdg - runwayHeading(p.runway))) - Math.PI) < 0.01); if (f.start) assert.equal(p.ident, f.start); assert.equal(specOf(p.runway), x);
  }
  void DEG;
});

test('buildings keep clear of the runway, the taxiways and the parking places', () => {
  for (const f of FIELDS) { const x = homeOf(f), S = siteOf(x, true), t = x.taxi!; assert.ok(S.houses.length > 0 || lookOf(f.id).real, f.id); for (const h of S.houses.filter((q) => q.h > 7 && q.hv > 2.7)) assert.ok(h.v - h.hv > t.apron!.y + t.apron!.depth * 0.5 && h.v - h.hv > x.runway.width, `${f.id} building at ${h.v.toFixed(0)}`); assert.ok(S.socks.length); assert.ok(S.solid.index.length / 3 < 9000, `${f.id} ${S.solid.index.length / 3} triangles`); }
});

test('the ground under the wheels follows every runway, also beside another one', () => {
  for (const x of SPECS) {
    const r = x.runway, crossed = x.field.runways.some((o) => { if (o === r) return false; for (let s = 0; s <= o.length; s += 20) { const q = runwayAt(o, s, 0), p = runwayPos(r, q.lat, q.lon); if (Math.abs(p.across) < 150 && p.along > -150 && p.along < r.length + 150) return true; } return false; });
    for (let s = 0; s <= r.length; s += 20) for (const y of [-0.5, 0, 0.5]) for (const raw of [-60, 60]) { const p = runwayAt(r, s, y * r.width), off = Math.abs(flatten(p.lat, p.lon, planeAt(r, s) + raw) - planeAt(r, s)); assert.ok(off < (crossed ? 1.2 : 0.25), `${name(x)} is ${off.toFixed(2)} m off at ${s} m`); }
  }
});

test('no runway has a step where another one meets it, so the ground never sticks out of the pavement', () => {
  for (const x of SPECS) { const r = x.runway; for (const y of [-0.4, 0, 0.4]) { let last = NaN; for (let s = 0; s <= r.length; s += 10) { const p = runwayAt(r, s, y * r.width), off = flatten(p.lat, p.lon, planeAt(r, s)) - planeAt(r, s); if (s) assert.ok(Math.abs(off - last) < 0.25, `${name(x)} steps ${(off - last).toFixed(2)} m within 10 m at ${s} m`); last = off; } } }
});
