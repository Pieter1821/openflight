import type { Settings } from './settings.ts';

/** What an airfield reported, as the settings it stands for. Anything the report leaves out stays with the sliders. */
export interface Report { id: string; /** When it was observed, in milliseconds. */ at: number; set: Partial<Settings> }
const COVERS = ['CAVOK', 'CLR', 'SKC', 'NSC', 'NCD', 'FEW', 'SCT', 'BKN', 'OVC', 'OVX'] as const;
type Cover = (typeof COVERS)[number];
const FT = 0.3048, MILE = 1609.34, OLDEST = 3 * 3600_000, TOP = 5000;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)), round = (v: number) => Math.round(v * 100) / 100;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const isCover = (v: unknown): v is Cover => COVERS.includes(v as Cover);

/** How much of the sky is covered, as a position of the Clouds slider. */
function cloudOf(c: Cover): number {
  switch (c) {
    case 'CAVOK': case 'CLR': case 'SKC': case 'NSC': case 'NCD': return 0;
    case 'FEW': return 0.24;
    case 'SCT': return 0.5;
    case 'BKN': return 0.76;
    case 'OVC': case 'OVX': return 1;
    default: { const none: never = c; return none; }
  }
}
/** Metres, from statute miles written as 9, "6+", "1/2" or "1 1/2". Null means it does not limit what you see. */
export function metresOf(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v * MILE : null; if (typeof v !== 'string' || v.includes('+')) return null;
  const parts = v.replace(/^[MP]/, '').trim().split(/\s+/).map((p) => { const [a, b] = p.split('/').map(Number); return b === undefined ? a : a / b; }), sum = parts.reduce((a, b) => a + b, 0); return v.trim() && Number.isFinite(sum) ? sum * MILE : null;
}
/** Rain and storms from codes such as "-RA", "+TSRA" or "VCTS". "VC" means it is only close by. */
function wetOf(codes: string): { rain: number; storm: number } {
  let rain = 0, storm = 0;
  for (const c of codes.split(/\s+/)) {
    const k = c[0] === '-' ? 0 : c[0] === '+' ? 2 : 1, near = c.includes('VC'); if (c.includes('TS')) storm = Math.max(storm, near ? 0.2 : [0.35, 0.55, 0.85][k]);
    if (near) continue; if (c.includes('RA')) rain = Math.max(rain, [0.2, 0.5, 0.9][k]); else if (c.includes('DZ')) rain = Math.max(rain, [0.05, 0.1, 0.2][k]);
  }
  return { rain, storm };
}

/** Reads the weather service's answer. Null when there is no usable, recent report for this airfield. */
export function readMetar(data: unknown, id: string, now: number): Report | null {
  if (!Array.isArray(data)) return null; const m = data.find((r) => r && typeof r === 'object' && (r as { icaoId?: unknown }).icaoId === id) as Record<string, unknown> | undefined, seconds = num(m?.obsTime); if (!m || seconds === null) return null;
  const at = seconds * 1000; if (now - at > OLDEST) return null; const set: Partial<Settings> = {};
  const kt = num(m.wspd), gust = num(m.wgst); if (kt !== null) { set.wind = clamp(Math.round(kt), 0, 40); set.bumps = round(clamp(0.12 + kt * 0.012 + Math.max(0, (gust ?? kt) - kt) * 0.03, 0, 1)); const from = num(m.wdir); set.from = from === null || kt < 1 ? null : Math.round(from) % 360; }
  const temp = num(m.temp); if (temp !== null) set.temp = clamp(Math.round(temp), -20, 45);
  // The game draws one layer of cloud, so it takes the one that covers most of the sky. Heights are above the airfield.
  const layers = (Array.isArray(m.clouds) ? m.clouds : []).flatMap((c: { cover?: unknown; base?: unknown } | null) => (c && isCover(c.cover) ? [{ cloud: cloudOf(c.cover), base: num(c.base) }] : [])), main = layers.reduce<(typeof layers)[number] | null>((a, b) => (!a || b.cloud > a.cloud ? b : a), null);
  if (main) set.cloud = main.cloud; else if (isCover(m.cover)) set.cloud = cloudOf(m.cover);
  const elev = num(m.elev) ?? 0; if (main?.cloud && main.base !== null) set.base = Math.round(clamp(elev + main.base * FT, elev + 60, Math.max(TOP, elev + 60)));
  const codes = typeof m.wxString === 'string' ? m.wxString : ''; Object.assign(set, wetOf(codes));
  const sees = metresOf(m.visib); if (sees !== null || typeof m.visib === 'string') set.fog = sees === null || sees > 9000 ? 0 : round(clamp(Math.log(12000 / Math.max(sees, 50)) / 4.6, 0, 1)); set.haze = /HZ|FU|DU|SA/.test(codes) ? 0.55 : 0.15;
  return { id, at, set };
}
/** Asks our own address, which passes the question on. Never throws: without an answer the sliders stay in charge. */
export async function fetchReport(id: string, get: typeof fetch = fetch, now = Date.now()): Promise<Report | null> {
  try { const r = await get(`/api/metar?ids=${id}`, { signal: AbortSignal.timeout(8000) }); return r.ok ? readMetar(await r.json(), id, now) : null; } catch { return null; }
}
/** The weather you fly in: the report where there is one, and the sliders for the rest. */
export const weatherOf = (s: Settings, r: Report | null): Settings => (s.live && r ? { ...s, ...r.set } : s);
