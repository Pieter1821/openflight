import { clamp } from '../sim/geo.ts';

/** Engine, wind and warning sounds, synthesised live so there is nothing to download. */
export class Sound {
  muted = false; /** Someone is talking on the radio, so the engine steps back. */ private talk = 0; private hiss!: GainNode; private roar!: GainNode; private drops!: GainNode; private fire!: { g: GainNode; low: GainNode }; private snap = 0;
  private x: AudioContext | null = null; private master!: GainNode; private eng!: { a: OscillatorNode; b: OscillatorNode; g: GainNode; f: BiquadFilterNode; n: GainNode; nf: BiquadFilterNode }; private wind!: { g: GainNode; f: BiquadFilterNode }; private horn!: GainNode; private noise!: AudioBuffer;

  start(): void {
    if (this.x) { void this.x.resume(); return; }
    const x = this.x = new AudioContext(), m = this.master = x.createGain(); m.gain.value = 0; m.connect(x.destination);
    const buf = this.noise = x.createBuffer(1, x.sampleRate * 2, x.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const loop = () => { const s = x.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; }, osc = (t: OscillatorType) => { const o = x.createOscillator(); o.type = t; o.start(); return o; }, gain = (v = 0) => { const g = x.createGain(); g.gain.value = v; return g; }, filt = (t: BiquadFilterType, f: number, q = 0.7) => { const b = x.createBiquadFilter(); b.type = t; b.frequency.value = f; b.Q.value = q; return b; };
    const a = osc('sawtooth'), b = osc('square'), f = filt('lowpass', 300, 1.2), g = gain(), n = gain(), nb = filt('bandpass', 180, 0.6), am = gain(1), beat = gain(0.4);
    a.connect(f); b.connect(gainInto(x, 0.45, f)); f.connect(am); am.connect(g); g.connect(m); b.connect(beat); beat.connect(n.gain); loop().connect(nb); nb.connect(n); n.connect(g);
    this.eng = { a, b, g, f, n, nf: nb }; const wf = filt('bandpass', 500, 0.4), wg = gain(); loop().connect(wf); wf.connect(wg); wg.connect(m); this.wind = { g: wg, f: wf };
    // Afterburner: a deep rumble with a tearing edge on top.
    const lf = filt('lowpass', 150, 0.9), tf = filt('bandpass', 620, 0.5), tg = gain(0.3); this.roar = gain(); const src = loop(); src.connect(lf); src.connect(tf); tf.connect(tg); lf.connect(this.roar); tg.connect(this.roar); this.roar.connect(m);
    const df = filt('highpass', 1700, 0.4), dl = filt('lowpass', 7500, 0.4); this.drops = gain(); loop().connect(df); df.connect(dl); dl.connect(this.drops); this.drops.connect(m);
    // A fire: a low roar that breathes. The crackling comes on top of it, one snap at a time.
    const ff = filt('lowpass', 420, 0.5), fl = gain(1), fg = gain(); loop().connect(ff); ff.connect(fl); fl.connect(fg); fg.connect(m); this.fire = { g: fg, low: fl };
    const h = osc('square'), hf = filt('bandpass', 1100, 3), hg = this.horn = gain(); h.frequency.value = 440; h.connect(hf); hf.connect(hg); hg.connect(m);
    const rf = filt('bandpass', 1900, 0.8), rg = this.hiss = gain(); loop().connect(rf); rf.connect(rg); rg.connect(x.destination);
  }

  update(rpm: number, throttle: number, tas: number, stall: boolean, inside: boolean, on: boolean, jet = 0, burner = 0, rush = 0): void {
    if (!this.x) return;
    const t = this.x.currentTime, to = (p: AudioParam, v: number, k = 0.08) => p.setTargetAtTime(v, t, k), f = rpm / 30;
    to(this.master.gain, on && !this.muted ? (this.talk ? 0.24 : 0.55) : 0, 0.12); to(this.eng.a.frequency, f, 0.04); to(this.eng.b.frequency, f / 2, 0.04); to(this.eng.f.frequency, (inside ? 240 : 380) + throttle * 520); to(this.eng.g.gain, 0.1 + throttle * 0.16 + (rpm / 2700) * 0.08); to(this.eng.n.gain, 0.5 + throttle * 0.6);
    if (jet) { const n = rpm / 3000; to(this.eng.a.frequency, (420 + n * 1500) * jet, 0.1); to(this.eng.b.frequency, (210 + n * 750) * jet, 0.1); to(this.eng.f.frequency, 700 + n * 1500); to(this.eng.g.gain, (0.03 + n * n * 0.1) * (inside ? 0.6 : 1) * (1 + 0.7 * rush)); to(this.eng.n.gain, 1.5 + n * n * 4); }
    /* Silent once it stands still. */ if (rpm < 400) to(this.eng.g.gain, (jet ? 0.02 : 0.1) * (rpm / 400) ** 2, 0.1);
    to(this.roar.gain, burner * (inside ? 0.55 : 1.3), 0.12);
    to(this.eng.nf.frequency, jet ? 260 + (rpm / 3000) * 700 : 180); to(this.wind.g.gain, clamp((tas / 70) ** 2 * (inside ? 0.16 : 0.24), 0, 0.5 + 0.4 * rush)); to(this.wind.f.frequency, 260 + tas * 9); to(this.horn.gain, stall ? 0.16 : 0, 0.02);
  }

  /** Rain on the aircraft. It drums harder the faster you fly into it. */
  rain(k: number, tas: number, inside: boolean): void { if (this.x) this.drops.gain.setTargetAtTime(k * (inside ? 0.2 : 0.09) * (1 + Math.min(1.2, tas / 80)), this.x.currentTime, 0.4); }

  /** Radio carrier: a click and a faint hiss while someone is transmitting. */
  radio(on: boolean): void { if (!this.x || this.talk === Number(on)) return; this.talk = Number(on); const t = this.x.currentTime, g = this.hiss.gain; g.cancelScheduledValues(t); if (this.muted) { g.setValueAtTime(0, t); return; } g.setValueAtTime(0.07, t); g.setTargetAtTime(on ? 0.011 : 0, t + 0.05, 0.02); }

  /** Tyre chirp on touchdown, or a dull thud for a crash. */
  hit(strength: number, low = false): void {
    if (!this.x || this.muted) return;
    const x = this.x, s = x.createBufferSource(), f = x.createBiquadFilter(), g = x.createGain(), t = x.currentTime; s.buffer = this.noise; f.type = 'bandpass'; f.frequency.value = low ? 90 : 1500; f.Q.value = low ? 0.5 : 2.5;
    g.gain.setValueAtTime(clamp(strength, 0.05, 1) * (low ? 1.2 : 0.3), t); g.gain.exponentialRampToValueAtTime(0.001, t + (low ? 0.9 : 0.22)); s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + 1);
  }
  private burst(kind: BiquadFilterType, from: number, to: number, q: number, vol: number, secs: number): void {
    if (!this.x || this.muted) return; const x = this.x, t = x.currentTime, s = x.createBufferSource(), f = x.createBiquadFilter(), g = x.createGain(); s.buffer = this.noise; f.type = kind; f.Q.value = q; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + secs);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + secs); s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random()); s.stop(t + secs + 0.05);
  }
  /** Tyres on a hard landing. */ screech(): void { this.burst('bandpass', 2300, 1300, 9, 1.1, 0.55); this.burst('lowpass', 160, 60, 0.7, 0.9, 0.4); }
  /** The low thud of a fast hit. */ boom(): void { this.burst('lowpass', 220, 38, 0.8, 2.2, 1.5); this.burst('bandpass', 1800, 500, 0.8, 0.4, 0.7); }
  /** A fuel tank going up: a crack, a deep blow that rolls away, and pieces coming down. `k` is the size, 1 for a small aircraft, and `near` 1 close by. */
  explode(k: number, near = 1): void { const v = near * clamp(0.75 + 0.15 * k, 0.8, 1.3); this.burst('highpass', 1400, 500, 0.6, 1.1 * v * near, 0.18); this.burst('lowpass', 300 - 30 * Math.min(k, 4), 30, 0.8, 3 * v, 2.4 + 0.4 * Math.min(k, 4)); this.burst('bandpass', 900, 160, 0.6, 0.9 * v, 1.1); for (const [i, t] of [0.55, 0.8, 1.25, 1.7].entries()) this.later(t + Math.random() * 0.2, () => this.burst(i % 2 ? 'bandpass' : 'lowpass', i % 2 ? 2100 : 260, i % 2 ? 1300 : 90, i % 2 ? 5 : 0.8, 0.35 * v, 0.2)); }
  /** A hard hit on water: a slap, the roar of the column, and rain falling back. */
  splash(k: number, near = 1): void { const v = near * clamp(0.6 + 0.2 * k, 0.6, 1.3); this.burst('bandpass', 1500, 380, 0.5, 2.2 * v, 0.5); this.burst('lowpass', 210, 45, 0.7, 2 * v, 0.9); this.burst('highpass', 1200, 3600, 0.4, 0.55 * v, 2.6); this.later(0.45, () => this.burst('bandpass', 700, 1900, 0.5, 0.8 * v, 1.9)); }
  /** Water rushing along the hull. */ slosh(k: number): void { const n = performance.now(); if (n - this.scraped < 170) return; this.scraped = n; this.burst('bandpass', 900 + 500 * k, 1500, 0.5, 0.25 + 0.5 * Math.min(1, k), 0.32); }
  /** How loud a fire burns, 0 when it is out. */
  crackle(k: number, dt: number): void { if (!this.x) return; const t = this.x.currentTime; this.fire.g.gain.setTargetAtTime(this.muted ? 0 : k * 0.85, t, 0.25); if (k < 0.02) return; if (Math.random() < dt * 6) this.fire.low.gain.setTargetAtTime(0.7 + Math.random() * 0.6, t, 0.12); if ((this.snap -= dt) < 0) { this.snap = 0.04 + Math.random() ** 2 * 0.4; this.burst('bandpass', 1500 + Math.random() * 2600, 900, 3, (0.1 + 0.35 * Math.random() ** 2) * k, 0.03 + Math.random() * 0.04); } }
  private later(secs: number, f: () => void): void { setTimeout(() => { if (this.x && !document.hidden) f(); }, secs * 1000); }
  /** Two notes for a warning, one for a caution. */
  chime(red: boolean): void { if (!this.x || this.muted) return; const x = this.x, t = x.currentTime; for (const [i, f] of (red ? [880, 660, 880] : [620]).entries()) { const o = x.createOscillator(), g = x.createGain(), at = t + i * 0.17; o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(red ? 0.3 : 0.2, at + 0.02); g.gain.exponentialRampToValueAtTime(0.001, at + 0.3); o.connect(g); g.connect(this.master); o.start(at); o.stop(at + 0.32); } }
  /** Thunder rolls longer and lower the further away it is. `k` is 1 right above you. */
  thunder(k: number): void { this.burst('lowpass', 90 + 260 * k, 34, 0.7, 0.5 + 2.6 * k, 1.9); if (k > 0.55) this.burst('bandpass', 2400, 300, 0.7, 0.7 * k, 0.6); }
  /** An electric motor: flaps moving, or the wheels folding away with a clunk at the end. */
  motor(secs: number, clunk: boolean): void { if (!this.x || this.muted) return; const x = this.x, t = x.currentTime, o = x.createOscillator(), f = x.createBiquadFilter(), g = x.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(clunk ? 96 : 150, t); o.frequency.linearRampToValueAtTime(clunk ? 120 : 168, t + 0.25); f.type = 'bandpass'; f.frequency.value = 520; f.Q.value = 1.2; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.14, t + 0.12); g.gain.setValueAtTime(0.14, t + secs); g.gain.exponentialRampToValueAtTime(0.001, t + secs + 0.15); o.connect(f); f.connect(g); g.connect(this.master); o.start(t); o.stop(t + secs + 0.2); if (clunk) setTimeout(() => this.burst('lowpass', 240, 70, 1, 0.9, 0.22), secs * 1000); }
  /** Birds, and other dull knocks. */ knock(): void { this.burst('lowpass', 420, 80, 0.9, 1.8, 0.25); }
  /** The engine coughs: a soft pop and a gap. */ cough(k: number): void { this.burst('lowpass', 210, 60, 1.4, 1.5 * k, 0.14); this.burst('bandpass', 640, 220, 1.6, 0.35 * k, 0.1); }
  /** A bird: a dull smack, and grinding when it went through an engine. */ smack(k: number, engine: boolean): void { this.burst('lowpass', 520, 70, 0.9, 0.6 + 1.6 * k, 0.22); this.burst('bandpass', 1700, 600, 1.2, 0.5 * k, 0.08); if (engine) { this.burst('bandpass', 700, 180, 4, 0.9 * k, 0.7); this.later(0.16, () => this.burst('lowpass', 300, 60, 1, 1.1 * k, 0.3)); } }
  private scraped = 0; /** Metal along the ground. */ scrape(k: number): void { const n = performance.now(); if (n - this.scraped < 130) return; this.scraped = n; this.burst('bandpass', 2600, 1900, 1.6, 0.12 + 0.3 * Math.min(1, k), 0.2); }
}
function gainInto(x: AudioContext, v: number, to: AudioNode): GainNode { const g = x.createGain(); g.gain.value = v; g.connect(to); return g; }
