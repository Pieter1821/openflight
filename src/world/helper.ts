/** One helper that serves two kinds of work, so a phone keeps the heights of the land in memory once instead of twice. Each side gets what looks like a helper of its own. */
interface Real { postMessage(m: unknown): void; terminate(): void; onmessage: ((e: MessageEvent) => void) | null; onerror: ((e: ErrorEvent) => void) | null }
interface Side { postMessage(m: unknown): void; terminate(): void; onmessage: ((e: MessageEvent) => void) | null; onerror: ((e: ErrorEvent) => void) | null }
export function sharedHelper(make: () => Real): { trees: () => Side; hills: () => Side } {
  let real: Real | null = null; const sides: { trees: Side | null; hills: Side | null } = { trees: null, hills: null };
  const open = (): Real => {
    if (real) return real; const r = real = make();
    // Trees come back with the name of their square, hill shadows without one, or as nothing when they failed.
    r.onmessage = (e) => sides[e.data && 'grove' in e.data ? 'trees' : 'hills']?.onmessage?.(e);
    r.onerror = (e) => { r.terminate(); if (real === r) real = null; sides.trees?.onerror?.(e); sides.hills?.onerror?.(e); }; return r;
  };
  const side = (k: 'trees' | 'hills') => (): Side => (sides[k] = { onmessage: null, onerror: null, postMessage: (m) => open().postMessage(m), terminate() {} });
  return { trees: side('trees'), hills: side('hills') };
}
