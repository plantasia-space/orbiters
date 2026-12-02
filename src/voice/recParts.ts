/**
 * @file src/voice/recParts.ts
 * @description What REC and its surfaces read alike: an arm's identity, and the transport's beat as
 * the player hears it.
 */
import type { RecArm } from '../ui/react/engine/engineTypes';

/** An arm's identity: its kind, its dimension, and a sequencer's slot. */
export const armKey = (arm: RecArm): string => `${arm.kind}|${arm.dimensionId}|${'slotId' in arm ? arm.slotId : ''}`;

/** The transport's beats as heard: what the player hears is the output's latency behind the clock. */
export const heardBeats = (beats: number, time: { beatsPerSec: number; outputLatencySec?: number }): number =>
  beats - (time.outputLatencySec ?? 0) * time.beatsPerSec;

/** A note's velocity (0 … 1) as a written one (1 … 127). */
export const writtenVelocity = (velocity: number): number => Math.max(1, Math.min(127, Math.round(velocity * 127)));
