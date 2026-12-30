import { find, townsOf, type Place } from './places.ts';
const $ = <T extends Element>(s: string) => document.querySelector<T>(s)!;

/** The search box on the map. Towns are fetched when you first use it, and nothing you type leaves the page. */
export class Search {
  private box = $<HTMLInputElement>('#map-find'); private list = $<HTMLUListElement>('#map-hits'); private hits: Place[] = []; private at = 0; private towns: Place[] = []; private asked = false; private own: () => Place[]; private far: (p: Place) => string; private go: (p: Place) => void;
  constructor(own: () => Place[], far: (p: Place) => string, go: (p: Place) => void) {
    this.own = own; this.far = far; this.go = go; const { box, list } = this;
    box.addEventListener('focus', () => { void this.load(); this.look(); }); box.addEventListener('input', () => this.look()); box.addEventListener('blur', () => this.show([]));
    box.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (this.hits.length) { this.at = (this.at + (e.key === 'ArrowDown' ? 1 : -1) + this.hits.length) % this.hits.length; this.mark(); } }
      else if (e.key === 'Enter') { e.preventDefault(); const p = this.hits[this.at]; if (p) this.pick(p); } else if (e.key === 'Escape') { e.stopPropagation(); if (box.value) { box.value = ''; this.look(); } else box.blur(); }
    });
    // Before the box loses focus, or the list would be gone by the time the click lands.
    list.addEventListener('pointerdown', (e) => e.preventDefault()); list.addEventListener('click', (e) => { const li = (e.target as Element).closest('li'), p = li && this.hits[[...list.children].indexOf(li)]; if (p) this.pick(p); });
  }
  private async load(): Promise<void> {
    if (this.asked) return; this.asked = true; const names = new Intl.DisplayNames(['en'], { type: 'region' }), country = (c: string) => { try { return names.of(c) ?? c; } catch { return c; } };
    try { const r = await fetch(new URL('../world/towns.txt', import.meta.url)); if (!r.ok) throw new Error(`towns ${r.status}`); this.towns = townsOf(await r.text(), country); if (document.activeElement === this.box) this.look(); } catch { this.asked = false; }
  }
  private look(): void { this.at = 0; const q = this.box.value; this.show(find(q, [...this.own(), ...this.towns]), !!q.trim()); }
  private show(hits: Place[], none = false): void {
    this.hits = hits; this.list.replaceChildren(...hits.map((p, i) => { const li = document.createElement('li'), b = document.createElement('b'), s = document.createElement('span'); li.id = `hit-${i}`; li.setAttribute('role', 'option'); b.textContent = p.sight.name; s.textContent = `${p.note}, ${this.far(p)}`; li.append(b, s); return li; }));
    if (none && !hits.length) { const li = document.createElement('li'); li.className = 'none'; li.textContent = 'Nothing found. You can also tap the map.'; this.list.append(li); } this.list.hidden = !this.list.children.length; this.box.setAttribute('aria-expanded', `${!!hits.length}`); this.mark();
  }
  private mark(): void { [...this.list.children].forEach((li, i) => li.setAttribute('aria-selected', `${i === this.at && !!this.hits.length}`)); if (this.hits.length) { this.box.setAttribute('aria-activedescendant', `hit-${this.at}`); this.list.children[this.at].scrollIntoView({ block: 'nearest' }); } else this.box.removeAttribute('aria-activedescendant'); }
  private pick(p: Place): void { this.box.value = ''; this.box.blur(); this.go(p); }
}
