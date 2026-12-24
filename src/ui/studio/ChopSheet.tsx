import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { listenForHits } from '@/analysis/hits';
import { PAD_COUNT } from '@/engine/sampler/types';
import { hearSound, stopHearing } from '@/state/hear-sound';
import { usePads } from '@/state/pads';
import { useStudio } from '@/state/studio';
import { padDesk, useTracks } from '@/state/tracks';
import { chop, evenCuts } from '@/studio/chop';
import type { OwnPad } from '@/studio/types';
import {
  addCut,
  choicesOfHits,
  loudAfter,
  moveCut,
  namesOnPads,
  nearestCut,
  removeCut,
  rowFor,
  withFewerParts,
} from './chop-view';
import styles from './ChopSheet.module.css';
import { Opened } from './Opened';
import { placeName } from './pad-names';
import { PadChoice } from './PadChoice';
import { useSamplerView } from './sampler-view';
import { Cap, Segments, WordButton } from './tracks/controls';
import sheet from './tracks/sheets.module.css';
import { Slide } from './tracks/Slide';
import { ZoomCaps } from './tracks/ToolRow';
import { WavePicture } from './WavePicture';

type Way = 'hits' | 'even';
type Chosen = { readonly what: 'part' | 'cut'; readonly index: number };

const WAYS: readonly { value: Way; name: string }[] = [
  { value: 'hits', name: 'At the hits' },
  { value: 'even', name: 'Even' },
];
const EVEN = [2, 4, 8, 16].map((parts) => ({ value: parts, name: String(parts) }));
const PLAIN_EVEN = 8;
const MOST_ZOOM = 4;
const STEP_SEC = 0.01;
const KEYS: Readonly<Record<string, number>> = {
  ArrowLeft: -STEP_SEC,
  ArrowDown: -STEP_SEC,
  ArrowRight: STEP_SEC,
  ArrowUp: STEP_SEC,
  PageDown: -10 * STEP_SEC,
  PageUp: 10 * STEP_SEC,
};

const sayParts = (count: number): string => `${count} ${count === 1 ? 'part' : 'parts'}`;
const saySec = (sec: number): string => `${sec.toFixed(2)} s`;

interface ChopPadProps {
  pad: number;
  /** The sound to cut up: the stretch of its recording that the pad plays. */
  own: OwnPad;
  onDone: () => void;
}

/** A sound cut into parts, each for a pad of its own: at the hits in it, or evenly, and then by hand. */
export function ChopPad({ pad, own, onDone }: ChopPadProps) {
  const peaks = useTracks((state) => state.peaks.get(own.takeId) ?? null);
  const start = own.startSec;
  const end = start + own.lengthSec;
  /** The cuts at the hits by how many parts they make. Null while it is being listened to. */
  const [choices, setChoices] = useState<readonly (readonly number[])[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [way, setWay] = useState<Way>('hits');
  const [choice, setChoice] = useState(0);
  /** Each way keeps its own, with what was done to them by hand, while the other is looked at. */
  const [made, setMade] = useState<Readonly<Record<Way, readonly number[]>>>({
    hits: [start, end],
    even: evenCuts(start, end, PLAIN_EVEN),
  });
  const cuts = made[way];
  const count = cuts.length - 1;
  const setCuts = (next: readonly number[]) => setMade((all) => ({ ...all, [way]: next }));
  const [chosen, setChosen] = useState<Chosen | null>(null);

  useEffect(() => {
    let wanted = true;
    // After the sheet is on screen: a long sound takes a moment to listen to.
    const listen = async () => {
      const desk = padDesk();
      const there = await desk.loadAudio(own.takeId);
      const audio = there ? desk.audioOf(own.takeId) : null;
      await new Promise((resolve) => setTimeout(resolve, 60));
      if (!wanted) return;
      if (!audio) {
        setFailed(true);
        return;
      }
      const [from, to] = [start, end].map((sec) => Math.round(sec * audio.sampleRate));
      const hits = listenForHits(
        audio.channels.map((samples) => samples.subarray(from, to)),
        audio.sampleRate,
      );
      const found = withFewerParts(choicesOfHits(hits, start, end), (sec) =>
        loudAfter(audio.channels, audio.sampleRate, sec),
      );
      const likely = choicesOfHits(() => hits(0.5), start, end)[0]!;
      const first = Math.max(
        0,
        found.findIndex((each) => each.length === likely.length),
      );
      setChoices(found);
      setChoice(first);
      // One long sound has no hits to be cut at.
      if (found.length === 1 && found[0]!.length <= 2) setWay('even');
      setMade((all) => ({ ...all, hits: found[first]! }));
    };
    void listen();
    return () => {
      wanted = false;
      stopHearing();
    };
  }, [own.takeId, start, end]);

  const recut = (next: readonly number[]) => {
    stopHearing();
    setChosen(null);
    setCuts(next);
  };

  if (failed || !peaks) {
    return (
      <p className={sheet.note} role="status">
        This recording cannot be read from this device, so there is nothing to cut.
      </p>
    );
  }
  return (
    <>
      <div className={styles.how}>
        <Segments
          label="Where to cut"
          options={WAYS}
          value={way}
          enabled={choices !== null}
          onChange={(next) => {
            stopHearing();
            setChosen(null);
            setWay(next);
          }}
        />
        <div className={styles.many}>
          {choices === null ? (
            <p className={sheet.note} role="status">
              Listening for the hits…
            </p>
          ) : way === 'even' ? (
            <Segments
              label="How many parts"
              options={EVEN}
              // With a cut taken out it is none of these.
              value={count}
              onChange={(parts) => recut(evenCuts(start, end, parts))}
            />
          ) : (
            choices.length > 1 && (
              <Slide
                label="How many"
                name="How many parts"
                value={choice}
                min={0}
                max={choices.length - 1}
                step={1}
                // By hand there can be more or fewer than were found.
                say={(index) =>
                  sayParts(index === choice ? count : (choices[index]?.length ?? 1) - 1)
                }
                onChange={(index) => {
                  setChoice(index);
                  recut(choices[index]!);
                }}
              />
            )
          )}
          {choices?.length === 1 && way === 'hits' && (
            <p className={sheet.note}>
              {choices[0]!.length > 2
                ? 'Two sounds were heard in it.'
                : 'No hits were heard in it.'}
            </p>
          )}
        </div>
      </div>
      <Cuts
        own={own}
        cuts={cuts}
        chosen={chosen}
        busy={choices === null}
        onCuts={setCuts}
        onChoose={setChosen}
      />
      {own.reverse && (
        <p className={sheet.note}>
          It plays backwards, and so do its parts. The first one is on the right.
        </p>
      )}
      <Pads pad={pad} own={own} cuts={cuts} ready={choices !== null} onDone={onDone} />
    </>
  );
}

interface CutsProps {
  own: OwnPad;
  cuts: readonly number[];
  chosen: Chosen | null;
  busy: boolean;
  onCuts: (cuts: readonly number[]) => void;
  onChoose: (chosen: Chosen | null) => void;
}

/**
 * The wave with its cuts. A tap on a part plays it. The cuts are taken hold of
 * under the wave, where a finger finds the nearest one: they may lie closer
 * together than a finger is wide.
 */
function Cuts({ own, cuts, chosen, busy, onCuts, onChoose }: CutsProps) {
  const peaks = useTracks((state) => state.peaks.get(own.takeId) ?? null);
  const start = own.startSec;
  const end = start + own.lengthSec;
  const [zoom, setZoom] = useState(1);
  const [heard, setHeard] = useState<number | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const grips = useRef<(HTMLDivElement | null)[]>([]);
  const drag = useRef<{ pointerId: number; index: number; fromX: number; at: number } | null>(null);
  /** What was in the middle, to be there again when it is seen closer. */
  const middle = useRef<number | null>(null);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element || middle.current === null) return;
    element.scrollLeft = middle.current * element.scrollWidth - element.clientWidth / 2;
    middle.current = null;
  }, [zoom]);

  /** Which part it is of what is heard, and so on the pads: backwards the last one comes first. */
  const orderOf = (index: number): number => (own.reverse ? cuts.length - 2 - index : index);

  const place = (sec: number): string => `${((sec - start) / own.lengthSec) * 100}%`;

  const hear = (index: number, from: readonly number[] = cuts) => {
    const audio = padDesk().audioOf(own.takeId);
    // As loud against each other as they will be on their pads.
    const part = chop(own, from, 1, audio)[orderOf(index)];
    if (part && hearSound(part, () => setHeard((now) => (now === index ? null : now)))) {
      useStudio.getState().stop();
      setHeard(index);
    }
  };

  const move = (index: number, toSec: number): readonly number[] => {
    const next = moveCut(cuts, index, toSec, start, end);
    onCuts(next);
    return next;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const box = strip.current?.getBoundingClientRect();
    if (!box || busy || drag.current || event.button !== 0) return;
    // The focus goes to the cut that is meant, and not to what lies under the finger.
    event.preventDefault();
    const sec = start + ((event.clientX - box.left) / box.width) * own.lengthSec;
    const index = nearestCut(cuts, sec);
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, index, fromX: event.clientX, at: cuts[index]! };
    onChoose({ what: 'cut', index });
    grips.current[index]?.focus({ preventScroll: true });
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    const width = strip.current?.clientWidth;
    if (!held || !width || held.pointerId !== event.pointerId) return;
    move(held.index, held.at + ((event.clientX - held.fromX) / width) * own.lengthSec);
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (held?.pointerId !== event.pointerId) return;
    drag.current = null;
    // What begins there now is what the cut was moved for.
    if (event.type === 'pointerup' && cuts[held.index] !== held.at) {
      hear(Math.min(held.index, cuts.length - 2));
    }
  };

  const remove = (index: number) => {
    const next = removeCut(cuts, index);
    if (next === cuts) return;
    stopHearing();
    onCuts(next);
    onChoose(null);
  };

  const onKeyDown = (index: number, event: KeyboardEvent) => {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      remove(index);
      return;
    }
    const by = KEYS[event.key];
    if (by === undefined) return;
    event.preventDefault();
    move(index, cuts[index]! + by * (event.shiftKey ? 10 : 1));
  };

  if (!peaks) return null;
  const isCut = chosen?.what === 'cut';
  const about =
    chosen === null
      ? 'Tap a part to hear it.'
      : isCut
        ? `Cut at ${saySec((cuts[chosen.index] ?? start) - start)}`
        : `Part ${orderOf(chosen.index) + 1} · ${saySec((cuts[chosen.index + 1] ?? end) - (cuts[chosen.index] ?? start))}`;
  return (
    <div className={styles.cuts} data-busy={busy}>
      <div className={styles.frame} ref={frame}>
        <div className={styles.inner} style={{ width: `${zoom * 100}%` }}>
          <div className={styles.wave} role="group" aria-label="Parts">
            <WavePicture peaks={peaks} fromSec={start} toSec={end} />
            <span className={styles.out} style={{ left: 0, width: place(cuts[0] ?? start) }} />
            <span
              className={styles.out}
              style={{ left: place(cuts[cuts.length - 1] ?? end), right: 0 }}
            />
            {cuts.slice(0, -1).map((from, index) => (
              <button
                key={index}
                type="button"
                className={styles.part}
                style={{ left: place(from), right: `calc(100% - ${place(cuts[index + 1]!)})` }}
                data-heard={heard === index}
                aria-pressed={chosen?.what === 'part' && chosen.index === index}
                aria-label={`Part ${orderOf(index) + 1}, ${saySec(cuts[index + 1]! - from)}`}
                onClick={() => {
                  if (busy) return;
                  onChoose({ what: 'part', index });
                  hear(index);
                }}
              />
            ))}
          </div>
          <div
            ref={strip}
            className={styles.strip}
            role="group"
            aria-label="Cuts"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onLostPointerCapture={onPointerEnd}
          >
            {cuts.map((at, index) => (
              <div
                key={index}
                ref={(element) => {
                  grips.current[index] = element;
                }}
                className={styles.grip}
                style={{ left: place(at) }}
                role="slider"
                tabIndex={0}
                aria-label={`Cut ${index + 1}`}
                aria-valuemin={0}
                aria-valuemax={Number(own.lengthSec.toFixed(2))}
                aria-valuenow={Number((at - start).toFixed(2))}
                aria-valuetext={saySec(at - start)}
                data-chosen={isCut && chosen.index === index}
                onFocus={() => {
                  if (!isCut || chosen.index !== index) onChoose({ what: 'cut', index });
                }}
                onKeyDown={(event) => onKeyDown(index, event)}
              />
            ))}
          </div>
        </div>
      </div>
      <div className={styles.line}>
        <span className={styles.about} role="status">
          {about}
        </span>
        <Cap
          icon="split"
          label="Cut this part in two"
          enabled={chosen?.what === 'part' && addCut(cuts, chosen.index) !== cuts}
          onPress={() => {
            stopHearing();
            const next = addCut(cuts, chosen!.index);
            onCuts(next);
            onChoose({ what: 'cut', index: chosen!.index + 1 });
          }}
        />
        <Cap
          icon="bin"
          label="Take this cut out"
          enabled={isCut && cuts.length > 2}
          onPress={() => remove(chosen!.index)}
        />
        <ZoomCaps
          onZoom={(direction) => {
            const element = frame.current;
            if (element) {
              middle.current = (element.scrollLeft + element.clientWidth / 2) / element.scrollWidth;
            }
            setZoom((now) => Math.min(MOST_ZOOM, Math.max(1, direction === 1 ? now * 2 : now / 2)));
          }}
        />
      </div>
    </div>
  );
}

interface PadsProps {
  /** Where the sound that is cut up is now. */
  pad: number;
  own: OwnPad;
  cuts: readonly number[];
  ready: boolean;
  onDone: () => void;
}

/** Which pads the parts take, and putting them there. */
function Pads({ pad, own, cuts, ready, onDone }: PadsProps) {
  const chopToPads = usePads((state) => state.chopToPads);
  const busy = usePads((state) => state.busyPad !== null);
  const pads = useStudio((state) => state.project.pads);
  const bank = useStudio((state) => state.bank);
  const [picked, setPicked] = useState<number | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [asking, setAsking] = useState(false);
  const count = cuts.length - 1;
  const first = useMemo(
    () => (picked === null ? rowFor(pads, bank, count, pad) : Math.min(picked, PAD_COUNT - count)),
    [picked, pads, bank, count, pad],
  );
  const inTheWay = namesOnPads(pads, first, count);

  const put = async () => {
    setAsking(false);
    stopHearing();
    const before = useStudio.getState().project.pads;
    await chopToPads(own, cuts, first);
    // Otherwise it has been said why not.
    if (useStudio.getState().project.pads === before) return;
    onDone();
    useSamplerView.setState({ fresh: first });
  };

  return (
    <div className={styles.pads}>
      <div className={styles.goes}>
        <span>
          <span className={sheet.label}>Goes on</span>
          <span className={styles.where}>{placeName(first, count)}</span>
        </span>
        <WordButton aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
          Other pads
        </WordButton>
      </div>
      {choosing && (
        <Opened>
          <PadChoice
            label="First pad"
            chosen={first}
            count={count}
            onChoose={(next) => {
              setPicked(next);
              setAsking(false);
            }}
          />
        </Opened>
      )}
      {asking && inTheWay.length > 0 ? (
        <div className={sheet.ask} role="alertdialog" aria-label="Replace what is on these pads?">
          <p>
            {inTheWay.length === 1
              ? `${listNames(inTheWay)} is on one of these pads. Undo brings it back.`
              : `${listNames(inTheWay)} are on these pads. Undo brings them back.`}
          </p>
          <div className={sheet.line}>
            <WordButton autoFocus onClick={() => setAsking(false)}>
              {inTheWay.length === 1 ? 'Leave it' : 'Leave them'}
            </WordButton>
            <WordButton strong onClick={() => void put()}>
              {inTheWay.length === 1 ? 'Replace it' : 'Replace them'}
            </WordButton>
          </div>
        </div>
      ) : (
        <div className={styles.put}>
          <WordButton
            strong
            enabled={ready && !busy}
            onClick={() => {
              if (inTheWay.length > 0) setAsking(true);
              else void put();
            }}
          >
            {`Put ${sayParts(count)} on the pads`}
          </WordButton>
        </div>
      )}
    </div>
  );
}

/** "“Pot” and “Door”", "“Pot”, “Door” and 3 more". */
function listNames(names: readonly string[]): string {
  const quoted = names.map((name) => `“${name}”`);
  if (quoted.length <= 2) return quoted.join(' and ');
  return `${quoted.slice(0, 2).join(', ')} and ${quoted.length - 2} more`;
}
