/**
 * NumericKeyboardProvider + useNumericKeyboard — now a THIN ADAPTER over the shared
 * design-lib keypad (the presentation + a generic provider were promoted into
 * `plantasia.space-design`, so orbiters and entangled-worlds render the SAME keypad — one source of
 * truth). This module keeps only the orbiters-specific glue the lib provider deliberately does NOT
 * own: the grid-tied duration presets (resolved from the engine's track tempo), the sources the
 * value and the glide can come from (the musical lengths and the world's bodies, converted into each
 * target's unit: see `src/sync/keypadSources.ts`), and the per-voice themed portal container. All are
 * injected into each `open()` request; a call site only says its parameter's `unit`.
 */
import { useMemo, type ReactNode } from 'react';
import {
  NumericKeyboardProvider as LibNumericKeyboardProvider,
  useNumericKeyboard as useLibNumericKeyboard,
  type NumericKeyboardRequest as LibNumericKeyboardRequest,
  type NumericSubmitDetail,
  type DurationGridPreset,
  MAX_GLIDE_S,
} from 'plantasia.space-design/react';
import { usePortalContainer } from '../PortalContainerProvider';
import { useEngineLfoOptional, useEngineWaveformDataOptional } from '../engine/EngineContext';
import type { EngineLfo } from '../engine/engineTypes';
import { LOOP_SIZES } from '../regions/useLoopControls';
import { RATE_IN_CATALOG, isPlanet } from '../../../input/lfoBankModel';
import { valueSources, glideBodySources, type BodyRate } from '../../../sync/keypadSources';
import { getT } from '../../../i18n/index';

export type { NumericSubmitDetail };

/** Resolve the SAME loop-size preset vocabulary (`LOOP_SIZES`) to ms — reuses
 *  the loop-preset interface's logic rather than inventing a second timing-preset vocabulary,
 *  INCLUDING its BPM source (`getTrackBpm()`, the track's native tempo — the same one
 *  `useLoopControls.ts`'s `beatSec()` reads), so the same preset label means the same real
 *  duration in both surfaces. */
function computeGridPresets(msPerBeat: number): DurationGridPreset[] {
  return LOOP_SIZES.map(({ beats, label }) => ({ label, ms: beats * msPerBeat }));
}

/** The world's bodies (the loaded world and its star), as the LFO bank reads them; none off-engine. */
function bodiesOf(lfo: EngineLfo | null, t: (key: string) => string): BodyRate[] {
  if (!lfo) return [];
  const rates = lfo.bodyRates();
  return RATE_IN_CATALOG.flatMap((s) => {
    const hz = isPlanet(s.key) ? rates[s.key] : undefined;
    return typeof hz === 'number' && hz > 0 ? [{ id: s.key, label: t(s.i18nKey), icon: s.libIcon, hz }] : [];
  });
}

/** The orbiters-facing request: the lib request minus what this adapter injects, plus the parameter's
 *  `unit` (e.g. 'BPM', 'ms', 'Hz'), which decides the value's sources; a unit without any (dB, °) or
 *  none at all = digits only. */
export type NumericKeyboardRequest = Omit<
  LibNumericKeyboardRequest,
  'gridPresets' | 'container' | 'labels' | 'valueSources' | 'glideSources'
> & { unit?: string | null };

export interface NumericKeyboardApi {
  open: (request: NumericKeyboardRequest) => void;
}

/** Mount ONE shared keypad for the React shell — the design-lib provider renders the single Dialog +
 *  keypad instance and remembers the last ramp duration across opens. The shell's themed portal
 *  scope is passed as the provider-level DEFAULT container, so controls that open the keypad
 *  internally (the lib's pre-wired value slider in the edit rows) land in the orbiter-themed scope
 *  too; the per-open injection below still overrides it with a per-voice scope where one applies. */
export function NumericKeyboardProvider({ children }: { children: ReactNode }) {
  const portalContainer = usePortalContainer();
  return (
    <LibNumericKeyboardProvider container={portalContainer ?? undefined}>
      {children}
    </LibNumericKeyboardProvider>
  );
}

/** Open the shared keypad, injecting the orbiters-specific grid presets + per-voice portal container.
 *  Snapshotted at OPEN (same convention `useParameter`'s `captureBinding` uses): the track's native
 *  tempo essentially never changes while the keypad is open, and the container is this voice's scope. */
export function useNumericKeyboard(): NumericKeyboardApi {
  const lib = useLibNumericKeyboard();
  // Nullable so a control rendered outside <EngineProvider> still gets a keypad (just no grid
  // presets or sources) rather than throwing — preserving the original no-throw contract.
  const waveform = useEngineWaveformDataOptional();
  const lfo = useEngineLfoOptional();
  // Portal the keypad into THIS voice's orbiter-themed container so its numerals/surface read the
  // orbiter theme, not the host page's (the feed realm's root/user theme).
  const portalContainer = usePortalContainer();
  return useMemo<NumericKeyboardApi>(
    () => ({
      open: ({ unit, ...req }) => {
        const t = getT();
        const bpm = waveform?.getTrackBpm();
        // No track tempo yet = no musical lengths, anywhere.
        const msPerBeat = typeof bpm === 'number' && bpm > 0 ? 60000 / bpm : null;
        const bodies = bodiesOf(lfo, t);
        const musical = { label: t('keypad.musical'), icon: 'track-music' };
        lib.open({
          ...req,
          container: portalContainer ?? undefined,
          gridPresets: req.interpolate && msPerBeat != null ? computeGridPresets(msPerBeat) : undefined,
          valueSources: valueSources({
            unit, bodies, lengths: LOOP_SIZES, msPerBeat, musical,
            tap: { label: t('keypad.tap'), icon: 'time' },
            min: req.min ?? undefined, max: req.max ?? undefined,
          }),
          glideSources: req.interpolate ? glideBodySources(bodies, MAX_GLIDE_S * 1000) : undefined,
          labels: {
            musical: musical.label,
            length: t('keypad.length'),
            valueSource: t('keypad.valueSource'),
            glideSource: t('keypad.glideSource'),
            overridden: t('keypad.overridden'),
          },
        });
      },
    }),
    [lib, waveform, lfo, portalContainer],
  );
}
