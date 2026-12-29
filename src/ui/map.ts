import { TERRAIN } from '../config.ts';
import { DEG, EARTH_A, clamp, wrapPi } from '../sim/geo.ts';
import { AIRPORTS, FIELDS, SIGHTS, type Airport, type Sight } from '../world/airports.ts';
import { NAVAIDS, dialOf } from '../world/navaids.ts';
import { STATIONS } from '../world/radio.ts';
import { mhz } from '../game/atc.ts';
import { WONDERS, loadHeritage, type Pin } from '../world/wonders.ts';
import { latOf, lonOf, mercX, mercY } from '../world/tiles.ts';

export interface MapState { lat: number; lon: number; hdg: number; goal: Sight | null; /** Corners of the route still to fly, ending at the runway. */ route: { lat: number; lon: number }[]; /** Thunderstorms to go around. `r` is in metres. */ storms: { lat: number; lon: number; r: number; k: number }[]; others: { name: string; lat: number; lon: number; hdg: number }[] }
const TILE = 256, INK = '#f3f1e6', AMBER = '#f0a733', DARK = '#0c1113', BEACON = '#b9cdf5', GOLD = '#ffd75e', GREEN = '#8fe0b0', MAX_ZOOM = 16;
const $ = <T extends Element>(s: string) => document.querySelector<T>(s)!;

/** A satellite map beside the flight. The game keeps running while it is open; clicking it sets where to fly. */
export class FlightMap {
  /** Wonders are always here. World Heritage joins them when the map first opens. */ private pins: Pin[] = WONDERS; private asked = false; /** Pins drawn in the last picture: only those can be picked. */ private shown: Pin[] = [];
  open = false; onGoal: (s: Sight | null, field?: Airport) => void = () => {};
  /** Starts again in the air over the chosen place, or over the middle of the map. */ onJump: (s: Sight) => void = () => {};
  private c = $<HTMLCanvasElement>('#map canvas'); private g = this.c.getContext('2d')!;
  private x = 0.5; private y = 0.5; private z = 11; private follow = true; private tiles = new Map<string, HTMLImageElement>(); private path: [number, number][] = []; private last = 0; private now: MapState | null = null; private w = 0; private h = 0;

  constructor() {
    const c = this.c, pts = new Map<number, [number, number]>(); let moved = 0, gap = 0;
    const local = (e: PointerEvent | WheelEvent): [number, number] => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); pts.set(e.pointerId, local(e)); if (pts.size === 1) moved = 0; gap = 0; });
    c.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId); if (!p) return; const q = local(e), k = this.scale;
      if (pts.size === 1) { moved += Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]); if (moved > 5) { this.follow = false; this.x -= (q[0] - p[0]) / k; this.y = clamp(this.y - (q[1] - p[1]) / k, 0.02, 0.98); } }
      pts.set(e.pointerId, q); if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (gap) this.zoom(Math.log2(d / gap), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); gap = d; moved = 99; }
    });
    const up = (e: PointerEvent) => { if (!pts.delete(e.pointerId) || moved > 5 || e.type !== 'pointerup') return; this.pick(...local(e)); };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(-e.deltaY * 0.0022, ...local(e)); }, { passive: false });
    $('#map-in').addEventListener('click', () => this.zoom(1)); $('#map-out').addEventListener('click', () => this.zoom(-1)); $('#map-me').addEventListener('click', () => { this.follow = true; this.z = Math.max(this.z, 11); }); $('#map-world').addEventListener('click', () => { this.follow = false; this.z = clamp(Math.log2(this.w / TILE), 1, 3); this.x = 0.5; this.y = 0.42; }); $('#map-free').addEventListener('click', () => this.onGoal(null)); $('#map-jump').addEventListener('click', () => this.onJump(this.now?.goal ?? { name: 'your point', lat: latOf(this.y), lon: wrapPi(lonOf(this.x)), h: 0 })); $('#map-close').addEventListener('click', () => this.toggle(false));
  }
  private get scale(): number { return TILE * 2 ** this.z; }
  toggle(on = !this.open): void { this.open = on; document.body.classList.toggle('map', on); if (on) { this.follow = true; this.fit(); if (!this.asked) { this.asked = true; void loadHeritage().then((l) => { this.pins = [...l, ...WONDERS]; }); } } else (document.activeElement as HTMLElement | null)?.blur(); }
  /** Zooms so you and the place you are flying to are both in view. */
  private fit(): void { const s = this.now, w = this.c.clientWidth, h = this.c.clientHeight; if (!s?.goal || !w) return; const tools = $<HTMLElement>('#map .bar'), bar = tools.offsetTop + tools.offsetHeight + 16, dx = Math.abs(wrapPi(s.goal.lon - s.lon)) / (2 * Math.PI), dy = Math.abs(mercY(s.goal.lat) - mercY(s.lat)); this.z = clamp(Math.log2(0.4 * Math.min(w / Math.max(dx, 1e-6), (h - 2 * bar) / Math.max(dy, 1e-6)) / TILE), 1, 14); }
  forget(): void { this.path = []; }
  private zoom(by: number, px = this.w / 2, py = this.h / 2): void { const a = this.scale; this.z = clamp(this.z + by, 1, MAX_ZOOM); const b = this.scale; if (this.follow) return; this.x += (px - this.w / 2) * (1 / a - 1 / b); this.y += (py - this.h / 2) * (1 / a - 1 / b); }
  private at(lat: number, lon: number): [number, number] { let d = mercX(lon) - this.x; d -= Math.round(d); return [this.w / 2 + d * this.scale, this.h / 2 + (mercY(lat) - this.y) * this.scale]; }

  /** A click on a named place picks it; anywhere else becomes a point on the map. */
  private pick(px: number, py: number): void {
    let best: Sight | null = null, gap = 26; const field = (n: Sight | null) => FIELDS.find((a) => a.name === n?.name);
    for (const s of this.names()) { const [x, y] = this.at(s.lat, s.lon), d = Math.hypot(x - px, y - py); if ((this.z >= 7.5 || field(s)) && d < gap) { gap = d; best = s; } }
    for (const s of this.shown) { const [x, y] = this.at(s.lat, s.lon), d = Math.hypot(x - px, y - py) + (s.kind === 'wonder' ? 0 : 5); if (d < gap) { gap = d; best = s; } }
    this.onGoal(best ?? { name: 'Your point', lat: latOf(this.y + (py - this.h / 2) / this.scale), lon: wrapPi(lonOf(this.x + (px - this.w / 2) / this.scale)), h: 0 }, field(best));
  }
  private names(): Sight[] { return [...FIELDS.map((a) => { const r = a.runways[0]; return { name: a.name, lat: (r.a.lat + r.b.lat) / 2, lon: (r.a.lon + r.b.lon) / 2, h: r.a.elev }; }), ...Object.values(SIGHTS).flat()]; }

  private tile(z: number, x: number, y: number): HTMLImageElement | null {
    const n = 2 ** z, k = `${z}/${((x % n) + n) % n}/${y}`; let t = this.tiles.get(k);
    if (t) { this.tiles.delete(k); this.tiles.set(k, t); } else { t = new Image(); t.crossOrigin = 'anonymous'; t.decoding = 'async'; t.src = TERRAIN.imageryUrl.replace('{z}/{x}/{y}', k); this.tiles.set(k, t); if (this.tiles.size > 500) this.tiles.delete(this.tiles.keys().next().value!); }
    return t.complete && t.naturalWidth ? t : null;
  }

  /** Call every frame; it records the path flown and redraws about 30 times a second while open. */
  update(now: number, s: MapState): void {
    this.now = s; const tail = this.path[this.path.length - 1]; if (!tail || Math.hypot((s.lat - tail[0]) * EARTH_A, wrapPi(s.lon - tail[1]) * EARTH_A * Math.cos(s.lat)) > 120) { this.path.push([s.lat, s.lon]); if (this.path.length > 4000) this.path.splice(0, 1000); }
    if (!this.open || now - this.last < 32) return; this.last = now;
    const dpr = Math.min(devicePixelRatio, 2), w = this.c.clientWidth, h = this.c.clientHeight; if (!w) return; if (this.c.width !== Math.round(w * dpr) || this.c.height !== Math.round(h * dpr)) { this.c.width = Math.round(w * dpr); this.c.height = Math.round(h * dpr); } this.w = w; this.h = h;
    if (this.follow) { this.x = mercX(s.lon); this.y = mercY(s.lat); }
    const g = this.g; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = DARK; g.fillRect(0, 0, w, h); g.imageSmoothingQuality = 'high'; this.ground(g, dpr); this.marks(g, s); this.radio(s);
  }
  private ground(g: CanvasRenderingContext2D, dpr: number): void {
    // Tiles one level sharper than the screen needs, so the picture stays crisp on dense displays.
    const z = clamp(Math.ceil(this.z + Math.log2(dpr) - 0.35), 0, TERRAIN.imageryMaxZoom), n = 2 ** z, size = this.scale / n, x0 = Math.floor((this.x - this.w / 2 / this.scale) * n), x1 = Math.floor((this.x + this.w / 2 / this.scale) * n), y0 = Math.max(0, Math.floor((this.y - this.h / 2 / this.scale) * n)), y1 = Math.min(n - 1, Math.floor((this.y + this.h / 2 / this.scale) * n));
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
      const px = this.w / 2 + (tx / n - this.x) * this.scale, py = this.h / 2 + (ty / n - this.y) * this.scale; let t = this.tile(z, tx, ty);
      if (t) { g.drawImage(t, px, py, size + 0.6, size + 0.6); continue; }
      // Until it arrives, stretch the closest parent tile that is already here.
      for (let up = 1; up <= Math.min(z, 6); up++) { const f = 2 ** up; t = up < 3 ? this.tile(z - up, Math.floor(tx / f), Math.floor(ty / f)) : this.held(z - up, Math.floor(tx / f), Math.floor(ty / f)); if (t) { const part = t.naturalWidth / f; g.drawImage(t, (((tx % f) + f) % f) * part, (((ty % f) + f) % f) * part, part, part, px, py, size + 0.6, size + 0.6); break; } }
    }
  }
  private held(z: number, x: number, y: number): HTMLImageElement | null { const n = 2 ** z, t = this.tiles.get(`${z}/${((x % n) + n) % n}/${y}`); return t?.complete && t.naturalWidth ? t : null; }

  /** What the card says about a wonder or a World Heritage site you picked. */
  private about(p: Pin): void {
    const title = document.createElement('b'); title.textContent = p.name; const more = document.createElement('a'); more.href = `https://whc.unesco.org/en/list/${p.unesco}`; more.target = '_blank'; more.rel = 'noopener'; more.textContent = 'Read more at UNESCO'; $('#map-radio').replaceChildren(title, p.list, ...(p.unesco ? [document.createElement('br'), more] : []));
  }
  /** Zoomed out, the card explains the colours. */
  private key(): void { const row = (cls: string, text: string) => { const e = document.createElement('span'); e.className = cls; e.textContent = text; return e; }; $('#map-radio').replaceChildren(row('gold', 'Wonders of the world'), row('green', 'World Heritage sites')); }
  /** The radio frequencies of the airfield you are going to, or else the nearest one. */
  private card = ''; private radio(s: MapState): void {
    const pin = this.pins.find((p) => p === s.goal), far = this.z < 7.5; if (pin || far) { const k = pin ? `pin ${pin.name}` : 'key'; if (k !== this.card) { this.card = k; if (pin) this.about(pin); else this.key(); } return; }
    const near = (a: Airport) => Math.hypot(a.runways[0].a.lat - s.lat, wrapPi(a.runways[0].a.lon - s.lon) * Math.cos(s.lat)), a = FIELDS.find((f) => f.name === s.goal?.name) ?? FIELDS.reduce((p, q) => (near(q) < near(p) ? q : p)); if (a.id === this.card) return; this.card = a.id;
    const { main, ground, atis } = STATIONS[a.id], title = document.createElement('b'), says = { tower: 'Tower', info: 'Information', traffic: 'Traffic', approach: 'Approach', departure: 'Departure' }[main.kind]; title.textContent = a.name;
    const list = [`${says} ${mhz(main.mhz)}`, ground && `Ground ${mhz(ground)}`, atis && `ATIS ${mhz(atis)}`, ...NAVAIDS.filter((n) => n.field === a.id).map((n) => `${n.kind} ${n.ident} ${dialOf(n)}`)].filter(Boolean); $('#map-radio').replaceChildren(title, list.join(', '));
  }
  private marks(g: CanvasRenderingContext2D, s: MapState): void {
    const line = (pts: [number, number][], col: string, w: number, dash: number[] = []) => { g.setLineDash(dash); g.lineJoin = 'round'; for (const [c, k] of [['rgba(12,17,19,.55)', w + 2.5], [col, w]] as const) { g.strokeStyle = c; g.lineWidth = k; g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.stroke(); } g.setLineDash([]); };
    const used: [number, number, number, number][] = [], label = (t: string, x: number, y: number, col = INK, bold = false) => { g.font = `${bold ? 700 : 400} 13px B612, sans-serif`; const w = g.measureText(t).width; if (bold) { x = clamp(x, 0, this.w - w - 26); y = clamp(y, 74, this.h - 14); } else if (x < 0 || y < 0 || x > this.w || y > this.h) return; else if (x + w + 20 > this.w) x -= w + 24; if (!bold && used.some(([a, b, c, d]) => x + 10 < c && x + 14 + w > a && y - 9 < d && y + 9 > b)) return; used.push([x + 10, y - 9, x + 14 + w, y + 9]); g.textBaseline = 'middle'; g.textAlign = 'left'; g.lineWidth = 4; g.lineJoin = 'round'; g.strokeStyle = 'rgba(12,17,19,.85)'; g.strokeText(t, x + 12, y); g.fillStyle = col; g.fillText(t, x + 12, y); };
    const dot = (x: number, y: number, r: number, col: string) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = col; g.fill(); g.lineWidth = 2; g.strokeStyle = DARK; g.stroke(); };
    const plane = (x: number, y: number, hdg: number, col: string, k: number) => { g.save(); g.translate(x, y); g.rotate(hdg); g.scale(k, k); g.beginPath(); for (const [i, p] of [[0, -11], [1.6, -4], [11, 0], [11, 2.6], [1.6, 2], [1.2, 7], [4.4, 9], [4.4, 10.6], [-4.4, 10.6], [-4.4, 9], [-1.2, 7], [-1.6, 2], [-11, 2.6], [-11, 0], [-1.6, -4]].entries()) if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); g.closePath(); g.lineWidth = 3 / k; g.strokeStyle = DARK; g.stroke(); g.fillStyle = col; g.fill(); g.restore(); };
    // Storms look the way weather radar shows them: worst in the middle.
    for (const c of s.storms) { const p = this.at(c.lat, c.lon), px = (c.r / (2 * Math.PI * EARTH_A * Math.cos(c.lat))) * this.scale; for (const [k, col] of [[1.1, 'rgba(88,179,104,.42)'], [0.72, 'rgba(240,167,51,.5)'], [0.4, 'rgba(226,69,47,.62)']] as const) { g.beginPath(); g.arc(p[0], p[1], px * k, 0, 7); g.fillStyle = col; g.fill(); } if (px > 9) label('Storm', p[0] - 12, p[1]); }
    const me = this.at(s.lat, s.lon); if (this.path.length > 1) line([...this.path.map(([a, b]) => this.at(a, b)), me], INK, 2);
    for (const a of FIELDS) for (const r of a.runways) { const p = this.at(r.a.lat, r.a.lon), q = this.at(r.b.lat, r.b.lon); if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 5) line([p, q], INK, 3); }
    if (s.goal) { const p = this.at(s.goal.lat, s.goal.lon); line([me, ...s.route.map((r) => this.at(r.lat, r.lon))], AMBER, 2.5, [8, 7]); dot(...p, 7, AMBER); label(s.goal.name, ...p, AMBER, true); }
    // Famous places. Zoomed out, World Heritage dots thin out so they never form a solid mass, and only wonders carry their names.
    this.shown = []; // Names wait until every dot is drawn, so no dot covers one.
    const first: [string, number, number, string][] = [], later: [string, number, number, string][] = [], cells = new Set<number>(), gap = this.z < 7 ? 15 : 0, near = (p: Pin) => this.z >= 7.5 && this.names().some((n) => Math.abs(n.lat - p.lat) + Math.abs(n.lon - p.lon) < 4e-4);
    for (const p of this.pins) {
      const [x, y] = this.at(p.lat, p.lon); if (x < -10 || y < -10 || x > this.w + 10 || y > this.h + 10 || p.name === s.goal?.name) continue; if (gap) { const c = Math.floor(x / gap) * 5000 + Math.floor(y / gap); if (cells.has(c) && p.kind !== 'wonder') continue; cells.add(c); } if (near(p)) continue; this.shown.push(p);
      switch (p.kind) {
        case 'wonder': g.beginPath(); for (const [dx, dy] of [[0, -7], [6, 0], [0, 7], [-6, 0]]) g.lineTo(x + dx, y + dy); g.closePath(); g.fillStyle = GOLD; g.fill(); g.lineWidth = 2; g.strokeStyle = DARK; g.stroke(); first.push([p.name, x, y, GOLD]); break;
        case 'heritage': dot(x, y, this.z < 4 ? 2.5 : 3.5, GREEN); if (this.z >= 7) later.push([p.name.length > 38 ? `${p.name.slice(0, 36).trimEnd()}…` : p.name, x, y, GREEN]); break;
        default: { const none: never = p.kind; void none; }
      }
    }
    for (const n of this.names()) if (n.name !== s.goal?.name) { const p = this.at(n.lat, n.lon); if (this.z < 7.5 && !(this.z < 5 ? AIRPORTS : FIELDS).some((a) => a.name === n.name)) continue; dot(...p, 4, INK); first.push([n.name, ...p, INK]); }
    for (const n of [...first, ...later]) label(...n);
    // Beacons the way charts draw them: a hexagon for a VOR, a dotted ring for an NDB.
    if (this.z >= 9) for (const n of NAVAIDS) { const [x, y] = this.at(n.lat, n.lon); if (x < -20 || y < -20 || x > this.w + 20 || y > this.h + 20) continue; g.beginPath(); if (n.kind === 'VOR') for (let i = 0; i <= 6; i++) g.lineTo(x + 7 * Math.cos((i * Math.PI) / 3), y + 7 * Math.sin((i * Math.PI) / 3)); else { g.setLineDash([2, 2]); g.arc(x, y, 7, 0, 7); } g.lineWidth = 4; g.strokeStyle = 'rgba(12,17,19,.6)'; g.stroke(); g.lineWidth = 1.75; g.strokeStyle = BEACON; g.stroke(); g.setLineDash([]); label(`${n.ident} ${dialOf(n)}`, x, y, BEACON); }
    for (const o of s.others) { const p = this.at(o.lat, o.lon); plane(...p, o.hdg, '#9fd6d2', 0.8); label(o.name, ...p, '#c4e8e4'); }
    plane(...me, s.hdg, AMBER, 1.25);
    // Scale bar.
    const per = (2 * Math.PI * EARTH_A * Math.cos(latOf(this.y))) / this.scale, raw = per * 110, p10 = 10 ** Math.floor(Math.log10(raw)), len = [5, 2, 1].map((k) => k * p10).find((v) => v <= raw)!, px = len / per; line([[16, this.h - 20], [16 + px, this.h - 20]], INK, 3); label(len >= 1000 ? `${len / 1000} km` : `${len} m`, 8 + px, this.h - 20, INK, true);
  }
}
void DEG;
