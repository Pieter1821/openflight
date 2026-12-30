import { mhz, type Atc, type Call, type Message } from '../game/atc.ts';
import type { Station } from '../world/radio.ts';

const label = (s: Station) => `${mhz(s.mhz)}  ${s.name}`;
const $ = <T extends Element>(s: string) => document.querySelector<T>(s)!;

/** The radio: who you are talking to, what was said, and the calls you can make. Closed, it still shows a message as it comes in. */
export class Radio {
  open: boolean; onCall: (id: string) => void = () => {}; onVoice: (on: boolean) => void = () => {};
  private box = $<HTMLElement>('#radio'); private log = $<HTMLElement>('#radio-log'); private list = $<HTMLElement>('#radio-log ol'); private calls = $<HTMLElement>('#radio-calls'); private dial = $<HTMLSelectElement>('#radio-dial'); private shown = ''; private dialed = ''; private live = 0; private atc: Atc;
  /** Set by closing the card. Nothing pops up again until the radio is opened. */
  private hushed = false;

  constructor(atc: Atc, open: boolean) {
    this.atc = atc; this.open = open; this.toggle(open);
    this.calls.addEventListener('click', (e) => { const b = (e.target as Element).closest<HTMLButtonElement>('button'); if (b) { b.blur(); this.onCall(b.dataset.id!); } });
    $('#radio-close').addEventListener('click', (e) => { (e.currentTarget as HTMLElement).blur(); this.toggle(false); this.hushed = true; this.live = 0; });
    this.dial.addEventListener('change', () => { const to = this.atc.dial().find((s) => label(s) === this.dial.value); if (to) this.atc.tune(to); this.dial.blur(); });
    $<HTMLInputElement>('#radio-voice').addEventListener('change', (e) => { const i = e.currentTarget as HTMLInputElement; i.blur(); this.onVoice(i.checked); });
  }
  toggle(on = !this.open): void { if (on) this.hushed = false; this.open = on; this.box.classList.toggle('open', on); this.log.scrollTop = this.log.scrollHeight; }
  clear(): void { this.list.replaceChildren(); this.shown = this.dialed = ''; this.calls.replaceChildren(); this.live = 0; }
  voice(on: boolean, possible: boolean): void { const i = $<HTMLInputElement>('#radio-voice'); i.checked = on && possible; i.disabled = !possible; $('#radio-spoken').textContent = possible ? 'Voice' : 'No voice installed'; }

  add(m: Message): void {
    if (m.who === 'other' && !this.open) return; const li = document.createElement('li'); li.className = m.who; if (m.who !== 'hint') { const b = document.createElement('b'); b.textContent = m.from; li.append(b); } li.append(m.text);
    this.list.append(li); while (this.list.children.length > 40) this.list.firstElementChild!.remove(); this.log.scrollTop = this.log.scrollHeight; if (m.who !== 'pilot' && m.who !== 'other') this.live = performance.now() + 5000 + m.text.length * 70;
  }

  /** Redraws only what changed. The first call is the expected one, so it gets the Enter key. */
  update(on: boolean): void {
    const { station, calls, next, mode } = this.atc, busy = !this.hushed && (performance.now() < this.live || calls.some((c) => c.id === 'answer'));
    this.box.classList.toggle('on', on && !!station); this.box.classList.toggle('live', busy); document.body.classList.toggle('talking', on && !!station && busy); document.body.classList.toggle('radio', on && !!station && (busy || this.open)); if (!on || !station) return;
    const head = `${station.name}|${mhz(station.mhz)}`; if (this.box.dataset.head !== head) { this.box.dataset.head = head; $('#radio-name').textContent = station.name; $('#radio-freq').textContent = mhz(station.mhz); }
    const key = calls.map((c) => c.id + c.text).join('|'); if (key !== this.shown) { this.shown = key; this.calls.replaceChildren(...calls.map((c, i) => this.button(c, i))); }
    const list = mode === 'radio' ? this.atc.dial() : [], set = [...list, station, ...(next ? [next] : [])].map(label).join('|'); this.dial.parentElement!.hidden = mode !== 'radio';
    if (set !== this.dialed && document.activeElement !== this.dial) { this.dialed = set; this.dial.replaceChildren(...list.map((s) => new Option(label(s), label(s)))); this.dial.value = label(station); this.dial.classList.toggle('due', !!next); }
  }
  private button(c: Call, i: number): HTMLElement { const b = document.createElement('button'), k = document.createElement('kbd'); b.type = 'button'; b.className = i || c.id === 'again' ? 'btn' : 'btn main'; b.dataset.id = c.id; k.textContent = i ? `${i + 1}` : 'Enter'; b.append(c.text, k); return b; }
}
