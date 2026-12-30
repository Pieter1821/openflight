import type { Airport, Sight } from '../world/airports.ts';

/** Something you can search for on the map. `rank` settles equal matches: the lowest comes first. */
export interface Place { sight: Sight; field?: Airport; /** What it is or where, shown behind the name. */ note: string; rank: number; text: string; full: string }
const DEG = Math.PI / 180, PLAIN: Record<string, string> = { ł: 'l', ø: 'o', đ: 'd', ð: 'd', þ: 'th', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i' };
/** Letters without accents or capitals, so "Sao Paulo" finds São Paulo. */
export const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[łøđðþßæœı]/g, (c) => PLAIN[c]).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const place = (sight: Sight, note: string, rank: number, field?: Airport, also = ''): Place => { const text = fold(sight.name); return { sight, field, note, rank, text, full: `${text} ${fold(`${note} ${also}`)}` }; };

/** One town per line, the largest first: name, country code, latitude, longitude, height in metres. */
export function townsOf(file: string, country: (code: string) => string): Place[] {
  const known = new Map<string, string>(), where = (c: string) => { let n = known.get(c); if (n === undefined) known.set(c, (n = country(c))); return n; };
  return file.split('\n').flatMap((l, i) => { const [name, code, lat, lon, h] = l.split('|'); return h === undefined ? [] : [place({ name, lat: +lat * DEG, lon: +lon * DEG, h: +h }, where(code), i < 1500 ? 2 + i / 1500 : 5 + i / 1e5)]; });
}

/** 0 for the very name, higher for a looser match, -1 for none. */
function match(p: Place, q: string, words: string[]): number { if (p.text === q) return 0; if (p.full.startsWith(q)) return 1; const f = ` ${p.full}`; if (` ${p.text}`.includes(` ${q}`)) return 2; if (words.every((w) => f.includes(` ${w}`))) return 3; return q.length > 3 && p.text.includes(q) ? 4 : -1; }
export function find(query: string, all: Place[], most = 8): Place[] {
  const q = fold(query); if (!q) return []; const words = q.split(' '), hits: { p: Place; m: number }[] = []; for (const p of all) { const m = match(p, q, words); if (m >= 0) hits.push({ p, m: m * 10 + p.rank }); }
  return hits.sort((a, b) => a.m - b.m).slice(0, most).map((h) => h.p);
}
