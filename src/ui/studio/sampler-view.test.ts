import { beforeEach, describe, expect, it } from 'vitest';
import { usePads } from '@/state/pads';
import { useStudio } from '@/state/studio';
import { PLAIN_PAD } from '@/studio/types';
import { sample, useSamplerView } from './sampler-view';

const pot = { ...PLAIN_PAD, takeId: 'a', name: 'Pot', startSec: 0, lengthSec: 1 };

describe('sampling from the pads', () => {
  beforeEach(() => {
    useSamplerView.setState({ sheet: null, fresh: null });
    useStudio.getState().selectPad(2);
    usePads.setState({
      recordingPad: null,
      samplePad: () => {
        usePads.setState({ recordingPad: 9 });
        return Promise.resolve();
      },
    });
  });

  it('shows the pad it goes to from the start, and offers to change it once it is there', async () => {
    await sample();
    expect(useStudio.getState()).toMatchObject({ bank: 1, selectedPad: 9 });
    expect(useSamplerView.getState().fresh).toBeNull();
    useStudio.getState().setPad(9, pot);
    expect(useSamplerView.getState().fresh).toBeNull();
    usePads.setState({ recordingPad: null });
    expect(useSamplerView.getState().fresh).toBe(9);
    useSamplerView.getState().show('pad');
    expect(useSamplerView.getState()).toMatchObject({ sheet: 'pad', fresh: null });
    useStudio.getState().setPad(9, null);
  });

  it('offers nothing when nothing was heard, and goes back to where it was', async () => {
    await sample();
    usePads.setState({ recordingPad: null });
    expect(useSamplerView.getState().fresh).toBeNull();
    expect(useStudio.getState()).toMatchObject({ bank: 0, selectedPad: 2 });
  });

  it('does not go back when something else was chosen in the meantime', async () => {
    await sample();
    useStudio.getState().selectPad(20);
    usePads.setState({ recordingPad: null });
    expect(useStudio.getState()).toMatchObject({ bank: 2, selectedPad: 20 });
  });

  it('stays where it is when it cannot begin', async () => {
    usePads.setState({ samplePad: () => Promise.resolve() });
    await sample();
    expect(useStudio.getState().selectedPad).toBe(2);
  });
});
