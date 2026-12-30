import { DEG, clamp } from '../sim/geo.ts';

/** Numbers the instruments show, already in cockpit units. */
const power = (d: Readings): string => (d.back ? 'Reverse' : `${Math.round(d.throttle * 100)}%`);
export interface Readings { ias: number; alt: number; vs: number; hdg: number; pitch: number; roll: number; rpm: number; throttle: number; flaps: number; turn: number; slip: number; agl: number; stall: boolean; brake: boolean; /** Being pushed back. */ back: boolean; assist: boolean; limits: [number, number, number, number, number]; flapName: string; jet: boolean; /** Approach pointers from -1 to 1: where the path is, seen from you. */ ils: { side: number; up: number } | null; gear: 'Up' | 'Down' | null; trackTo: { name: string; bearing: number; km: number } | null; /** Lamps to show, the most pressing first. */ warn: { text: string; red: boolean }[]; /** What the autopilot holds. */ auto: { alt: number; kt: number | null; hdg: number | null } | null; /** No electrics: only the basic instruments work. */ dark: boolean; /** Fuel: `share` is 0 to 1, `text` the time it lasts at this power, and `level` goes from 0, plenty, to 3, empty. */ fuel: { share: number; text: string; level: number; kg: string } | null; /** Only on the fighter. */ fighter: { mach: number; g: number; burner: number; hot: boolean; heat: number } | null }

type Ctx = CanvasRenderingContext2D;
const INK = '#f3f1e6', DIM = '#a9b4b0', FACE = '#0c1113', AMBER = '#f0a733', RED = '#e2452f', GREEN = '#58b368', SKY = '#3c7fa6', EARTH = '#7a5532';
const font = (px: number, bold = false) => `${bold ? 700 : 400} ${px}px B612, sans-serif`;

function horizon(c: Ctx, x: number, y: number, r: number, d: Readings, scale: number): void {
  c.save(); c.translate(x, y); c.rotate(-d.roll); c.translate(0, (d.pitch / DEG) * scale);
  c.fillStyle = SKY; c.fillRect(-r * 3, -r * 6, r * 6, r * 6); c.fillStyle = EARTH; c.fillRect(-r * 3, 0, r * 6, r * 6);
  c.strokeStyle = INK; c.lineWidth = Math.max(1.5, r * 0.02); c.beginPath(); c.moveTo(-r * 3, 0); c.lineTo(r * 3, 0);
  // Rungs stop short of the bank scale so the numbers never run into it.
  const clear = (p: number) => Math.abs(d.pitch / DEG - p) * scale < r * 0.66;
  for (let p = -90; p <= 90; p += 5) if (p && clear(p)) { const w = p % 10 ? r * 0.14 : r * 0.28; c.moveTo(-w, -p * scale); c.lineTo(w, -p * scale); }
  c.stroke(); c.fillStyle = INK; c.font = font(r * 0.15); c.textAlign = 'left'; c.textBaseline = 'middle';
  for (let p = -90; p <= 90; p += 10) if (p && clear(p)) c.fillText(`${Math.abs(p)}`, r * 0.33, -p * scale);
  c.restore();
}
function wings(c: Ctx, x: number, y: number, r: number): void {
  c.strokeStyle = AMBER; c.lineWidth = Math.max(2.5, r * 0.055); c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath();
  c.moveTo(x - r * 0.62, y); c.lineTo(x - r * 0.26, y); c.lineTo(x - r * 0.13, y + r * 0.12); c.lineTo(x, y); c.lineTo(x + r * 0.13, y + r * 0.12); c.lineTo(x + r * 0.26, y); c.lineTo(x + r * 0.62, y); c.stroke(); c.lineCap = 'butt';
}
function bankScale(c: Ctx, x: number, y: number, r: number, roll: number): void {
  c.save(); c.translate(x, y); c.strokeStyle = INK; c.lineWidth = 1.6; c.beginPath();
  for (const a of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) { const s = Math.sin(a * DEG), k = Math.cos(a * DEG), l = a % 30 ? 0.92 : 0.87; c.moveTo(s * r * 0.98, -k * r * 0.98); c.lineTo(s * r * l, -k * r * l); }
  c.stroke(); c.fillStyle = INK; c.beginPath(); c.moveTo(0, -r * 0.86); c.lineTo(-r * 0.05, -r * 0.97); c.lineTo(r * 0.05, -r * 0.97); c.fill();
  c.rotate(-roll); c.fillStyle = AMBER; c.beginPath(); c.moveTo(0, -r * 0.85); c.lineTo(-r * 0.06, -r * 0.73); c.lineTo(r * 0.06, -r * 0.73); c.fill(); c.restore();
}

/** Vertical number strip used for speed and height. */
/** Text on the tapes is drawn larger on phones, where the whole picture is shrunk. */
let big = 1;
/** A number on a moving scale fades out before the edge, or the box over it, could cut it in half. `room` is the free space around its middle. */
const fade = (room: number, half: number) => clamp((room - half) / 5, 0, 1);
function tape(c: Ctx, x: number, y: number, w: number, h: number, v: number, step: number, per: number, right: boolean, bands: [number, number, string][] = []): void {
  c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.fillStyle = 'rgba(12,17,19,.9)'; c.fillRect(x, y, w, h);
  const mid = y + h / 2, Y = (n: number) => mid - (n - v) * per, edge = right ? x : x + w, s = right ? 1 : -1;
  for (const [a, b, col] of bands) { c.fillStyle = col; c.fillRect(edge - (right ? 0 : 5), Y(b), 5, Y(a) - Y(b)); }
  c.strokeStyle = DIM; c.lineWidth = 1.4; c.fillStyle = INK; c.font = font(13 * big); c.textBaseline = 'middle'; c.textAlign = right ? 'left' : 'right';
  const lo = Math.floor((v - h / 2 / per) / step) * step; c.beginPath();
  for (let n = lo; n < v + h / 2 / per + step; n += step) { if (n < 0 && !right) continue; const even = Math.round(n / step) % 2 === 0; c.moveTo(edge + s * 6, Y(n)); c.lineTo(edge + s * (even ? 14 : 10), Y(n)); if (even) { const off = Math.abs(Y(n) - mid); c.globalAlpha = Math.min(fade(h / 2 - off, 6 * big), fade(off - 14, 6 * big)); c.fillText(`${n}`, edge + s * 18, Y(n)); c.globalAlpha = 1; } }
  c.stroke(); c.restore();
  c.fillStyle = FACE; c.strokeStyle = INK; c.lineWidth = 1.5; c.beginPath(); c.rect(x + (right ? 8 : 2), mid - 14, w - 10, 28); c.fill(); c.stroke();
  c.fillStyle = INK; c.font = font(18, true); c.textAlign = 'right'; c.textBaseline = 'middle'; c.fillText(`${Math.round(v)}`, x + w - (right ? 7 : 14), mid + 1);
}

/** Amber diamonds show where the way down lies. Both centred means you are on it. */
function pointers(c: Ctx, vx: number, vy: number, vr: number, hx: number, hy: number, hr: number, p: { side: number; up: number }): void {
  c.fillStyle = 'rgba(12,17,19,.7)'; c.fillRect(vx - 7, vy - vr - 8, 14, vr * 2 + 16); c.fillRect(hx - hr - 8, hy - 7, hr * 2 + 16, 14); c.fillStyle = INK;
  for (const k of [-1, -0.5, 0.5, 1]) { c.beginPath(); c.arc(vx, vy + k * vr, 2, 0, 7); c.arc(hx + k * hr, hy, 2, 0, 7); c.fill(); } c.fillRect(vx - 6, vy - 1, 12, 2); c.fillRect(hx - 1, hy - 6, 2, 12);
  c.fillStyle = AMBER; for (const [x, y] of [[vx, vy - clamp(p.up, -1, 1) * vr], [hx + clamp(p.side, -1, 1) * hr, hy]]) { c.beginPath(); c.moveTo(x, y - 6.5); c.lineTo(x + 5.5, y); c.lineTo(x, y + 6.5); c.lineTo(x - 5.5, y); c.fill(); }
}

/** Warning lamps, stacked upwards from `y`. At most two at a time, and a count of the rest. */
function lamps(c: Ctx, x: number, y: number, w: number, d: Readings, px: number): void {
  const n = Math.min(2, d.warn.length), h = px * 1.6; d.warn.slice(0, n).forEach((m, i) => { const top = y - h * (n - i) - (n - i - 1) * 3, more = i === n - 1 && d.warn.length > n ? ` +${d.warn.length - n}` : ''; c.fillStyle = m.red ? RED : AMBER; c.beginPath(); c.roundRect(x - w / 2, top, w, h, 4); c.fill(); c.fillStyle = m.red ? '#fff' : '#1a1203'; c.font = font(px, true); c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(m.text + more, x, top + h / 2 + px * 0.06, w - 10); });
}
/** Green marks on the tapes for what the autopilot is holding. */
function bug(c: Ctx, x: number, y: number, right: boolean): void { const s = right ? 1 : -1; c.fillStyle = GREEN; c.beginPath(); c.moveTo(x, y); c.lineTo(x + s * 9, y - 8); c.lineTo(x + s * 13, y - 8); c.lineTo(x + s * 13, y + 8); c.lineTo(x + s * 9, y + 8); c.fill(); }

/** Speed bands: flap range, normal, caution, never exceed. */
const bands = ({ limits: [full, clean, flap, normal, never] }: Readings): [number, number, string][] => [[full, flap, INK], [clean, normal, GREEN], [normal, never, AMBER], [never, 900, RED]];

/** The display shown outside the cockpit view. Drawn at 560 x 176. */
/** `wide` is the full display. `tall` puts the engine and flap readings below, for a phone held upright. `short` shows fewer readings in larger text, for one held sideways. */
export type Layout = 'wide' | 'tall' | 'short';
export const SIZE: Record<Layout, [number, number]> = { wide: [560, 176], tall: [428, 226], short: [560, 176] };
const TANK = [INK, AMBER, RED, RED];
export function drawDisplay(c: Ctx, d: Readings, lay: Layout = 'wide'): void {
  const [W, H] = SIZE[lay]; big = lay === 'wide' ? 1 : lay === 'tall' ? 1.08 : 1.22; c.clearRect(0, 0, W, H);
  c.save(); c.beginPath(); c.roundRect(0, 0, W, H, 10); c.clip(); c.fillStyle = FACE; c.fillRect(0, 0, W, H);
  c.save(); c.beginPath(); c.rect(84, 0, 230, 148); c.clip(); horizon(c, 199, 76, 74, d, 3.1); bankScale(c, 199, 78, 74, d.roll); wings(c, 199, 76, 74); c.restore(); if (d.ils) pointers(c, 306, 74, 46, 199, 140, 60, d.ils); if (d.warn.length) lamps(c, 199, 129, 172, d, lay === 'wide' ? 14 : lay === 'tall' ? 15.5 : 18);
  tape(c, 0, 0, 84, 148, d.ias, 10, 1.9, false, bands(d));
  tape(c, 314, 0, 84, 148, d.alt, 100, 0.19, true);
  if (d.auto) { bug(c, 314, 74 - clamp((d.auto.alt - d.alt) * 0.19, -66, 66), true); if (d.auto.kt) bug(c, 84, 74 - clamp((d.auto.kt - d.ias) * 1.9, -66, 66), false); }
  // Climb and descent pointer.
  c.fillStyle = '#151d20'; c.fillRect(398, 0, 30, 148); c.strokeStyle = DIM; c.lineWidth = 1.2; c.beginPath(); for (const k of [-2, -1, 0, 1, 2]) { c.moveTo(398, 74 - k * 32); c.lineTo(k ? 405 : 410, 74 - k * 32); } c.stroke();
  const vy = 74 - clamp(d.vs / 1000, -2.15, 2.15) * 32; c.strokeStyle = AMBER; c.lineWidth = 3; c.beginPath(); c.moveTo(428, 74); c.lineTo(402, vy); c.stroke();
  // Heading strip.
  c.save(); c.beginPath(); c.rect(0, 148, 428, 28); c.clip(); c.fillStyle = '#151d20'; c.fillRect(0, 148, 428, 28); c.fillStyle = INK; c.font = font(12); c.textAlign = 'center'; c.textBaseline = 'middle'; c.strokeStyle = DIM; c.lineWidth = 1.2; c.beginPath();
  for (let a = Math.floor(d.hdg / 5) * 5 - 60; a <= d.hdg + 65; a += 5) { const px = 199 + (a - d.hdg) * 3.4, n = ((a % 360) + 360) % 360; if (n % 30 === 0) { c.globalAlpha = fade(Math.min(px, 428 - px), 12); c.fillText({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[n] ?? `${n / 10}`.padStart(2, '0'), px, 166); c.globalAlpha = 1; } c.moveTo(px, 148); c.lineTo(px, n % 10 ? 152 : 155); }
  c.stroke(); if (d.trackTo) { const e = ((d.trackTo.bearing - d.hdg + 540) % 360) - 180, px = 199 + clamp(e, -54, 54) * 3.4; c.fillStyle = AMBER; c.beginPath(); c.moveTo(px, 149); c.lineTo(px - 6, 159); c.lineTo(px + 6, 159); c.fill(); }
  c.restore(); c.strokeStyle = INK; c.lineWidth = 2; c.beginPath(); c.moveTo(199, 146); c.lineTo(199, 156); c.stroke();
  // Slip ball.
  c.fillStyle = INK; c.beginPath(); c.arc(199 + clamp(d.slip * 170, -26, 26), 137, 5, 0, 7); c.fill(); c.strokeStyle = FACE; c.lineWidth = 2; c.beginPath(); c.moveTo(191, 130); c.lineTo(191, 144); c.moveTo(207, 130); c.lineTo(207, 144); c.stroke();
  // Engine and configuration.
  if (lay !== 'wide') { few(c, d, lay); c.restore(); return; }
  const X = 444; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  const row = (y: number, k: string, v: string, col = INK) => { c.fillStyle = DIM; c.font = font(11.5); c.fillText(k, X, y); c.fillStyle = col; c.font = font(14, true); c.textAlign = 'right'; c.fillText(v, W - 16, y); c.textAlign = 'left'; };
  const F = d.fighter; if (F?.hot) row(21, 'Engine', 'Too hot', RED); else if (F && F.burner > 0.3) row(21, 'Burner', 'On', '#ff9a4d'); else row(21, 'Power', power(d)); c.fillStyle = '#26333a'; c.fillRect(X, 26, 100, 6); c.fillStyle = AMBER; c.fillRect(X, 26, 100 * d.throttle, 6);
  if (F) row(51, 'Mach', F.mach.toFixed(2)); else row(51, d.jet ? 'Engine' : 'RPM', d.jet ? `${Math.round(d.rpm / 30)}%` : `${Math.round(d.rpm / 10) * 10}`, !d.jet && d.rpm > 2720 ? RED : INK);
  row(69, 'Flaps', d.flapName, d.flaps && d.ias > d.limits[2] ? RED : INK);
  row(87, 'Ground', d.agl < 3000 ? `${Math.round(d.agl)} ft` : '3000+');
  if (d.gear) row(149, 'Wheels', d.gear, d.gear === 'Down' ? GREEN : INK);
  if (d.fuel) { row(105, 'Fuel', d.fuel.text, TANK[d.fuel.level]); c.fillStyle = '#26333a'; c.fillRect(X, 110, 100, 5); c.fillStyle = TANK[d.fuel.level]; c.fillRect(X, 110, 100 * d.fuel.share, 5); }
  if (F) { if (Math.abs(F.g) > 1.8) { c.fillStyle = 'rgba(12,17,19,.7)'; c.beginPath(); c.roundRect(92, 6, 54, 22, 4); c.fill(); c.fillStyle = Math.abs(F.g) > 7 ? AMBER : INK; c.font = font(14, true); c.fillText(`${F.g.toFixed(1)} g`, 99, 22); } }
  if (d.auto) row(131, 'Autopilot', 'On', GREEN); else row(131, 'Assist', d.assist ? 'On' : 'Off', d.assist ? GREEN : AMBER);
  if (d.stall || d.brake) { c.fillStyle = d.stall ? RED : AMBER; c.beginPath(); c.roundRect(X - 2, 138, 104, 28, 4); c.fill(); c.fillStyle = d.stall ? '#fff' : '#1a1203'; c.font = font(13, true); c.textAlign = 'center'; c.fillText(d.stall ? 'Stall' : d.fighter && d.gear === 'Up' ? 'Airbrake' : 'Brakes', X + 50, 158); }
  else if (d.trackTo && !d.gear) { c.fillStyle = DIM; c.font = font(11.5); c.fillText(`${d.trackTo.name} ${d.trackTo.km.toFixed(d.trackTo.km < 10 ? 1 : 0)} km`, X, 156, 104); }
  c.restore();
}

/** The readings a phone has room for. */
function few(c: Ctx, d: Readings, lay: Layout): void {
  const F = d.fighter, cells: [string, string, string][] = [F?.hot ? ['Engine', 'Too hot', RED] : F && F.burner > 0.3 ? ['Burner', 'On', '#ff9a4d'] : ['Power', power(d), INK], ['Flaps', d.flapName, d.flaps && d.ias > d.limits[2] ? RED : INK], ['Ground', d.agl < 3000 ? `${Math.round(d.agl)} ft` : '3000+', INK],
    ...(d.fuel ? [['Fuel', d.fuel.text, TANK[d.fuel.level]] as [string, string, string]] : []), d.gear ? ['Wheels', d.gear, d.gear === 'Down' ? GREEN : INK] : ['Assist', d.assist ? 'On' : 'Off', d.assist ? GREEN : AMBER]];
  const alarm = d.stall ? 'Stall' : d.brake ? (F && d.gear === 'Up' ? 'Airbrake' : 'Brakes') : '', chip = (x: number, y: number, w: number, h: number) => { c.fillStyle = d.stall ? RED : AMBER; c.beginPath(); c.roundRect(x, y, w, h, 5); c.fill(); c.fillStyle = d.stall ? '#fff' : '#1a1203'; c.font = font(18, true); c.textAlign = 'center'; c.fillText(alarm, x + w / 2, y + h / 2 + 6.5); };
  c.textBaseline = 'alphabetic';
  if (lay === 'tall') { cells.forEach(([k, v, col], i) => { const x = 10 + i * 84; if (i === cells.length - 1 && alarm) { chip(x - 6, 182, 90, 38); return; } c.textAlign = 'left'; c.fillStyle = DIM; c.font = font(13.8); c.fillText(k, x, 194); c.fillStyle = col; c.font = font(16.5, true); c.fillText(v, x, 215, 79); }); return; }
  cells.forEach(([k, v, col], i) => { const y = 27 + i * 32; if (i === cells.length - 1 && alarm) { chip(440, y - 20, 108, 32); return; } c.textAlign = 'left'; c.fillStyle = DIM; c.font = font(15); c.fillText(k, 434, y); c.textAlign = 'right'; c.fillStyle = col; c.font = font(17, true); c.fillText(v, 553, y, 61); });
}

interface Dial { min: number; max: number; from: number; to: number; major: number; minor: number; label: (n: number) => string; name: string; arcs?: [number, number, string][] }
function dial(c: Ctx, x: number, y: number, r: number, k: Dial, v: number): void {
  const A = (n: number) => (k.from + ((clamp(n, k.min, k.max) - k.min) / (k.max - k.min)) * (k.to - k.from) - 90) * DEG;
  bezel(c, x, y, r); for (const [a, b, col] of k.arcs ?? []) { c.strokeStyle = col; c.lineWidth = r * 0.07; c.beginPath(); c.arc(x, y, r * 0.9, A(a), A(b)); c.stroke(); }
  c.strokeStyle = INK; c.fillStyle = INK; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = font(r * 0.2);
  for (let i = 0, count = Math.round((k.max - k.min) / k.minor); i <= count; i++) { const n = Math.round((k.min + i * k.minor) * 10) / 10, a = A(n), big = Math.abs(n / k.major - Math.round(n / k.major)) < 1e-6; c.lineWidth = big ? r * 0.035 : r * 0.018; c.beginPath(); c.moveTo(x + Math.cos(a) * r * 0.93, y + Math.sin(a) * r * 0.93); c.lineTo(x + Math.cos(a) * r * (big ? 0.78 : 0.85), y + Math.sin(a) * r * (big ? 0.78 : 0.85)); c.stroke(); if (big) c.fillText(k.label(n), x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6); }
  c.fillStyle = DIM; c.font = font(r * 0.135); c.fillText(k.name, x, y + r * 0.34); needle(c, x, y, r * 0.82, A(v), r * 0.045);
}
function bezel(c: Ctx, x: number, y: number, r: number): void { c.fillStyle = '#05080a'; c.beginPath(); c.arc(x, y, r * 1.08, 0, 7); c.fill(); c.strokeStyle = '#4b5a5c'; c.lineWidth = r * 0.03; c.stroke(); c.fillStyle = FACE; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }
function needle(c: Ctx, x: number, y: number, l: number, a: number, w: number, col = INK): void { c.save(); c.translate(x, y); c.rotate(a); c.fillStyle = col; c.beginPath(); c.moveTo(-l * 0.2, -w); c.lineTo(l * 0.86, -w * 0.7); c.lineTo(l, 0); c.lineTo(l * 0.86, w * 0.7); c.lineTo(-l * 0.2, w); c.fill(); c.fillStyle = '#20292c'; c.beginPath(); c.arc(0, 0, w * 2.2, 0, 7); c.fill(); c.restore(); }

/** The panel inside the cockpit. Drawn at 1024 x 420. */
export function drawPanel(c: Ctx, d: Readings): void {
  c.fillStyle = '#2b4f50'; c.fillRect(0, 0, 1024, 420); c.fillStyle = 'rgba(0,0,0,.16)'; c.fillRect(0, 0, 1024, 26);
  const R = 88, X = [128, 330, 532], Y = [122, 314];
  dial(c, X[0], Y[0], R, { min: 0, max: d.fighter ? 900 : d.jet ? 450 : Math.ceil((d.limits[4] + 12) / 20) * 20, from: 0, to: 325, major: d.fighter ? 100 : d.jet ? 50 : 20, minor: d.fighter ? 50 : d.jet ? 25 : 10, label: (n) => `${n}`, name: 'knots', arcs: [[d.limits[0], d.limits[2], INK], [d.limits[1], d.limits[3], GREEN], [d.limits[3], d.limits[4], AMBER], [d.limits[4] - 1, d.limits[4] + 1, RED]] }, d.ias);
  if (d.fighter) { c.fillStyle = INK; c.font = font(16, true); c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(`M ${d.fighter.mach.toFixed(2)}`, X[0], Y[0] - 26); }
  bezel(c, X[1], Y[0], R); c.save(); c.beginPath(); c.arc(X[1], Y[0], R, 0, 7); c.clip(); horizon(c, X[1], Y[0], R, d, R * 0.032); c.restore(); bankScale(c, X[1], Y[0], R, d.roll); wings(c, X[1], Y[0], R);
  dial(c, X[2], Y[0], R, { min: 0, max: 10, from: 0, to: 360, major: 1, minor: 0.2, label: (n) => (n === 10 ? '' : `${n}`), name: 'feet' }, (((d.alt % 1000) + 1000) % 1000) / 100); needle(c, X[2], Y[0], R * 0.5, ((d.alt % 10000) / 10000) * 2 * Math.PI - Math.PI / 2, R * 0.075); c.fillStyle = INK; c.font = font(17, true); c.fillText(`${Math.round(d.alt / 10) * 10}`, X[2], Y[0] - 28);
  // Turn coordinator.
  bezel(c, X[0], Y[1], R); c.save(); c.translate(X[0], Y[1]); c.strokeStyle = INK; c.lineWidth = 3; c.beginPath(); for (const a of [0, 20, 160, 180]) { const s = a * DEG; c.moveTo(Math.cos(s) * R * 0.92, Math.sin(s) * R * 0.92); c.lineTo(Math.cos(s) * R * 0.76, Math.sin(s) * R * 0.76); } c.stroke(); c.save(); c.rotate(clamp((d.turn / 3) * 20, -50, 50) * DEG); c.beginPath(); c.lineWidth = 5; c.moveTo(-R * 0.68, 0); c.lineTo(R * 0.68, 0); c.moveTo(0, 0); c.lineTo(0, -R * 0.22); c.stroke(); c.restore(); c.strokeStyle = DIM; c.lineWidth = 17; c.beginPath(); c.arc(0, -R * 0.5, R * 1.08, 62 * DEG, 118 * DEG); c.stroke(); const b = (90 - clamp(d.slip * 170, -24, 24)) * DEG; c.fillStyle = '#05080a'; c.beginPath(); c.arc(Math.cos(b) * R * 1.08, Math.sin(b) * R * 1.08 - R * 0.5, 8, 0, 7); c.fill(); c.restore();
  // Heading.
  bezel(c, X[1], Y[1], R); c.save(); c.translate(X[1], Y[1]); c.rotate(-d.hdg * DEG); c.strokeStyle = INK; c.fillStyle = INK; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (let a = 0; a < 360; a += 10) { c.save(); c.rotate(a * DEG); c.lineWidth = a % 30 ? 1.5 : 3; c.beginPath(); c.moveTo(0, -R * 0.94); c.lineTo(0, -R * (a % 30 ? 0.86 : 0.8)); c.stroke(); if (a % 30 === 0) { c.font = font(17, a % 90 === 0); c.fillText({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[a] ?? `${a / 10}`, 0, -R * 0.65); } c.restore(); }
  c.restore(); c.strokeStyle = AMBER; c.lineWidth = 3; c.beginPath(); c.moveTo(X[1], Y[1] - R * 0.98); c.lineTo(X[1], Y[1] - R * 0.76); c.moveTo(X[1], Y[1] - R * 0.36); c.lineTo(X[1], Y[1] + R * 0.34); c.moveTo(X[1] - R * 0.27, Y[1] - R * 0.03); c.lineTo(X[1] + R * 0.27, Y[1] - R * 0.03); c.moveTo(X[1] - R * 0.11, Y[1] + R * 0.28); c.lineTo(X[1] + R * 0.11, Y[1] + R * 0.28); c.stroke();
  dial(c, X[2], Y[1], R, { min: -20, max: 20, from: -260, to: 80, major: 5, minor: 1, label: (n) => `${Math.abs(n)}`, name: '100 ft/min' }, d.vs / 100);
  if (d.warn.length) lamps(c, X[1], Y[0] + R * 0.72, R * 1.7, d, 17);
  dial(c, 728, Y[0], R, d.jet ? { min: 0, max: 110, from: -130, to: 130, major: 20, minor: 5, label: (n) => `${n}`, name: 'engine %', arcs: [[30, 100, GREEN], [100, 102, RED]] } : { min: 0, max: 30, from: -130, to: 130, major: 5, minor: 1, label: (n) => `${n}`, name: '100 rpm', arcs: [[21, 27, GREEN], [27, 27.5, RED]] }, d.jet ? d.rpm / 30 : d.rpm / 100);
  // Lever positions and warnings.
  const bar = (x: number, name: string, v: number) => { c.fillStyle = '#05080a'; c.fillRect(x, 244, 30, 140); c.fillStyle = INK; c.fillRect(x + 4, 244 + (1 - v) * 124, 22, 14); c.font = font(14); c.textAlign = 'center'; c.fillText(name, x + 15, 232); };
  bar(664, 'Power', d.throttle); bar(722, 'Flaps', 1 - d.flaps / 3);
  if (d.fuel) { const { share, level, text } = d.fuel; c.fillStyle = '#05080a'; c.fillRect(780, 244, 30, 140); c.fillStyle = TANK[level]; c.fillRect(784, 380 - 132 * share, 22, 132 * share); c.strokeStyle = '#05080a'; c.lineWidth = 2; c.beginPath(); for (const k of [0.25, 0.5, 0.75]) { c.moveTo(784, 380 - 132 * k); c.lineTo(806, 380 - 132 * k); } c.stroke(); c.fillStyle = INK; c.font = font(14); c.fillText('Fuel', 795, 232); c.fillStyle = TANK[level]; c.font = font(14, true); c.fillText(text, 795, 401); }
  const lamp = (x: number, y: number, t: string, on: boolean, col: string) => { c.fillStyle = on ? col : '#1b2b2c'; c.fillRect(x, y, 150, 36); c.fillStyle = on ? '#120c04' : '#6d8584'; c.font = font(17, true); c.textAlign = 'center'; c.fillText(t, x + 75, y + 19); };
  lamp(838, 52, 'Stall', d.stall, RED); lamp(838, 98, 'Brakes', d.brake, AMBER); lamp(838, 144, d.auto ? 'Autopilot' : 'Assist', d.assist || !!d.auto, GREEN); if (d.fighter) { lamp(838, 190, d.fighter.hot ? 'Engine hot' : 'Afterburner', d.fighter.hot || d.fighter.burner > 0.3, d.fighter.hot ? RED : AMBER); c.fillStyle = Math.abs(d.fighter.g) > 7 ? AMBER : INK; c.font = font(17, true); c.fillText(`${d.fighter.g.toFixed(1)} g`, X[0], Y[1] + 34); }
  if (d.trackTo) { c.fillStyle = FACE; c.fillRect(838, 236, 150, 148); c.save(); c.translate(913, 292); c.rotate((d.trackTo.bearing - d.hdg) * DEG); c.fillStyle = AMBER; c.beginPath(); c.moveTo(0, -36); c.lineTo(-15, 20); c.lineTo(0, 10); c.lineTo(15, 20); c.fill(); c.restore(); c.fillStyle = INK; c.font = font(15); c.fillText(d.trackTo.name, 913, 346, 140); c.fillText(`${d.trackTo.km.toFixed(d.trackTo.km < 10 ? 1 : 0)} km`, 913, 368); }
}

/** The airliner's flight deck: flying and navigation screens for each pilot, engines in the middle. Drawn at 1024 x 420. */
export function drawDeck(c: Ctx, d: Readings): void {
  c.fillStyle = '#3a4649'; c.fillRect(0, 0, 1024, 420); c.fillStyle = 'rgba(0,0,0,.18)'; c.fillRect(0, 0, 1024, 14);
  const screen = (x: number, y: number, w: number, h: number, draw: () => void) => { c.fillStyle = '#11181a'; c.beginPath(); c.roundRect(x - 9, y - 9, w + 18, h + 18, 10); c.fill(); c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.fillStyle = '#04070a'; c.fillRect(x, y, w, h); c.translate(x, y); draw(); c.restore(); }, text = (t: string, x: number, y: number, px: number, col = INK, align: CanvasTextAlign = 'center', bold = false) => { c.fillStyle = col; c.font = font(px, bold); c.textAlign = align; c.textBaseline = 'middle'; c.fillText(t, x, y); };
  const flying = () => {
    c.save(); c.beginPath(); c.roundRect(52, 34, 124, 172, 12); c.clip(); horizon(c, 114, 120, 62, d, 3.4); bankScale(c, 114, 116, 72, d.roll); wings(c, 114, 120, 62); c.restore();
    tape(c, 0, 34, 52, 172, d.ias, 20, 1.5, false, bands(d)); tape(c, 180, 34, 60, 172, d.alt, 200, 0.12, true); if (d.ils) pointers(c, 168, 120, 54, 114, 216, 46, d.ils);
    if (d.auto) { bug(c, 180, 120 - clamp((d.auto.alt - d.alt) * 0.12, -78, 78), true); if (d.auto.kt) bug(c, 52, 120 - clamp((d.auto.kt - d.ias) * 1.5, -78, 78), false); } text(d.auto ? 'AUTO' : d.assist ? 'ASSIST' : 'MANUAL', 114, 18, 15, d.assist || d.auto ? GREEN : AMBER, 'center', true); text(`${Math.round(d.vs / 100) * 100} ft/min`, 236, 18, 13, INK, 'right'); text(`${String(Math.round(((d.hdg % 360) + 360) % 360)).padStart(3, '0')}°`, 114, 240, 18, INK, 'center', true); if (d.stall) text('STALL', 114, 62, 20, RED, 'center', true);
  }, nav = () => {
    const R = 104, X = 120, Y = 148; c.save(); c.translate(X, Y); c.strokeStyle = INK; c.lineWidth = 1.5; c.beginPath(); c.arc(0, 0, R, 0, 7); c.stroke(); c.strokeStyle = '#4b5a5c'; c.setLineDash([4, 5]); c.beginPath(); c.arc(0, 0, R / 2, 0, 7); c.stroke(); c.setLineDash([]); c.save(); c.rotate(-d.hdg * DEG); c.strokeStyle = INK;
    for (let a = 0; a < 360; a += 10) { c.save(); c.rotate(a * DEG); c.beginPath(); c.moveTo(0, -R); c.lineTo(0, -R + (a % 30 ? 5 : 9)); c.stroke(); if (a % 30 === 0) text({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[a] ?? `${a / 10}`, 0, -R + 18, 13); c.restore(); }
    if (d.trackTo) { c.rotate(d.trackTo.bearing * DEG); c.strokeStyle = AMBER; c.fillStyle = AMBER; c.lineWidth = 2.5; const l = R * clamp(d.trackTo.km / 20, 0.12, 0.96); c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -l); c.stroke(); c.beginPath(); c.arc(0, -l, 5, 0, 7); c.fill(); } c.restore();
    c.strokeStyle = AMBER; c.lineWidth = 3; c.beginPath(); c.moveTo(0, -11); c.lineTo(0, 13); c.moveTo(-12, 0); c.lineTo(12, 0); c.moveTo(-5, 11); c.lineTo(5, 11); c.stroke(); c.restore();
    if (d.trackTo) { text(d.trackTo.name, 8, 16, 13, AMBER, 'left', true); text(`${d.trackTo.km.toFixed(d.trackTo.km < 10 ? 1 : 0)} km`, 232, 16, 13, INK, 'right'); }
  };
  screen(24, 34, 240, 262, flying); if (d.dark) { for (const [x, w] of [[292, 240], [792, 208]]) screen(x, 34, w, 262, () => text('No power', w / 2, 131, 15, DIM)); } else { screen(292, 34, 240, 262, nav); screen(792, 34, 208, 262, () => { c.scale(208 / 240, 1); nav(); }); }
  screen(560, 34, 204, 262, () => {
    for (const x of [54, 150]) { const n = d.rpm / 30, a = (v: number) => (-220 + v * 2.2) * DEG; c.strokeStyle = '#4b5a5c'; c.lineWidth = 5; c.beginPath(); c.arc(x, 66, 38, a(0), a(100)); c.stroke(); c.strokeStyle = GREEN; c.beginPath(); c.arc(x, 66, 38, a(0), a(clamp(n, 0, 100))); c.stroke(); text(n.toFixed(0), x, 66, 20, INK, 'center', true); } text('ENGINE %', 102, 112, 12, DIM);
    text('Power', 14, 137, 13, DIM, 'left'); text(power(d), 190, 137, 16, INK, 'right', true); text('Flaps', 14, 159, 13, DIM, 'left'); text(d.flapName, 190, 159, 16, d.flaps && d.ias > d.limits[2] ? RED : INK, 'right', true);
    text('Wheels', 14, 181, 13, DIM, 'left'); text(d.gear ?? '', 190, 181, 16, d.gear === 'Down' ? GREEN : INK, 'right', true); text('Ground', 14, 203, 13, DIM, 'left'); text(d.agl < 3000 ? `${Math.round(d.agl)} ft` : '3000+', 190, 203, 16, INK, 'right', true); if (d.fuel) { text(`Fuel ${d.fuel.kg}`, 14, 225, 13, DIM, 'left'); text(d.fuel.text, 190, 225, 16, TANK[d.fuel.level], 'right', true); } if (d.warn.length) lamps(c, 102, 256, 196, d, 16); else if (d.brake) text('BRAKES', 102, 248, 15, AMBER, 'center', true);
  });
}
