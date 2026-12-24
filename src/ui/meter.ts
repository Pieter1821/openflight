/** Records every frame so pacing can be judged by its worst moments, not its average. */
export class Meter {
  private gaps = new Float32Array(72000); private cpu = new Float32Array(72000); private n = 0; long = 0;
  constructor() { try { new PerformanceObserver((l) => { this.long += l.getEntries().length; }).observe({ type: 'longtask' }); } catch { /* Not every browser reports long tasks. */ } }
  push(gap: number, cpu: number): void { if (this.n < this.gaps.length) { this.gaps[this.n] = gap; this.cpu[this.n++] = cpu; } }
  reset(): void { this.n = 0; this.long = 0; }
  report(last = this.n): { frames: number; fps: number; gap: number[]; cpu: number[]; over20: number; over50: number; long: number } {
    const from = Math.max(0, this.n - last), g = this.gaps.slice(from, this.n).sort(), c = this.cpu.slice(from, this.n).sort(), at = (a: Float32Array, p: number) => +(a[Math.min(a.length - 1, Math.floor(a.length * p))] ?? 0).toFixed(2);
    let s = 0; for (const v of g) s += v; const q = [0.5, 0.95, 0.99, 0.999, 1];
    return { frames: g.length, fps: +((g.length / (s || 1)) * 1000).toFixed(1), gap: q.map((p) => at(g, p)), cpu: q.map((p) => at(c, p)), over20: g.filter((v) => v > 20).length, over50: g.filter((v) => v > 50).length, long: this.long };
  }
}
