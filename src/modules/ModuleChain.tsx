import { useMemo, useState, useSyncExternalStore } from 'react';
import { DRAWER_STOPS, DrumSequencerModule, ModulePanel } from 'plantasia.space-design/react/module-components';
import { createPanelMemo, modulePanelProps, moduleScreenProps, withGroupReadings } from '../audio/modules/panel';
import { laneShares, laneContexts } from '../audio/modules/laneBudget';
import { instrumentHeld, instrumentLoad, onInstrumentLoads } from '../audio/samples/instrumentLoads';
import { useEffect } from 'react';
import { useNoteChains, useSourceScreenFeeds, type ScreenSource } from '../ui/react/regions/screenFeeds';
import { KitModuleBody } from '../ui/react/studio/sound/KitModuleBody';
import { StepPatternsTile } from '../ui/react/studio/sound/StepPatternsTile';
import { useSourceDrumsEditor, type DrumsSource } from '../ui/react/regions/DrumsSurface';
import { drumPatternOf } from '../rack/slotPattern';
import { STEP_SEQUENCER_ID, type StepPatterns } from '../rack/stepPatterns';
import type { DrumPattern, SlotPattern } from '../rack/types';
import type { ModuleChainCore, ChainSlot } from './chain';
import { KIT_AUDITION_SECONDS, KIT_PAD_PAGE, isDrumsPlayerDefinition, listParams, type ModuleDefinition, type ParamValue } from '../audio/modules/schema';
import type { NoteStep } from '../audio/notes/keyNames';
import type { TrackReading } from '../audio/modules/schema';
import type { EngineModuleSlot } from '../ui/react/engine/engineTypes';
import { slotIsOff } from '../audio/modules/power';

const screenSlot = (slot: ChainSlot): EngineModuleSlot => ({ ...slot, params: Object.fromEntries(Object.entries(slot.params ?? {}).map(([key, value]) => [key, typeof value === 'boolean' ? Number(value) : value])) });

function screenSource(chain: ModuleChainCore, frameKey: string, track?: { reading(): TrackReading | null }): ScreenSource {
  const modules: ScreenSource['modules'] = {
    getChains: () => ({ I: chain.slots.map(screenSlot) }),
    spectrum: (_dimension, id, frequencies) => chain.spectrum(id, frequencies) ?? { read: () => null, dispose() {} },
    readings: (_dimension, id, labels) => chain.readings(id, labels) ?? { read: () => null, dispose() {} },
    track: () => ({ read: () => track?.reading() ?? null, dispose() {} }),
    instrumentLocks: () => chain.locks(),
    instrumentContext: () => ({ tempo: chain.time().tempoBpm, meter: chain.time().bar, body: 'world' }),
    musicalTime: () => chain.time(),
    recentNotes: () => chain.target()?.recentNotes() ?? [],
    heldNotes: () => (chain.target()?.heldNotes() ?? []).map((note) => ({ id: note.id, key: note.pitch, vel: note.velocity * 127 })),
    ringingNotes: () => (chain.target()?.soundingNotes() ?? []).map((note) => ({ id: note.id, key: note.pitch, vel: note.velocity * 127 })),
    hopNotes: (_dimension, place) => chain.target()?.hopNotes(place) ?? null,
    subscribeInstruments: (listener) => onInstrumentLoads(listener),
    latentReading: () => chain.latentReading(),
  };
  return {
    // No Orbiter voice; the frame's key is where its editors keep their view state (the Patterns tile).
    modules, voice: null, editors: frameKey, context: () => chain.context, wheel: () => 0,
    deck: { read: () => ({ tonality: chain.tonality() }), subscribe: (listener) => chain.subscribe(() => listener(null)) },
    generatorTime: () => {
      const time = chain.time(); const held = (chain.target()?.soundingNotes() ?? []).map((note) => ({ key: note.pitch, vel: note.velocity * 127, latched: false }));
      return { beats: time.beats, running: time.running, bar: time.bar, launchGridBars: 0, lowestHeld: held.length ? Math.min(...held.map((note) => note.key)) : null, held, clock: null };
    },
  };
}

/**
 * The Drum Sequencer editor's source over a chain: its readings, its tonality, a launch grid of its own
 * (no Orbiter deck around it) and a pad's note into the chain's head.
 */
/** Each chain's own key for its editors' view state (no Orbiter voice): two frames on a page never share it. */
let frames = 0;

function drumsSource(chain: ModuleChainCore, source: ScreenSource, frameKey: string): DrumsSource {
  let bars = 1;
  const listeners = new Set<(reason: string | null) => void>();
  // Read through useSyncExternalStore: the same object until the chain changes.
  let chains = { version: -1, value: source.modules.getChains() };
  return {
    voiceId: frameKey,
    modules: {
      subscribe: chain.subscribe,
      getChains: () => {
        if (chains.version !== chain.version()) chains = { version: chain.version(), value: source.modules.getChains() };
        return chains.value;
      },
      musicalTime: source.modules.musicalTime,
      drumsReading: () => chain.target()?.drumsReading() ?? null,
    },
    deck: {
      read: () => ({ ...source.deck.read(), launchGridBars: bars }),
      subscribe: (listener) => { listeners.add(listener); const off = source.deck.subscribe(listener); return () => { listeners.delete(listener); off(); }; },
      setLaunchGridBars: (next) => { bars = next; listeners.forEach((listener) => listener('launch-grid')); },
    },
    note: (event) => {
      if (event.type === 'on') chain.noteOn({ id: event.id, pitch: event.pitch, velocity: event.velocity, time: 0, source: 'keys', ...(event.tune ? { tune: event.tune } : {}) });
      else chain.noteOff({ id: event.id, time: 0 });
    },
  };
}

/** A Drum Sequencer drawn by its editor, as the Studio's drawer draws it: its beats are the chain's own while it lives. */
function ChainDrumsBody({ chain, slot, source, drawerHeight, bypassed }: {
  chain: ModuleChainCore; slot: ChainSlot; source: DrumsSource; drawerHeight: number; bypassed: boolean;
}) {
  const [pattern, setPattern] = useState<DrumPattern | undefined>(() => drumPatternOf(slot.pattern));
  const props = useSourceDrumsEditor(source, {
    dimensionId: 'I', slotId: slot.slotId, moduleId: slot.moduleId,
    params: slot.params as Record<string, number | string> | undefined, pattern,
    writeValues: (values) => chain.setParams({ [slot.slotId]: values }),
    writePattern: (next) => { setPattern(next); chain.target()?.setDrumPattern(next); },
  });
  return <DrumSequencerModule {...props} drawerHeight={drawerHeight} disabled={bypassed} />;
}

/** Each audition's note id. */
let auditions = 0;

function ChainPanel({ chain, slot, definition, source, drums, playing, drawerHeight, share, lanes, before, wave }: {
  chain: ModuleChainCore; slot: ChainSlot; definition: ModuleDefinition; source: ScreenSource; drums: DrumsSource;
  playing: boolean; drawerHeight?: number; share?: number; lanes?: { voices: number; upstream: number };
  before: readonly NoteStep[] | null | undefined; wave: readonly number[] | null;
}) {
  const [memo] = useState(createPanelMemo);
  // A kit with a body keeps its picked pad here from the start (pad 1), shared by its screen and body.
  const [pages, setPages] = useState<Record<string, number>>((): Record<string, number> => (definition.kitBody ? { [KIT_PAD_PAGE]: 0 } : {}));
  // A Step Sequencer's stored patterns: the chain keeps none, so they live with its panel.
  const [patterns, setPatterns] = useState<SlotPattern | undefined>(slot.pattern);
  const tileSlot = useMemo(() => ({ slotId: slot.slotId, pattern: patterns }), [slot.slotId, patterns]);
  const tileValues = useMemo(() => ({ ...Object.fromEntries(listParams(definition.manifest).map(({ param }) => [param.key, param.default])), ...slot.params } as Record<string, number | string>), [definition, slot.params]);
  const [, assetChanged] = useState(0);
  const hasSamples = definition.manifest.assets?.some((asset) => asset.kind === 'sampleInstrument');
  useEffect(() => hasSamples ? onInstrumentLoads(() => assetChanged((n) => n + 1)) : undefined, [hasSamples]);
  // The screen reads the patterns its panel keeps (a tile stored from the screen lights there too).
  const shownSlot = useMemo(() => ({ ...screenSlot(slot), ...(patterns ? { pattern: patterns } : {}) }), [slot, patterns]);
  const feeds = useSourceScreenFeeds(source, definition, 'I', shownSlot, playing, before, wave);
  const bypassed = slotIsOff(slot);
  // A `bank:` control turns the chain's own LFO bank (the chain takes it like any value).
  const set = (key: string, value: ParamValue) => { chain.setParam(slot.slotId, key, value); };
  const lfoBank = chain.lfoBank();
  const options = {
    memo, pages, playing, bypassed,
    context: { ...feeds.panelContext, lfoBank, ...(lanes ? { lanes } : {}) },
    ...(share ? { laneShare: share } : {}),
    ...(definition.manifest.assets?.some((asset) => asset.kind === 'sampleInstrument') ? { asset: { load: instrumentLoad(chain.dimension, slot.slotId), held: instrumentHeld(chain.dimension, slot.slotId) } } : {}),
    ...(definition.track ? { track: { wave, reading: feeds.trackReading } } : {}),
    onPageChange: (group: string, page: number) => setPages((was) => ({ ...was, [group]: page })),
    // A kit's pad tapped on its screen sounds, briefly (the kit plays it to its end).
    onAudition: (key: number, velocity: number) => {
      const id = `audition-${++auditions}`;
      chain.noteOn({ id, pitch: key, velocity, time: 0, source: 'keys' });
      setTimeout(() => chain.noteOff({ id, time: 0 }), KIT_AUDITION_SECONDS * 1000);
    },
    onParamChange: set,
    onParamCommit: (key: string, value: ParamValue) => { if (slot.params?.[key] !== value) set(key, value); },
    // Several values at once (a kit's two pads swapped): one write.
    onParamsCommit: (values: Readonly<Record<string, ParamValue>>) => {
      const changed = Object.fromEntries(Object.entries(values).filter(([key, value]) => slot.params?.[key] !== value));
      if (Object.keys(changed).length) chain.setParams({ [slot.slotId]: changed });
    },
  };
  const base = modulePanelProps(definition, slot.params ?? {}, options);
  const screen = moduleScreenProps(definition, slot.params ?? {}, { ...options, context: { ...feeds.context, lfoBank, ...(lanes ? { lanes } : {}) }, spectrum: feeds.spectrum, readings: feeds.readings });
  const groups = feeds.readings ? withGroupReadings(definition, base.groups, slot.params ?? {}, feeds.readings) : base.groups;
  const power = { on: !bypassed, onToggle: () => { chain.setBypass(slot.slotId, bypassed ? 0 : 1); } };
  // A Drum Sequencer is drawn whole by its editor: the panel keeps its header, the editor is its body.
  if (isDrumsPlayerDefinition(definition)) {
    return <ModulePanel {...base} screen={undefined} groups={undefined} drawerHeight={drawerHeight} grow spread power={power}>
      <ChainDrumsBody chain={chain} slot={slot} source={drums} drawerHeight={drawerHeight ?? DRAWER_STOPS.full} bypassed={bypassed} />
    </ModulePanel>;
  }
  // A kit with its own body (its pads, Kit and Sound), drawn as the Studio draws it: the panel keeps its header.
  if (definition.kitBody && groups) {
    return <ModulePanel {...base} screen={undefined} groups={undefined} drawerHeight={drawerHeight} grow spread power={power}>
      <KitModuleBody body={definition.kitBody} manifest={definition.manifest} values={slot.params ?? {}} groups={groups} context={feeds.context}
        drawerHeight={drawerHeight ?? DRAWER_STOPS.full} playing={playing} bypassed={bypassed} onParam={(key, value) => set(key, value)}
        {...(screen ? { screen, selected: pages[KIT_PAD_PAGE] ?? 0, onSelect: (i: number) => options.onPageChange(KIT_PAD_PAGE, i) } : {})} />
    </ModulePanel>;
  }
  // A Step Sequencer's patterns: its own tile before its groups, as in the Studio.
  const lead = slot.moduleId === STEP_SEQUENCER_ID ? <StepPatternsTile voiceId={drums.voiceId} dimensionId="I" slot={tileSlot} values={tileValues} disabled={bypassed}
    writeValues={(values) => chain.setParams({ [slot.slotId]: values })}
    writePatterns={(next: StepPatterns, values) => { setPatterns(next); if (Object.keys(values).length) chain.setParams({ [slot.slotId]: values }); }} /> : undefined;
  return <ModulePanel {...base} screen={screen} groups={groups} lead={lead} drawerHeight={drawerHeight} grow spread power={power} />;
}

/** Fixed panels in signal order. Only this box scrolls horizontally on a phone. */
export function ModuleChain({ chain, playing = false, drawerHeight, track }: {
  chain: ModuleChainCore; playing?: boolean; drawerHeight?: number;
  track?: { reading(): TrackReading | null; wave(): readonly number[] | null };
}) {
  const version = useSyncExternalStore(chain.subscribe, chain.version, chain.version);
  const [frameKey] = useState(() => `frame-${++frames}`);
  const source = useMemo(() => screenSource(chain, frameKey, track), [chain, frameKey, track]);
  const drums = useMemo(() => drumsSource(chain, source, frameKey), [chain, source, frameKey]);
  // The engine keeps stable slot ids; each version replaces only the values that changed.
  const slots = useMemo(() => { void version; return [...chain.slots]; }, [chain, version]);
  const viewSlots = useMemo(() => slots.map(screenSlot), [slots]);
  const paths = useNoteChains(viewSlots);
  const shares = laneShares(slots); const contexts = laneContexts(slots);
  return <div style={{ display: 'flex', gap: 8, overflowX: 'auto', maxWidth: '100%', width: '100%', minWidth: 0, alignItems: 'flex-start' }}>
    {slots.map((slot, i) => <div key={slot.slotId} style={{ flex: '0 0 auto', maxWidth: slots.length === 1 ? '100%' : undefined }}>
      <ChainPanel chain={chain} slot={slot} definition={chain.definitions[i]} source={source} drums={drums} playing={playing} drawerHeight={drawerHeight}
        share={shares[slot.slotId]} lanes={contexts[slot.slotId]} before={paths.before[slot.slotId]} wave={track?.wave() ?? null} />
    </div>)}
  </div>;
}
