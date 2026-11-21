import { describe, expect, it } from 'vitest';
import { decayAt, KEYS_PATCHES, layerPeak, panOf, ringsOutAfter } from './patches';
import { KEYS_VOICE_IDS } from './types';

const patches = KEYS_VOICE_IDS.map((id) => KEYS_PATCHES[id]);

describe('the keyboard sounds', () => {
  it('has a patch for every voice, under its own name', () => {
    for (const id of KEYS_VOICE_IDS) expect(KEYS_PATCHES[id].id).toBe(id);
  });

  it('describes every layer with levels and times that can be played', () => {
    for (const patch of patches) {
      expect(patch.layers.length).toBeGreaterThan(0);
      expect(patch.gain).toBeGreaterThan(0);
      expect(patch.releaseSec).toBeGreaterThan(0);
      for (const layer of patch.layers) {
        expect(layer.level).toBeGreaterThan(0);
        expect(layer.ratio).toBeGreaterThan(0);
        // An attack of nothing is a click.
        expect(layer.attackSec).toBeGreaterThan(0);
        expect(layer.decaySec).toBeGreaterThan(0);
        expect(layer.sustain).toBeGreaterThanOrEqual(0);
        expect(layer.sustain).toBeLessThanOrEqual(1);
        expect(layer.harmonics?.some((level) => level > 0) ?? true).toBe(true);
      }
    }
  });

  it('keeps one note under full scale even if every layer peaked at once, so a chord has room', () => {
    for (const patch of patches) {
      const peak = patch.layers.reduce((sum, layer) => sum + layerPeak(layer, 1), 0) * patch.gain;
      expect(peak).toBeLessThan(0.7);
    }
  });
});

describe('layerPeak', () => {
  const [body, , hammer] = KEYS_PATCHES.piano.layers;

  it('is the layer level at full strength and nothing at none', () => {
    expect(layerPeak(body!, 1)).toBe(body!.level);
    expect(layerPeak(body!, 0)).toBe(0);
    expect(layerPeak(body!, Number.NaN)).toBe(0);
  });

  it('takes more from the bright part of a soft note than from its body', () => {
    const soft = 0.4;
    expect(layerPeak(hammer!, soft) / hammer!.level).toBeLessThan(
      layerPeak(body!, soft) / body!.level,
    );
  });
});

describe('decayAt', () => {
  it('lets low notes ring longer than high ones', () => {
    const piano = KEYS_PATCHES.piano;
    const layer = piano.layers[0]!;
    expect(decayAt(piano, layer, 60)).toBe(layer.decaySec);
    expect(decayAt(piano, layer, 36)).toBeGreaterThan(decayAt(piano, layer, 60));
    expect(decayAt(piano, layer, 84)).toBeLessThan(decayAt(piano, layer, 60));
  });
});

describe('ringsOutAfter', () => {
  it('ends a struck sound and never a held one', () => {
    expect(ringsOutAfter(KEYS_PATCHES.piano, 60)).toBeGreaterThan(1);
    expect(ringsOutAfter(KEYS_PATCHES.piano, 60)).toBeLessThan(60);
    expect(ringsOutAfter(KEYS_PATCHES.bells, 72)).toBeLessThan(30);
    expect(ringsOutAfter(KEYS_PATCHES.organ, 60)).toBe(Infinity);
  });
});

describe('panOf', () => {
  it('puts middle C in the middle and keeps every note between the speakers', () => {
    expect(panOf(60)).toBe(0);
    expect(panOf(36)).toBeLessThan(0);
    expect(panOf(84)).toBeGreaterThan(0);
    for (const midi of [0, 21, 60, 108, 127]) {
      expect(Math.abs(panOf(midi))).toBeLessThanOrEqual(0.35);
    }
  });
});
