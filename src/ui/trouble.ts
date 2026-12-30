/** Shown only when the game cannot draw at all. Everything else is said in passing while you fly on. Loaded first, so it also catches a failed start. */
let shown = false, started = false;
/** The game fills these in: keep the flight, and start lighter the next time. */
export const rescue = { keep: (): void => {}, lighter: null as (() => void) | null };
export const ready = (): void => { started = true; };
export function stuck(title: string, text: string, again = true, easier = false): void {
  if (shown) return; shown = true; const s = document.createElement('section'), h = document.createElement('h2'), p = document.createElement('p'); s.id = 'stuck'; s.className = 'panel'; s.setAttribute('role', 'alert'); h.textContent = title; p.textContent = text; s.append(h, p);
  const button = (name: string, main: boolean, act: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.className = main ? 'btn main' : 'btn'; b.textContent = name; b.onclick = act; s.append(b); };
  if (again) { const { lighter } = rescue; if (easier && lighter) button('Reload in a lighter quality', true, () => { lighter(); location.reload(); }); button('Reload', !easier || !lighter, () => location.reload()); } document.body.append(s);
}
const able = (): boolean => { try { const g = document.createElement('canvas').getContext('webgl2'); g?.getExtension('WEBGL_lose_context')?.loseContext(); return !!g; } catch { return false; } };
if (!able()) stuck('This browser cannot draw the world', 'OpenFlight needs WebGL 2. Update your browser, or turn on hardware acceleration in its settings, then reload.');
const failed = (): void => { if (!started) stuck('OpenFlight could not start', 'Something went wrong while loading. Reload to try again.'); };
window.addEventListener('error', (e) => { if (e.error) failed(); }); window.addEventListener('unhandledrejection', failed);
document.querySelector('#view')!.addEventListener('webglcontextlost', (e) => { e.preventDefault(); try { rescue.keep(); } catch { /* The flight saved a few seconds ago still counts. */ } stuck('The graphics card stopped answering', 'This can happen when a device wakes up or runs out of graphics memory. Your flight and your choices are saved. Reload, then continue the flight.', true, true); });
