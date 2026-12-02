/**
 * @file src/ui/react/regions/studioPlay.ts
 * @description The header's key, tempo and launch grid in a Studio: what the Orbiter plays in, the
 * values its author sets (`StageSlots.setPlay`), and what of them the audio leads (its tempo and key:
 * its listener's, then its owner's track settings, then its analysis). Null in play, where the
 * header plays them for the session.
 */
import { useEffect, useState } from 'react';
import { useEngineDeck } from '../engine/EngineContext';
import type { DeckReadout } from '../engine/engineTypes';
import { useStageSlots, type StageSlots } from './stageSlots';

type Lead = Pick<DeckReadout, 'orbiterPlay' | 'audioTonality' | 'audioTempo'>;

export interface StudioPlay extends Lead {
  set: NonNullable<StageSlots['setPlay']>;
}

export function useStudioPlay(): StudioPlay | null {
  const set = useStageSlots()?.setPlay;
  const deck = useEngineDeck();
  const [lead, setLead] = useState<Lead | null>(null);
  useEffect(() => {
    if (!set) return undefined;
    const read = () => {
      const { orbiterPlay, audioTonality, audioTempo } = deck.read();
      setLead((was) => (was && was.orbiterPlay === orbiterPlay && was.audioTonality === audioTonality && was.audioTempo === audioTempo
        ? was
        : { orbiterPlay, audioTonality, audioTempo }));
    };
    read();
    return deck.subscribe(read);
  }, [deck, set]);
  return set && lead ? { ...lead, set } : null;
}

