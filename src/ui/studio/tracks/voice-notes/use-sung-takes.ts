import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SungTake } from '@/state/tracks-types';
import { useTracks } from '@/state/tracks';

type Heard = SungTake | 'failed';

/**
 * What is sung in these takes, as soon as it has been listened to. `asked` is
 * what else it depends on: when that changes they are listened to afresh, and
 * the last of what was heard stays until then.
 */
export function useSungTakes(takeIds: readonly string[], asked: string) {
  const [heard, setHeard] = useState<ReadonlyMap<string, Heard>>(new Map());
  const [listening, setListening] = useState(true);
  const [round, setRound] = useState(0);
  const all = takeIds.join(' ');

  useEffect(() => {
    let wanted = true;
    setListening(true);
    const ids = all.split(' ').filter((id) => id !== '');
    void Promise.all(
      ids.map(async (id) => {
        const take = await useTracks.getState().sungNotes(id);
        if (wanted) setHeard((before) => new Map(before).set(id, take ?? 'failed'));
      }),
    ).then(() => {
      if (wanted) setListening(false);
    });
    return () => {
      wanted = false;
    };
  }, [all, asked, round]);

  const takes = useMemo(
    () =>
      new Map(
        [...heard].filter((each): each is [string, SungTake] => each[1] !== 'failed'),
      ) as ReadonlyMap<string, SungTake>,
    [heard],
  );
  return {
    takes,
    listening,
    failed: takeIds.some((id) => heard.get(id) === 'failed'),
    /** Listen again to what could not be. */
    again: useCallback(() => setRound((before) => before + 1), []),
  };
}
