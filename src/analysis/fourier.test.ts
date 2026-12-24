import { describe, expect, it } from 'vitest';
import { createRng } from '@/synth/rng';
import { Fourier } from './fourier';

describe('Fourier', () => {
  it.each([4, 8, 64, 512])('is what the sum says it is, for %i', (size) => {
    const rng = createRng(size);
    const re = Float64Array.from({ length: size }, () => rng.bipolar());
    const im = Float64Array.from({ length: size }, () => rng.bipolar());
    const wanted = Array.from({ length: size }, (_, k) => {
      let x = 0;
      let y = 0;
      for (let n = 0; n < size; n += 1) {
        const angle = (-2 * Math.PI * k * n) / size;
        x += re[n]! * Math.cos(angle) - im[n]! * Math.sin(angle);
        y += re[n]! * Math.sin(angle) + im[n]! * Math.cos(angle);
      }
      return [x, y] as const;
    });
    const got = [re.slice(), im.slice()] as const;
    const fourier = new Fourier(size);
    fourier.forward(...got);
    wanted.forEach(([x, y], k) => {
      expect(got[0][k]).toBeCloseTo(x, 9);
      expect(got[1][k]).toBeCloseTo(y, 9);
    });
    fourier.inverse(...got);
    re.forEach((x, n) => expect(got[0][n]).toBeCloseTo(x, 12));
    im.forEach((y, n) => expect(got[1][n]).toBeCloseTo(y, 12));
  });

  it('refuses a size it cannot do', () => {
    expect(() => new Fourier(100)).toThrow();
  });
});
