/**
 * controllers: ways to drive the engine other than the on-screen controls.
 *
 * Today: MIDI keyboards for the Piano room (midi.ts reads the messages,
 * midi-input.ts listens to the devices). The rooms' computer-keyboard maps
 * live beside their screens (ui/deck/keys.ts, ui/studio/keys.ts,
 * ui/piano/keys.ts).
 *
 * Milestone 6: MIDI DJ controllers, MIDI learn, and mapping files
 * (controllers/mappings/*.json) for common devices.
 *
 * A controller turns a hardware event into the same command the UI would
 * send, after checking the deck's capabilities.
 */
export * from './midi';
export * from './midi-input';
