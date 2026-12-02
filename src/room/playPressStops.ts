/**
 * @file src/room/playPressStops.ts
 * @description What a play press does in a room, one rule for the header button, the Space key and a
 * mapped Play: a start routes through the room (quantized), but a pause is unrouted and would stop
 * only this client, a silent divergence from the peers. So while the voice plays in a room the press
 * is the routed, beat-quantized stop (the same synced stop the Stop control publishes).
 */
import { roomStore } from './roomStore';

/** Whether a play press stops (routed) rather than pauses locally: in a room, while playing. */
export const playPressStops = (state: string | undefined): boolean => roomStore.isActive && state === 'playing';
