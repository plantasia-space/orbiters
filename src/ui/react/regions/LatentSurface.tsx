/**
 * @file src/ui/react/regions/LatentSurface.tsx
 * @description The instrument's surface while a Latent Generator leads the chain, loop first: the loop
 * playing fills it, read like the editor a capture writes into (the design library's DrumLoop, a drum
 * sequencer's lanes; NoteLoop, a piano roll's notes). At its left, like a rail, the X / Y pad with Z
 * under it (XYZPad: Z is also the point's size). One row under them, in thumb reach: the model,
 * Variation, Length, Temperature, Density or Accent (a voices model: both), the Spots (kept and recalled as a sequencer's
 * patterns: the same numbered strip, Store then a pad or Ctrl + a pad, a tap goes back; latentSpots.ts).
 * Above the loop, its state (Idle: the module is off, as its power on the surfaces'
 * title row sets it, and the piano roll's clip plays). A voices model's loop is every voice, a lane each, each with its
 * menu of where it plays beside its name (Clock SPEC §10).
 * Narrower than the row of pad, loop and controls, the same regions
 * stack: the loop, then the pad and the row.
 *
 * It edits the slot's values like the other generators' surfaces (`useSlotWrite`). The loop is the
 * decoder's, as the voice's player reads it (`latentReading`). To piano roll is in its header, beside
 * its power, as every generator's (`toPianoRoll.ts`).
 */
import * as React from 'react';
import { SquareArrowDown, SquareX } from 'lucide-react';
import { Word } from './surfaceWord';
import {
  DrumLoop, MODULE_ACCENT, ModuleKnob, NoteLoop, XYZPad, patternPadLook, type LoopHit, type LoopNote, type ModulePanelControl,
} from 'plantasia.space-design/react/module-components';

import { useEngineModules, useEngineVoiceId } from '../engine/EngineContext';
import { useTransport } from '../engine/useSpectrum';
import { findParam, listParams, type LatentReading } from '../../../audio/modules/schema';
import { onLatentReadings } from '../../../audio/models/latentPlayer';
import { MODULE_CATALOG } from '../../../audio/modules/catalog';
import {
  DRUM_LANE_SHORT, LENGTHS, STATE_WORDS, STEPS, kindOf, latentOf, lengthName, modelTitle, playingStep, replacedNotice, resolveModel, signedPct, stepsOf, unitOf,
} from '../../../audio/modules/midi-effects/latentGenerator/v1/loop';
import { MODULE_MANIFEST as LATENT_GENERATOR_MANIFEST } from '../../../audio/modules/midi-effects/latentGenerator/v1/manifest';
import { readGeneratorTime } from './screenFeeds';
import { useGenerator, useSlotWrite } from './generatorSlot';
import { LatentModelMenu, VoiceRoute, useLatentVoices } from './LatentModelMenu';
import { stepsUiKey } from './stepsUi';
import { RateMenu } from './RateClock';
import { useClockSources } from './clockSources';
import { MOD_WORD, surfaceStore } from './surfaceShift';
import { LATENT_GENERATOR_ID, armSpotStore, clearSpot, pickSpot, spotAt, useLatentSpots } from './latentSpots';
import { slotIsOff } from '../../../audio/modules/power';

type Values = Record<string, number | string>;
type Write = (changes: Values, commit: boolean) => void;
const TRAIL = 8;
/** Under this width the regions stack (the pad, the loop and the row don't fit side by side). */
const STACK_BELOW = 640;
/** The pad's column: a rail beside the loop, never wider than this. */
const PAD_MAX = 240;
const GAP = 12;

/** The element's width, measured: the layout steps by the room it has, not by a breakpoint. */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = React.useRef<T>(null);
  const [width, setWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

const pct = (v: number) => `${Math.round(v)} %`;
const hint = (key: string) => findParam(LATENT_GENERATOR_MANIFEST, key)?.description;

export interface LatentSurfaceBodyProps {
  values: Values;
  write: Write;
  /** The decoder's reading; absent, the model is loading. */
  reading?: LatentReading;
  /** The step playing in the loop's Length, or −1. */
  step: number;
  /** A phone: the knobs a size smaller. */
  touch?: boolean;
  /** Idle: the module is powered off, so the piano roll's clip plays in its place. */
  idle: boolean;
  /** Rate, after Length: its drop-up (note values, then the dimensions it can follow), when the host has one. */
  rate?: React.ReactNode;
  /** The dimension it plays in: a voices model's routes are worked from it. */
  dimensionId?: string | null;
  /** Whose Spots these are (`stepsUiKey` of the slot): the screen's corner reads the same. */
  spotsKey: string;
}

/** The surface itself, from the slot's values and the step playing: the play tab's body and the harness's. */
export function LatentSurfaceBody({ values, write, reading, step, touch = false, spotsKey, idle, rate, dimensionId }: LatentSurfaceBodyProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const resolved = resolveModel(values);
  const model = resolved.entry;
  const notice = replacedNotice(values, resolved);
  const voices = reading?.voices;
  const routes = useLatentVoices(dimensionId);
  // The loop changes with what was decoded and the Length, never with the playhead.
  const { state, loop } = React.useMemo(() => latentOf(values, reading),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the values latentOf reads
    [values.length, reading]);
  const ready = state === 'ready';
  const x = unitOf(values.x);
  const y = unitOf(values.y);
  const z = unitOf(values.z);
  const kind = kindOf(values);
  const drums = loop ? loop.kind === 'drums' : kind === 'drums';
  const steps = stepsOf(values, reading?.steps ?? STEPS);

  // Where the point was: a short trail, kept while the surface is open.
  const [trail, setTrail] = React.useState<readonly (readonly [number, number])[]>([]);
  React.useEffect(() => setTrail((was) => {
    const last = was[was.length - 1];
    return last && last[0] === x && last[1] === y ? was : [...was, [x, y] as const].slice(-TRAIL);
  }), [x, y]);

  // The Spots, as a sequencer's patterns: a stored one goes back there; Store (or Ctrl) keeps where the point is.
  const spots = useLatentSpots(spotsKey);
  const here = { x: Math.round(x * 100), y: Math.round(y * 100), z: Math.round(z * 100) };
  const current = spotAt(spots.spots, here);
  const onSpot = (i: number) => {
    const go = pickSpot(spotsKey, i, here, surfaceStore());
    if (go) write({ ...go }, true);
  };

  const toPct = (v: number) => Math.round(v * 100);
  const pad = (
    <XYZPad
      x={x} y={y} z={z} trail={trail.slice(0, -1)} disabled={!ready}
      onChange={(nx, ny) => write({ x: toPct(nx), y: toPct(ny) }, false)}
      onCommit={(nx, ny) => write({ x: toPct(nx), y: toPct(ny) }, true)}
      onZChange={(nz) => write({ z: toPct(nz) }, false)}
      onZCommit={(nz) => write({ z: toPct(nz) }, true)}
    />
  );

  const hits: LoopHit[] = React.useMemo(() => (loop?.kind === 'drums' ? loop.hits.map(([s, lane, vel]) => ({ step: s, lane, vel })) : []), [loop]);
  const notes: LoopNote[] = React.useMemo(() => (loop?.kind === 'melody' ? loop.notes.map(([s, len, key]) => ({ step: s, len, key })) : []), [loop]);
  const playhead = ready && !idle && step >= 0 ? step : null;
  // A voices model: every voice, a lane each (its name and where it plays, then its loop), one playhead.
  const voiceLanes = voices?.length ? (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, height: '100%' }}>
      {voices.map((voice) => {
        const cutLoop = latentOf(values, { state: 'ready', loop: voice.loop, steps: reading?.steps }).loop;
        return (
          <div key={voice.id} style={{ display: 'flex', alignItems: 'stretch', gap: 8, flex: voice.kind === 'drums' ? '2 1 0' : '1 1 0', minHeight: 0, opacity: voice.to ? 1 : 0.4 }}>
            <span style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 2, width: touch ? 56 : 68, flex: 'none', fontSize: 11 }}>
              <span style={{ opacity: 0.7, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{voice.name}</span>
              <VoiceRoute voice={voice} voices={routes.voices} targets={routes.targets} onPick={(changes) => write(changes, true)} disabled={!ready} />
            </span>
            <div style={{ flex: '1 1 0', minWidth: 0 }}>
              {cutLoop?.kind === 'drums'
                ? <DrumLoop lanes={DRUM_LANE_SHORT} hits={cutLoop.hits.map(([s, lane, vel]) => ({ step: s, lane, vel }))} steps={steps} playhead={playhead} nameWidth={touch ? 36 : 44} />
                : <NoteLoop notes={cutLoop?.kind === 'melody' ? cutLoop.notes.map(([s, len, key]) => ({ step: s, len, key })) : []} steps={steps} playhead={playhead} />}
            </div>
          </div>
        );
      })}
    </div>
  ) : null;
  const loopView = (
    <div style={{ position: 'relative', flex: '1 1 0', minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11, opacity: 0.7, whiteSpace: 'nowrap' }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }} data-hint={notice ?? undefined}>
          {modelTitle(model, kind)}
          {notice && <span style={{ color: MODULE_ACCENT }}> · replaced</span>}
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: playhead !== null ? MODULE_ACCENT : undefined }}>{idle ? 'Idle · the piano roll plays' : ready ? (playhead !== null ? `Step ${playhead + 1} / ${steps}` : 'Stopped') : 'Silent'}</span>
        </span>
      </div>
      <div style={{ position: 'relative', flex: '1 1 0', minHeight: 0 }}>
        {voiceLanes ?? (drums ? <DrumLoop lanes={DRUM_LANE_SHORT} hits={hits} steps={steps} playhead={playhead} nameWidth={touch ? 44 : 56} /> : <NoteLoop notes={notes} steps={steps} playhead={playhead} />)}
        {!ready && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 15%', textAlign: 'center', fontSize: 13, background: 'color-mix(in oklab, var(--background) 70%, transparent)' }}>
            {STATE_WORDS[state]}
          </div>
        )}
      </div>
    </div>
  );

  const knob = (key: string, label: string, min: number, max: number, format: (v: number) => string, extra: Partial<ModulePanelControl> = {}) => {
    const control: ModulePanelControl = {
      id: key, label, hint: hint(key), value: Number(values[key]), min, max, step: 1, precision: 0, format,
      onValueChange: (v) => write({ [key]: Math.round(v) }, false), onValueCommit: (v) => write({ [key]: Math.round(v) }, true), ...extra,
    };
    return (
      <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, fontSize: 11 }}>
        <span style={{ opacity: 0.7 }}>{label}</span>
        <ModuleKnob control={control} size={touch ? 38 : 48} />
        <span style={{ fontFamily: 'var(--font-mono, monospace)' }}>{format(control.value)}</span>
      </span>
    );
  };
  const modelMenu = <LatentModelMenu values={values} onPick={(changes) => write(changes, true)} />;
  const knobs = (
    <>
      {knob('variation', 'Variation', 1, 16, (v) => String(Math.round(v)), { kind: 'stepped' })}
      {knob('length', 'Length', 0, LENGTHS.length - 1, (v) => lengthName(v, reading?.steps), { kind: 'stepped' })}
      {rate}
      {knob('temperature', 'Temperature', 0, 100, pct)}
      {(kind === 'voices' || drums) && knob('density', 'Density', -100, 100, (v) => signedPct(v / 100), { origin: 'center' })}
      {(kind === 'voices' || !drums) && knob('accent', 'Accent', 0, 100, pct)}
    </>
  );
  const spotPads = (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11, minWidth: 0, flex: touch ? '1 1 auto' : undefined }}>
      <span style={{ opacity: 0.7 }}>Spots</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
        <Word label="Store" icon={SquareArrowDown} on={spots.storing} rest={!ready} phone={touch}
          hint={spots.storing ? 'Tap a Spot to keep this place in it' : `Keep where the point is: Store, then a Spot · ${MOD_WORD} + a Spot keeps it there at once`}
          onPress={() => armSpotStore(spotsKey)} />
        <span className="orbiters-react-ui__steps-strip" data-phone={touch || undefined} role="group" aria-label="Spots">
          {spots.spots.map((spot, i) => (
            <button key={i} type="button" className={`orbiters-react-ui__steps-strip-cell${spots.storing ? ' animate-pulse' : ''}`} disabled={!ready}
              style={patternPadLook(current === i ? 'playing' : spot ? 'idle' : 'empty')} aria-pressed={current === i}
              aria-label={`Spot ${i + 1}${spot ? '' : ', empty'}`}
              data-hint={`${i + 1} · ${spot ? `X ${spot.x} % · Y ${spot.y} % · Z ${spot.z} %` : 'Empty'} · ${MOD_WORD} + click stores here`}
              onClick={() => onSpot(i)}>
              {i + 1}
            </button>
          ))}
        </span>
        <Word label="Clear" icon={SquareX} phone={touch} rest={!ready || spots.picked === null || !spots.spots[spots.picked]}
          hint="Empty the Spot picked last" onPress={() => clearSpot(spotsKey)} />
      </span>
    </span>
  );
  const line: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: GAP };
  const stacked = width > 0 && width < STACK_BELOW;
  // Stacked, in thumb reach: what plays (the model), its knobs, then the Spots.
  const row = stacked ? (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={line}>{modelMenu}</div>
      <div style={{ ...line, justifyContent: 'space-between' }}>{knobs}</div>
      <div style={line}>{spotPads}</div>
    </div>
  ) : (
    <div style={{ ...line, flexWrap: 'wrap', rowGap: 8 }}>{modelMenu}{knobs}{spotPads}</div>
  );

  const padSide = stacked ? Math.min(PAD_MAX, Math.max(160, width * 0.55)) : Math.min(PAD_MAX, Math.max(160, width * 0.24));
  return (
    <div ref={ref} data-surface="latent" style={{ display: 'flex', flexDirection: 'column', gap: GAP, height: '100%', minHeight: 0, boxSizing: 'border-box', padding: GAP }}>
      {stacked ? (
        <>
          <div style={{ display: 'flex', flex: '1 1 0', minHeight: 140 }}>{loopView}</div>
          <div style={{ alignSelf: 'center', width: padSide }}>{pad}</div>
        </>
      ) : (
        <div style={{ display: 'flex', gap: GAP, flex: '1 1 0', minHeight: 0 }}>
          <div style={{ width: padSide, flex: 'none' }}>{pad}</div>
          {loopView}
        </div>
      )}
      {row}
    </div>
  );
}

/** What the voice's Latent Generator plays in a dimension, re-read as any reading changes. */
function useLatentReading(dimensionId: string | undefined): LatentReading | undefined {
  const modules = useEngineModules();
  const read = React.useCallback(() => (dimensionId ? modules.latentReading(dimensionId) : null), [modules, dimensionId]);
  return React.useSyncExternalStore(onLatentReadings, read) ?? undefined;
}

/** The play tab: the focused dimension's Latent Generator, its values and the step the transport is on. */
export function LatentSurface({ slotId }: { slotId?: string | null }) {
  const generator = useGenerator(slotId);
  const write = useSlotWrite(generator);
  const modules = useEngineModules();
  const voice = useEngineVoiceId();
  const dimensionId = generator?.dimensionId;
  const ownId = generator?.slot.slotId;
  const readTime = React.useCallback(() => readGeneratorTime(modules, dimensionId, voice, ownId), [modules, dimensionId, voice, ownId]);
  const reading = useTransport(dimensionId ? readTime : null);
  const latent = useLatentReading(dimensionId);
  // The other dimensions its Rate can follow.
  const sources = useClockSources(dimensionId ?? null);
  // Only a Latent Generator's (a forced `?surface=latent` tab may find another generator first).
  if (!generator || generator.slot.moduleId !== LATENT_GENERATOR_ID) return null;
  const definition = MODULE_CATALOG.get(generator.slot.moduleId);
  const spotsKey = stepsUiKey(voice, dimensionId, generator.slot.slotId);
  const values: Values = {
    ...(definition ? Object.fromEntries(listParams(definition.manifest).map(({ param }) => [param.key, param.default as number | string])) : {}),
    ...(generator.slot.params as Values | undefined),
  };
  return (
    <LatentSurfaceBody values={values} write={write} spotsKey={spotsKey} dimensionId={dimensionId} reading={latent}
      step={playingStep(reading ?? undefined, values, latent?.state === 'ready' ? latent.loop : undefined, latent?.steps, latent?.grid)}
      idle={slotIsOff(generator.slot)}
      rate={(
        <span className="orbiters-react-ui__latent-cell">
          <span className="orbiters-react-ui__latent-cell-label">Rate</span>
          <RateMenu rate={Math.round(Number(values.rate))} clock={values.clock} sources={sources} onPick={(changes) => write(changes, true)}
            hint="How long a step of the loop is: 1/16 as made, 1/8 at half speed." hits="each hit plays the loop's next note" />
        </span>
      )} />
  );
}
