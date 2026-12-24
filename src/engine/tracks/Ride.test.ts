import { describe, expect, it } from 'vitest';
import { faderToGain } from '@/lib/audio-math';
import type { RidePoint } from '../fx/types';
import { JOIN_SEC, LEAD_SEC, Ride, STOP_HOLD_SEC } from './Ride';
import { lineValue } from './rides';
import { Transport } from './transport';

/** An AudioParam as the specification has it, that can be asked about any moment. */
class Param {
  private events: { kind: 'set' | 'ramp' | 'target'; value: number; at: number }[] = [];
  value: number;
  constructor(value: number) {
    this.value = value;
  }
  private add(kind: 'set' | 'ramp' | 'target', value: number, at: number) {
    if (!Number.isFinite(value) || !Number.isFinite(at) || at < 0) throw new RangeError();
    let i = this.events.length;
    while (i > 0 && this.events[i - 1]!.at > at) i -= 1;
    this.events.splice(i, 0, { kind, value, at });
  }
  setValueAtTime(value: number, at: number) {
    this.add('set', value, at);
  }
  linearRampToValueAtTime(value: number, at: number) {
    this.add('ramp', value, at);
  }
  setTargetAtTime(value: number, at: number) {
    this.add('target', value, at);
  }
  cancelScheduledValues(at: number) {
    this.events = this.events.filter((event) => event.at < at);
  }
  /** Targets are taken to be reached at once. */
  at(time: number): number {
    let value = this.value;
    let from = 0;
    for (const event of this.events) {
      if (event.kind === 'ramp') {
        if (event.at > time) {
          if (event.at === from) return event.value;
          return value + ((event.value - value) * (time - from)) / (event.at - from);
        }
      } else if (event.at > time) {
        return value;
      }
      value = event.value;
      from = event.at;
    }
    return value;
  }
  get count() {
    return this.events.length;
  }
}

const line = (...points: [atSec: number, value: number][]): RidePoint[] =>
  points.map(([atSec, value]) => ({ atSec, value }));

/** A player of one line: ticks along and lays down what is due, as SongPlayer does. */
function setUp(rest = 0.5) {
  const param = new Param(faderToGain(rest));
  const ride = new Ride([param as unknown as AudioParam], (value) => [faderToGain(value)], rest);
  const transport = new Transport();
  let now = 10;
  const ahead = 0.12;
  const fill = () => {
    transport.extend(now + ahead);
    ride.lay(transport.runs, now, now + ahead);
  };
  return {
    param,
    ride,
    transport,
    now: () => now,
    play(from: number, countIn = 0) {
      transport.start(now + 0.05, from, countIn);
      fill();
      return now + 0.05 + countIn;
    },
    run(seconds: number) {
      const end = now + seconds;
      while (now < end - 1e-9) {
        now = Math.min(end, now + 0.025);
        fill();
      }
    },
    setLine(points: RidePoint[] | null) {
      ride.setLine(points, now, transport.runs);
      if (transport.playing) fill();
    },
    stop() {
      ride.stop(now, transport.runs);
      transport.stop();
    },
  };
}

function follows(
  param: Param,
  points: RidePoint[],
  zero: number,
  from: number,
  to: number,
  songAt = 0,
) {
  for (let place = from; place <= to; place += 0.0037) {
    const wanted = faderToGain(lineValue(points, place));
    expect(Math.abs(param.at(zero + place - songAt) - wanted)).toBeLessThan(0.002);
  }
}

describe('Ride', () => {
  const points = line([0.5, 0.2], [1, 0.9], [1.4, 0.9], [2, 0]);

  it('follows its line from wherever the song starts, exactly from the first moment', () => {
    for (const from of [0, 0.3, 0.77, 1.2, 5]) {
      const { ride, param, play, run } = setUp();
      ride.setLine(points, 10, []);
      const zero = play(from);
      run(2.5);
      follows(param, points, zero, from, from + 2.4, from);
      // Ahead of the start it is where the knob is.
      expect(param.at(zero - JOIN_SEC - 0.001)).toBe(0.25);
    }
  });

  it('counts in ahead of it', () => {
    const { ride, param, play, run } = setUp();
    ride.setLine(points, 10, []);
    const zero = play(0.75, 1);
    run(3);
    follows(param, points, zero, 0.75, 2.4, 0.75);
  });

  it('goes round with the cycle', () => {
    const { ride, param, play, run, transport } = setUp();
    transport.setCycle({ startSec: 0.6, endSec: 1.7 });
    ride.setLine(points, 10, []);
    const zero = play(0);
    run(4);
    follows(param, points, zero, 0, 1.69);
    follows(param, points, zero + 1.7, 0.6 + JOIN_SEC, 1.69, 0.6);
    follows(param, points, zero + 2.8, 0.6 + JOIN_SEC, 1.69, 0.6);
  });

  it('goes round a cycle shorter than what is laid down ahead', () => {
    const { ride, param, play, run, transport } = setUp();
    transport.setCycle({ startSec: 0.9, endSec: 0.95 });
    ride.setLine(points, 10, []);
    const zero = play(0.8);
    run(1);
    for (let i = 0; i < 12; i += 1) {
      follows(param, points, zero + 0.15 + i * 0.05, 0.9 + JOIN_SEC, 0.949, 0.9);
    }
  });

  it('takes a new line while playing, without a step', () => {
    const { ride, param, play, run, setLine, now } = setUp();
    ride.setLine(points, 10, []);
    const zero = play(0);
    run(0.8);
    const changed = line([0.5, 0.6], [1.5, 0.1]);
    const at = now();
    setLine(changed);
    run(1.5);
    follows(param, changed, zero, at - zero + LEAD_SEC + JOIN_SEC + 0.001, 2);
    // Up to then, and for the moment that was as good as played, it went by the old one.
    follows(param, points, zero, 0, at - zero + LEAD_SEC);
  });

  it('leaves a line that did not change undisturbed', () => {
    const { ride, param, play, run, setLine } = setUp();
    ride.setLine(points, 10, []);
    play(0);
    run(0.8);
    const { count } = param;
    setLine(points.map((point) => ({ ...point })));
    expect(param.count).toBe(count);
  });

  it('changes its mind before the song has begun', () => {
    const { ride, param, play, run, setLine } = setUp();
    ride.setLine(points, 10, []);
    const zero = play(0);
    const changed = line([0, 1], [2, 0]);
    setLine(changed);
    run(2);
    follows(param, changed, zero, 0, 1.9);
  });

  it('takes over from the knob while playing, and gives it back', () => {
    const { ride, param, play, run, setLine, now } = setUp();
    const zero = play(0);
    run(0.7);
    expect(param.at(now())).toBe(0.25);
    const taken = now();
    setLine(points);
    expect(param.at(taken + LEAD_SEC)).toBeCloseTo(0.25);
    // The knob is not listened to meanwhile, but not forgotten.
    ride.setRest(1, now());
    run(0.5);
    follows(param, points, zero, taken - zero + LEAD_SEC + JOIN_SEC + 0.001, now() - zero);
    setLine(null);
    expect(param.at(now() + 0.05)).toBe(1);
    run(0.5);
    expect(param.at(now())).toBe(1);
  });

  it('goes to where the knob is, also when that is turned in the same moment', () => {
    const { ride, param, play, run, setLine, now } = setUp();
    ride.setLine(points, 10, []);
    play(0);
    run(0.8);
    setLine(null);
    ride.setRest(0.9, now() + 0.005);
    run(0.5);
    expect(param.at(now())).toBeCloseTo(0.81);
  });

  it('goes back to the knob after the song has stopped, once nothing is sounding', () => {
    const { ride, param, play, run, stop, now } = setUp();
    ride.setLine(points, 10, []);
    play(0);
    run(2.4);
    expect(param.at(now())).toBe(0);
    stop();
    expect(param.at(now() + STOP_HOLD_SEC - 0.001)).toBe(0);
    expect(param.at(now() + STOP_HOLD_SEC + JOIN_SEC)).toBe(0.25);
    ride.setRest(0.8, now());
    expect(param.at(now() + STOP_HOLD_SEC - 0.001)).toBe(0);
    expect(param.at(now() + 0.05)).toBeCloseTo(0.64);
  });

  it('starts again the moment it was stopped', () => {
    const { ride, param, play, run, stop } = setUp();
    ride.setLine(points, 10, []);
    play(0);
    run(1.1);
    stop();
    const zero = play(0.6);
    run(2);
    follows(param, points, zero, 0.6, 2.3, 0.6);
  });

  it('takes a new line in the moment between being told to start and starting', () => {
    const { ride, param, play, run, stop, setLine } = setUp();
    ride.setLine(points, 10, []);
    play(0);
    run(2.4);
    stop();
    const zero = play(0);
    const changed = line([0, 1], [2, 0]);
    setLine(changed);
    // What was sounding is still let die away first.
    expect(param.at(zero - 0.05 + STOP_HOLD_SEC - 0.001)).toBe(0);
    run(2);
    follows(param, changed, zero, 0, 1.9);
  });

  it('spends next to nothing on a level stretch', () => {
    const { ride, param, play, run } = setUp();
    ride.setLine(line([1, 0.3]), 10, []);
    play(0);
    run(60);
    expect(param.count).toBeLessThan(5);
    expect(param.at(40)).toBeCloseTo(0.09);
  });

  it('is laid down whole, from the first sample, for a clock that cannot be stopped', () => {
    const param = new Param(0.25);
    const ride = new Ride([param as unknown as AudioParam], (value) => [faderToGain(value)], 0.5);
    const transport = new Transport();
    ride.setLine(points, 0, []);
    transport.start(0, 0);
    ride.lay(transport.runs, 0, Infinity);
    expect(param.at(0)).toBeCloseTo(0.04, 9);
    follows(param, points, 0, 0, 3);
  });
});
