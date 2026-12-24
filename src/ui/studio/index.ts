/**
 * ui/studio: the controls of the Studio, where beats are made. Presentational:
 * props in, callbacks out; the layout connects them to the stores.
 *
 * Today: the bank of eight pads that is shown, the eight loops to hand, the
 * layer keys, one pad's step keys, the transport (play, record, tempo, swing, reset), the
 * song sheet and the kit picker. In the Studio the four colours mean the four drum families
 * (`familyStyle`). For a desk-sized screen there is also the grid of the
 * whole beat, the song as a strip and the workstation that arranges them, and
 * for a computer keyboard the key map (`keys.ts`) and its listener.
 *
 * The sampler: banks, the Sample key and the sheet about a pad's sound connect
 * to the stores themselves. What of it is on screen is in `sampler-view.ts`.
 */
export * from './BeatGrid';
export * from './KitPicker';
export * from './LayerStrip';
export * from './LoopPicture';
export * from './LoopSlots';
export * from './PadGrid';
export * from './StepRow';
export * from './TransportBar';
export * from './Workstation';
