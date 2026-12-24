import { aloud } from '../game/atc.ts';

/**
 * Reads radio messages with the voices already installed on this device. Voices that would send the text to an online
 * service are left out, so a device without one of its own shows the words and stays quiet.
 */
export class Voice {
  on = true; /** Called when someone starts or stops transmitting, for the hiss and the engine level. */ onKey: (talking: boolean) => void = () => {};
  private synth = 'speechSynthesis' in window ? window.speechSynthesis : null; private list: SpeechSynthesisVoice[] = []; private live = new Set<SpeechSynthesisUtterance>();

  constructor() { const read = () => { this.list = (this.synth?.getVoices() ?? []).filter((v) => v.localService && /^en\b/i.test(v.lang)).sort((a, b) => a.name.localeCompare(b.name)); }; read(); this.synth?.addEventListener?.('voiceschanged', read); }
  get ready(): boolean { return this.list.length > 0; }

  /** Each controller keeps the same voice for the whole flight. The pilot gets a different one when there is a choice. */
  say(text: string, from: string, pilot: boolean): void {
    if (!this.on || !this.synth || !this.ready) return;
    const u = new SpeechSynthesisUtterance(aloud(text)), n = this.list.length, seed = [...from].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7), who = pilot || n === 1 ? 0 : 1 + (seed % (n - 1));
    u.voice = this.list[who]; u.lang = u.voice.lang; u.rate = pilot ? 1.12 : 1.08; u.pitch = pilot ? 1 : 0.88 + (seed % 5) * 0.06; u.volume = pilot ? 0.75 : 1;
    // The browser may drop an utterance nobody holds on to, and then its end is never reported.
    this.live.add(u); const done = () => { this.live.delete(u); if (!this.live.size) this.onKey(false); }; u.onstart = () => this.onKey(true); u.onend = done; u.onerror = done; this.synth.speak(u);
  }
  /** A cockpit voice: short words that cannot wait their turn behind the radio. */
  call(text: string): void { if (!this.on || !this.synth || !this.ready || this.synth.pending) return; const u = new SpeechSynthesisUtterance(text); u.voice = this.list[this.list.length - 1]; u.lang = u.voice.lang; u.rate = 1.15; u.pitch = 0.7; this.live.add(u); const done = () => { this.live.delete(u); if (!this.live.size) this.onKey(false); }; u.onend = done; u.onerror = done; this.synth.speak(u); }
  hush(): void { this.synth?.cancel(); this.live.clear(); this.onKey(false); }
}
