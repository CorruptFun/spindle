import { BANK_SIZE } from '@/engine/sampler/types';
import { isSilentLane, layerFamilies } from '@/studio';
import type { LoopLayer, PadFamily } from '@/studio/types';

/** What a layer box shows: whether it has anything in it, whether it is switched off, and which sounds. */
export interface LayerSummary {
  readonly empty: boolean;
  readonly muted: boolean;
  /** In the order low, snare, hat, perc. */
  readonly families: readonly PadFamily[];
  /** Sounds of the banks that are the person's own are in it. */
  readonly own?: boolean;
}

/** What to call the sounds in a layer. In the banks of own sounds a colour says nothing about what they are. */
export function soundsOfLayer(layer: LoopLayer): Pick<LayerSummary, 'families' | 'own'> {
  const { bars, lanes } = layer.pattern;
  return {
    families: layerFamilies({ ...layer, pattern: { bars, lanes: lanes.slice(0, BANK_SIZE) } }),
    own: lanes.slice(BANK_SIZE).some((lane) => !isSilentLane(lane)),
  };
}

const FAMILY_WORDS: Readonly<Record<PadFamily, string>> = {
  low: 'kick',
  snare: 'snare',
  hat: 'hats',
  perc: 'percussion',
};

/** "kick", "kick and snare", "kick, snare and hats". */
function listOf(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]!}`;
}

/** Screen-reader name of a layer box: "Layer 2, kick and snare", "Layer 1, hats, switched off". */
export function layerLabel(layer: number, summary: LayerSummary): string {
  const words = summary.families.map((family) => FAMILY_WORDS[family]);
  if (summary.own) words.push('your own sounds');
  const sounds = summary.empty || words.length === 0 ? 'empty' : listOf(words);
  const parts = [`Layer ${layer + 1}`, sounds];
  if (summary.muted) parts.push('switched off');
  return parts.join(', ');
}
