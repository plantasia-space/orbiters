/**
 * @file src/ui/react/studio/release/releasePrograms.ts
 * @description What a release asks the platform to compile: each World dimension's note head, by
 * shape, and the fingerprint of the recipes file this build publishes. The platform compiles them
 * once, so play mode downloads finished programs instead of compiling in a listener's page.
 *
 * The shape is the one the voice composes from the same rack (`headShape`), so the keys the
 * platform files the programs under are the keys play mode asks for.
 */
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { headShape } from '../../../../audio/modules/engines/faust/noteHeads';
import { SOURCES_FINGERPRINT } from '../../../../audio/modules/engines/faust/generated/sources-fingerprint.js';
import type { VoiceSlot } from 'entangled-worlds-orbiters-shared/faust';
import { runningParams } from '../rack/rackVoice';
import { bodyOf, type Rack } from '../rack/stageRack';

export interface ReleaseProgramsRequest {
  /** The recipes file of this build (`faust/sources-<fingerprint>.json`). */
  fingerprint: string;
  /** By World dimension id: its note modules in rack order, then its instrument. */
  heads: Record<string, VoiceSlot[]>;
}

/** The request for this rack, or null when no dimension that is on plays notes. */
export function releaseProgramsRequest(rack: Rack | null | undefined): ReleaseProgramsRequest | null {
  const heads: Record<string, VoiceSlot[]> = {};
  for (const dimension of bodyOf(rack, 'world')?.dimensions ?? []) {
    if (!dimension.enabled) continue;
    const slots = dimension.sound.rack.map((slot) => ({ slotId: slot.slotId, moduleId: slot.moduleId, params: runningParams(slot) }));
    const shape = headShape(slots, (moduleId) => MODULE_CATALOG.get(moduleId));
    if (shape) heads[dimension.id] = shape;
  }
  return Object.keys(heads).length ? { fingerprint: SOURCES_FINGERPRINT, heads } : null;
}
