/**
 * @file src/ui/react/regions/bodyDimensions.tsx
 * @description A picked body's dimensions on the view rail, for the Studio's stage and for play
 * alike: the buttons, drawn as the World's are (tallies, I on top), and 1, 2, 3 picking that body's
 * dimension while the Moon or the Star is picked (the key's switch of the World's is taken).
 */
import { useEffect, useRef } from 'react';

import { DIMENSION_IDS, type BodyKey, type DimensionId } from '../../../rack/constants';
import { useEngineVoiceId } from '../engine/EngineContext';
import { DIMENSION_SELECT_EVENT, type DimensionSelectDetail } from '../../../input/bodySelect';
import { getT } from '../../../i18n/index';
import { TALLY } from './DimensionSelector';

/** A dimension's name on the rail, or its English default before the strings load. */
export const dimensionLabel = (id: DimensionId): string =>
  (getT()('studio.stage.dimension', { defaultValue: 'Dimension {{id}}', id }) as string) || `Dimension ${id}`;

export interface BodyDimensionButtonsProps {
  /** The dimensions switched on, in order. */
  on: readonly DimensionId[];
  picked: DimensionId;
  pick(id: DimensionId): void;
  label(id: DimensionId): string;
  /** Marks a dimension with a look of its own. */
  ownLook?(id: DimensionId): boolean;
  /** A button's MIDI-learn props, where it is a target (the World's). */
  midiProps?(id: DimensionId): Record<string, unknown>;
}

export function BodyDimensionButtons({ on, picked, pick, label, ownLook, midiProps }: BodyDimensionButtonsProps) {
  return (
    <div className="orbiters-react-ui__dimension-selector" data-ui-interactive data-ui-react-region="dimension-selector">
      {on.map((id) => {
        const Tally = TALLY[DIMENSION_IDS.indexOf(id)];
        return (
          <button
            key={id}
            type="button"
            {...midiProps?.(id)}
            className="orbiters-react-ui__dim-btn"
            data-active={id === picked || undefined}
            data-own-look={ownLook?.(id) || undefined}
            aria-pressed={id === picked}
            aria-label={label(id)}
            data-shortcut={`orbiters.play.dimension.${DIMENSION_IDS.indexOf(id) + 1}`}
            title={label(id)}
            onClick={() => pick(id)}
          >
            <Tally aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

/**
 * 1, 2, 3 with the Moon or the Star picked: that body's dimension, not the World's. `read` gives the
 * live pick (read when the key fires); a dimension switched off is not picked. A voice's stage takes
 * the key for its own voice only; with no voice id (a single Orbiter), for every voice.
 */
export function useBodyDimensionKeys(read: () => { body: BodyKey; on: readonly DimensionId[] }, pick: (id: DimensionId, body: BodyKey) => void) {
  const voiceId = useEngineVoiceId();
  const live = useRef({ read, pick });
  live.current = { read, pick };
  useEffect(() => {
    const onKey = (event: Event) => {
      const detail = (event as CustomEvent<DimensionSelectDetail>).detail;
      if (!detail || typeof detail.index !== 'number') return;
      // A key aimed at other voices is theirs.
      if (voiceId && detail.voiceIds?.length && !detail.voiceIds.includes(voiceId)) return;
      const { body, on } = live.current.read();
      if (body === 'world') return;
      detail.taken?.push(voiceId);
      const id = DIMENSION_IDS[detail.index];
      if (id && on.includes(id)) live.current.pick(id, body);
    };
    document.addEventListener(DIMENSION_SELECT_EVENT, onKey);
    return () => document.removeEventListener(DIMENSION_SELECT_EVENT, onKey);
  }, [voiceId]);
}
