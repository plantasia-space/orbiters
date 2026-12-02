/**
 * @file src/room/useRoomLockdown.ts
 * @description The one signal tile/deck chrome reads to make convergence-breaking controls quietly
 * inert while in an active room.
 *
 * Non-owned cells already carry a full-cell pointer cover, so their chrome is unreachable. This hook
 * closes the owner-side gaps on YOUR OWN cell: the controls still unrouted in v1 (per-voice SYNC,
 * meter, and the pause affordance — loop and warp are routed now), where leaving them live-but-local
 * would silently diverge one client from the room. In a room they render disabled/dimmed and their
 * handlers no-op; the room is beat-locked by definition, so these settings are fixed for its life.
 *
 * Driven entirely from the room store — outside a room it always returns false, so every gated
 * control behaves exactly as before (zero effect on the solo / plain-multi paths).
 */
import { useSyncExternalStore } from 'react';
import { roomStore } from './roomStore';

/** True while this tab is in an active room (the lockdown signal); false everywhere else. */
export function useRoomLockdown(): boolean {
  return useSyncExternalStore(
    (onChange) => roomStore.subscribe(onChange),
    () => roomStore.isActive,
    () => false,
  );
}
