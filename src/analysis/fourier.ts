/** The fast Fourier transform for one size, a power of two. In place, no allocation after the start. */
export class Fourier {
  readonly size: number;
  private readonly order: Uint32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;

  constructor(size: number) {
    this.size = size;
    const bits = Math.round(Math.log2(size));
    if (2 ** bits !== size || size < 4) throw new Error('The size must be a power of two');
    this.order = new Uint32Array(size);
    for (let i = 1; i < size; i += 1) {
      this.order[i] = (this.order[i >> 1]! >> 1) | (i & 1 ? size >> 1 : 0);
    }
    this.cos = new Float64Array(size / 2);
    this.sin = new Float64Array(size / 2);
    for (let i = 0; i < size / 2; i += 1) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / size);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / size);
    }
  }

  forward(re: Float64Array, im: Float64Array): void {
    this.shuffle(re, im);
    this.butterflies(re, im);
  }

  /** The way back, scaled so that both ways together change nothing. */
  inverse(re: Float64Array, im: Float64Array): void {
    // Real and imaginary part swapped is the same transform the other way round.
    this.forward(im, re);
    const scale = 1 / this.size;
    for (let i = 0; i < this.size; i += 1) {
      re[i] = re[i]! * scale;
      im[i] = im[i]! * scale;
    }
  }

  private shuffle(re: Float64Array, im: Float64Array): void {
    const { order } = this;
    for (let i = 0; i < order.length; i += 1) {
      const j = order[i]!;
      if (j <= i) continue;
      const x = re[i]!;
      const y = im[i]!;
      re[i] = re[j]!;
      im[i] = im[j]!;
      re[j] = x;
      im[j] = y;
    }
  }

  private butterflies(re: Float64Array, im: Float64Array): void {
    const { size, cos, sin } = this;
    // The first two rounds only add and subtract.
    for (let i = 0; i < size; i += 4) {
      const ar = re[i]! + re[i + 1]!;
      const ai = im[i]! + im[i + 1]!;
      const br = re[i]! - re[i + 1]!;
      const bi = im[i]! - im[i + 1]!;
      const cr = re[i + 2]! + re[i + 3]!;
      const ci = im[i + 2]! + im[i + 3]!;
      const dr = re[i + 2]! - re[i + 3]!;
      const di = im[i + 2]! - im[i + 3]!;
      re[i] = ar + cr;
      im[i] = ai + ci;
      re[i + 2] = ar - cr;
      im[i + 2] = ai - ci;
      re[i + 1] = br + di;
      im[i + 1] = bi - dr;
      re[i + 3] = br - di;
      im[i + 3] = bi + dr;
    }
    // Then two rounds at a time, which reads and writes everything half as often.
    let half = 4;
    for (; half * 2 < size; half *= 4) {
      const stride = size / (4 * half);
      for (let from = 0; from < size; from += 4 * half) {
        for (let k = 0; k < half; k += 1) {
          const ur = cos[k * stride]!;
          const ui = sin[k * stride]!;
          const vr = cos[2 * k * stride]!;
          const vi = sin[2 * k * stride]!;
          const a = from + k;
          const b = a + half;
          const c = b + half;
          const d = c + half;
          const bx = re[b]! * vr - im[b]! * vi;
          const by = re[b]! * vi + im[b]! * vr;
          const dx = re[d]! * vr - im[d]! * vi;
          const dy = re[d]! * vi + im[d]! * vr;
          const px = re[a]! + bx;
          const py = im[a]! + by;
          const qx = re[a]! - bx;
          const qy = im[a]! - by;
          const ex = re[c]! + dx;
          const ey = im[c]! + dy;
          const fx = re[c]! - dx;
          const fy = im[c]! - dy;
          const rx = ex * ur - ey * ui;
          const ry = ex * ui + ey * ur;
          // A quarter turn further round.
          const sx = fx * ui + fy * ur;
          const sy = fy * ui - fx * ur;
          re[a] = px + rx;
          im[a] = py + ry;
          re[c] = px - rx;
          im[c] = py - ry;
          re[b] = qx + sx;
          im[b] = qy + sy;
          re[d] = qx - sx;
          im[d] = qy - sy;
        }
      }
    }
    if (half === size) return;
    for (let k = 0; k < half; k += 1) {
      const b = k + half;
      const x = re[b]! * cos[k]! - im[b]! * sin[k]!;
      const y = re[b]! * sin[k]! + im[b]! * cos[k]!;
      re[b] = re[k]! - x;
      im[b] = im[k]! - y;
      re[k] = re[k]! + x;
      im[k] = im[k]! + y;
    }
  }
}
