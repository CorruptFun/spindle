import { describe, expect, it } from 'vitest';
import { emptyLoop, recordIntoLayer } from '@/studio';
import { layerLabel, soundsOfLayer } from './layers-label';

describe('layerLabel', () => {
  it('counts from one and names the sounds in the layer', () => {
    expect(layerLabel(1, { empty: false, muted: false, families: ['low', 'snare'] })).toBe(
      'Layer 2, kick and snare',
    );
    expect(layerLabel(0, { empty: false, muted: false, families: ['hat'] })).toBe('Layer 1, hats');
    expect(
      layerLabel(3, { empty: false, muted: false, families: ['low', 'snare', 'hat', 'perc'] }),
    ).toBe('Layer 4, kick, snare, hats and percussion');
  });

  it('does not call the person’s own sounds by the names of drums', () => {
    const layer = recordIntoLayer(emptyLoop(1), 0, 17, 0, 1).layers[0]!;
    expect(soundsOfLayer(layer)).toEqual({ families: [], own: true });
    const both = recordIntoLayer({ ...emptyLoop(1), layers: [layer] }, 0, 0, 0, 1).layers[0]!;
    expect(soundsOfLayer(both)).toEqual({ families: ['low'], own: true });
    const summary = { empty: false, muted: false };
    expect(layerLabel(0, { ...summary, ...soundsOfLayer(layer) })).toBe('Layer 1, your own sounds');
    expect(layerLabel(0, { ...summary, ...soundsOfLayer(both) })).toBe(
      'Layer 1, kick and your own sounds',
    );
  });

  it('says when a layer is empty', () => {
    expect(layerLabel(2, { empty: true, muted: false, families: [] })).toBe('Layer 3, empty');
  });

  it('says when a layer is switched off', () => {
    expect(layerLabel(0, { empty: false, muted: true, families: ['hat'] })).toBe(
      'Layer 1, hats, switched off',
    );
    expect(layerLabel(1, { empty: true, muted: true, families: [] })).toBe(
      'Layer 2, empty, switched off',
    );
  });
});
