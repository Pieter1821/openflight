/** Where a flight began: an airfield's id, `air` for a start in the air, or `ground` for open ground. */
export interface Leg { from: string; /** Seconds off the ground. */ secs: number; /** Part of the way was skipped. */ skipped: boolean }
export const legFrom = (from: string): Leg => ({ from, secs: 0, skipped: false });
/** One finished flight: it landed on a runway and stopped or turned off. */
export interface Entry extends Leg { /** When it ended, in milliseconds since 1970. */ at: number; /** Aircraft id. */ type: string; to: string; /** Out of 100. */ score: number; /** The weather in a few words. */ sky: string }
/** The oldest flights make room for new ones. */
export const MOST = 200;
const KEY = 'openflight-log';

export const isLeg = (l: unknown): l is Leg => { const x = l as Leg | null; return !!x && typeof x === 'object' && typeof x.from === 'string' && Number.isFinite(x.secs) && x.secs >= 0 && typeof x.skipped === 'boolean'; };
const isEntry = (e: unknown): e is Entry => { const x = e as Entry; return isLeg(e) && Number.isFinite(x.at) && Number.isFinite(x.score) && [x.type, x.to, x.sky].every((s) => typeof s === 'string'); };
/** Reads the logbook, oldest first, and leaves out whatever cannot be read. */
export function readLog(text: string | null): Entry[] { try { const l = JSON.parse(text ?? '[]') as unknown; return Array.isArray(l) ? l.filter(isEntry).slice(-MOST) : []; } catch { return []; } }
export const withEntry = (log: Entry[], e: Entry): Entry[] => [...log, e].slice(-MOST);
export const totals = (log: Entry[]): { flights: number; secs: number; best: number } => ({ flights: log.length, secs: log.reduce((s, e) => s + e.secs, 0), best: log.reduce((b, e) => Math.max(b, e.score), 0) });
/** Minutes, or hours and minutes for a long time. */
export function duration(secs: number): string { const m = Math.round(secs / 60); return m < 1 ? 'Under 1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; }
/** The same in full words, for a sentence. */
export function spoken(secs: number): string { const m = Math.max(1, Math.round(secs / 60)), h = Math.floor(m / 60), n = (k: number, word: string) => `${k} ${word}${k === 1 ? '' : 's'}`; return [h ? n(h, 'hour') : '', m % 60 ? n(m % 60, 'minute') : ''].filter(Boolean).join(' '); }

export function loadLog(): Entry[] { try { return readLog(localStorage.getItem(KEY)); } catch { return []; } }
/** Reads the list again first, so a flight logged in another tab is not lost. */
export function logFlight(e: Entry): void { try { localStorage.setItem(KEY, JSON.stringify(withEntry(loadLog(), e))); } catch { /* Private windows may refuse storage. */ } }
export function clearLog(): void { try { localStorage.removeItem(KEY); } catch { /* As above. */ } }
