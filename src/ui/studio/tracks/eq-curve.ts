/** What an equaliser does, worked out so that it can be drawn. The sound itself goes through engine/fx/TrackEq. */
import { EQ_BODY_Q, EQ_HIGH_HZ, EQ_LOW_HZ, EQ_MID_Q, type Equaliser } from '@/engine/fx/types';
import { clamp } from '@/lib/audio-math';

/** Another rate would bend only the last bit of the curve, by less than can be seen. */
const RATE = 48_000;

const LOWEST_HZ = 20;
const HIGHEST_HZ = 20_000;
/** Up and down from the middle of the picture: a little more than one knob can do. */
const REACH_DB = 18;
const STEPS = 72;

type Filter = readonly [b0: number, b1: number, b2: number, a0: number, a1: number, a2: number];

/** The filters of Web Audio, by the formulas its specification gives. */
function shelf(hz: number, db: number, side: 1 | -1): Filter {
  const A = 10 ** (db / 40);
  const w = (2 * Math.PI * hz) / RATE;
  // `side` turns the low shelf's formula into the high one's.
  const cos = side * Math.cos(w);
  const slope = Math.sin(w) * Math.SQRT2 * Math.sqrt(A);
  return [
    A * (A + 1 - (A - 1) * cos + slope),
    side * 2 * A * (A - 1 - (A + 1) * cos),
    A * (A + 1 - (A - 1) * cos - slope),
    A + 1 + (A - 1) * cos + slope,
    side * -2 * (A - 1 + (A + 1) * cos),
    A + 1 + (A - 1) * cos - slope,
  ];
}

function bell(hz: number, db: number, q: number): Filter {
  const A = 10 ** (db / 40);
  const w = (2 * Math.PI * hz) / RATE;
  const alpha = Math.sin(w) / (2 * q);
  const middle = -2 * Math.cos(w);
  return [1 + alpha * A, middle, 1 - alpha * A, 1 + alpha / A, middle, 1 - alpha / A];
}

function lowCut(hz: number): Filter {
  const w = (2 * Math.PI * hz) / RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / Math.SQRT2;
  return [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
}

function gainDb([b0, b1, b2, a0, a1, a2]: Filter, hz: number): number {
  const s = Math.sin((Math.PI * hz) / RATE) ** 2;
  const size = (c0: number, c1: number, c2: number) =>
    (c0 + c1 + c2) ** 2 - 4 * s * (c0 * c1 + 4 * c0 * c2 + c1 * c2) + 16 * s * s * c0 * c2;
  return 10 * Math.log10(Math.max(1e-12, size(b0, b1, b2)) / size(a0, a1, a2));
}

function filtersOf(eq: Equaliser): Filter[] {
  if (!eq.on) return [];
  return [
    ...(eq.lowCutHz > 0 ? [lowCut(eq.lowCutHz)] : []),
    shelf(EQ_LOW_HZ, eq.lowDb, 1),
    ...(eq.bodyDb !== 0 ? [bell(eq.bodyHz, eq.bodyDb, EQ_BODY_Q)] : []),
    bell(eq.midHz, eq.midDb, EQ_MID_Q),
    shelf(EQ_HIGH_HZ, eq.highDb, -1),
  ];
}

const sum = (filters: readonly Filter[], hz: number) =>
  filters.reduce((db, filter) => db + gainDb(filter, hz), 0);

/** How much louder or softer a frequency comes out, in dB. */
export function eqGainDb(eq: Equaliser, hz: number): number {
  return sum(filtersOf(eq), hz);
}

/** Where a frequency stands across the picture, 0..1. */
export function acrossOf(hz: number): number {
  return Math.log(hz / LOWEST_HZ) / Math.log(HIGHEST_HZ / LOWEST_HZ);
}

/** The curve as the path of an SVG this big, from the deepest sound to the highest. */
export function curvePath(eq: Equaliser, width: number, height: number): string {
  const filters = filtersOf(eq);
  const points = Array.from({ length: STEPS + 1 }, (_, i) => {
    const db = sum(filters, LOWEST_HZ * (HIGHEST_HZ / LOWEST_HZ) ** (i / STEPS));
    const y = (height / 2) * (1 - clamp(db / REACH_DB, -1, 1));
    return `${Number(((i / STEPS) * width).toFixed(2))} ${Number(y.toFixed(2))}`;
  });
  return `M${points.join('L')}`;
}
