import type { Autopilot } from '../game/autopilot.ts';
import { skillsOf } from '../game/autopilot.ts';
import type { AircraftType } from '../sim/types.ts';

const $ = <T extends Element>(s: string) => document.querySelector<T>(s)!;
const feet = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ' ');

/** The strip that shows what the autopilot is holding, with buttons to change it. It is only there while the autopilot flies. */
export class AutoPanel {
  onPress: (what: 'way' | 'land' | 'skip' | 'off' | 'hdg' | 'alt' | 'kt', by: 1 | -1) => void = () => {};
  private el = $<HTMLElement>('#auto'); private shown = ''; private shut = 0;
  constructor() { this.el.addEventListener('click', (e) => { const b = (e.target as Element).closest<HTMLButtonElement>('button'); if (!b) return; b.blur(); clearTimeout(this.shut); if (b.dataset.do === 'more') this.el.classList.add('open'); this.shut = window.setTimeout(() => this.el.classList.remove('open'), 9000); if (b.dataset.do !== 'more') this.onPress(b.dataset.do as 'alt', b.dataset.by === '-1' ? -1 : 1); }); }
  update(a: Autopilot, T: AircraftType, goal: string, runway: boolean, /** Speed over the ground in km/h, to the nearest ten. */ kmh = 0, /** Far enough from the end to skip part of the way. */ skip = false): void {
    const S = skillsOf(T), key = !a.on || !S ? '' : [T.id, a.follow, a.hdg, a.alt, a.kt, a.landing, goal, runway, kmh, skip].join('|'); if (key === this.shown) return; this.shown = key; this.el.hidden = !key; if (!key || !S) return;
    const route = S.route && a.follow && !!goal, set = (id: string, text: string) => { const e = this.el.querySelector(`[data-v=${id}]`)!; if (e.textContent !== text) e.textContent = text; };
    set('way', route ? goal : `${String(Math.round(a.hdg) || 360).padStart(3, '0')}°`); $('#auto [data-do=way] small').textContent = route ? 'Route to' : 'Heading'; $<HTMLButtonElement>('#auto [data-do=way]').disabled = !S.route || !goal; set('alt', `${feet(a.alt)} ft`); set('sum', `${feet(a.alt)} ft`); set('kt', `${a.kt} kt`);
    $<HTMLElement>('#auto .kt').hidden = !S.speed; $('#auto .kt small').textContent = `${kmh} km/h`; $<HTMLElement>('#auto [data-do=skip]').hidden = !skip; const land = $<HTMLButtonElement>('#auto [data-do=land]'); land.hidden = S.land === 'no'; land.disabled = !runway; land.setAttribute('aria-pressed', `${a.landing}`); land.textContent = S.land === 'full' ? 'Land' : 'Approach';
  }
}
