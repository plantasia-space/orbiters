// Rack description — the stored record every runtime compiles from (the look, and per dimension a sound
// rack and a visual rack). Pure: this folder imports nothing outside itself (see constants.ts).

export * from './constants';
export type * from './types';
export { normalizeRack, normalizePlay } from './normalize';
export * from './clipSet';
export { DRUM_SEQUENCER_ID, normalizeDrumPattern, MAX_DRUM_HITS, restingDrumParams } from './drumPattern';
export { drumPatternOf, normalizeSlotPattern, restingBody, restingSlotParams, restingRack } from './slotPattern';
export * from './stepPatterns';
export {
  validateRack, RACK_ERRORS, type ResolveDomain, type ResolveKind, type ResolveNotes, type ResolvePlays, type SlotNotes,
  type ValidateRackOptions,
} from './validate';
export {
  listClaims,
  findAxisClaim,
  findDoubleClaims,
  listToggleClaims,
  findToggleClaim,
  findDoubleToggleClaims,
  findCrossClaims,
  findDoubleTransportClaims,
  type AxisClaim,
  type DoubleClaim,
  type ToggleClaim,
  type DoubleToggleClaim,
  type CrossClaim,
  type DoubleTransportClaim,
} from './claims';
export { mappingsAfterRackEdit, type IsLiveParam } from './mappings';
export { arrangePanels, panelPlaces, panelSlots, panelsFull, panelsOnCount } from './panels';
export {
  TARGET_KINDS,
  claimKeyOf,
  decodeTarget,
  dimensionSlots,
  ownerSlotOf,
  resolveAxisTarget,
  starFixedTarget,
  targetKindOf,
  type AxisTarget,
  type MappedSlot,
  type NamedTarget,
  type TargetKind,
  type TargetRef,
} from './targets';
export * from './look';
