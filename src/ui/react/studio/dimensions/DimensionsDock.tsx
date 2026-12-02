/**
 * @file src/ui/react/studio/dimensions/DimensionsDock.tsx
 * @description The drawer's Dimensions tab: which of each body's dimensions are on and how they are
 * wired, drawn by the library's routing components. Three views, picked in the dock bar
 * (`DimensionsViewSwitch`): the picked body (its dimensions' cards, the diagram, the wiring shapes
 * it may take), all bodies, and the orbit overview. Every view fits the drawer at any height.
 *
 * The World's cards also carry each dimension's Channel: Level, Solo and a send per Moon dimension that is on,
 * the same stored values as the module in its rack (one control, two places).
 *
 * Every change goes through a capability (`rack.setDimensionEnabled`, `rack.setRouting`,
 * `rack.setModuleParam`, `studio.selectBody`, `studio.selectDimension`), and only what those allow is
 * offered.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BODY_GLYPH, Toggle, ToggleGroup, ToggleGroupItem, useIsMobileNav } from 'plantasia.space-design/react';
import {
  ModuleKnob,
  OrbitOverview,
  RoutingDiagram,
  RoutingPartCard,
  RoutingPreset,
  SystemDiagram,
  routingSummary,
  type RoutingBody,
  type RoutingBodyRole,
  type RoutingDimension,
  type RoutingSend,
} from 'plantasia.space-design/react/module-components';

import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { modulePanelProps } from '../../../../audio/modules/panel';
import { routingStateOf, type SystemState } from './routingState';
import { placeOf, routingLatencyOf } from './routingLatency';
import { lfoBankAt } from '../sound/lfoBankPanel';
import { getAudioContext, outputLatencySec } from '../../../../audio/audioContextBoot';
import { useEngineLfo, useEngineModules } from '../../engine/EngineContext';
import { CHANNEL_SLOT, isChannel } from '../../../../rack/constants';
import { parallelTrimDb } from '../../../../audio/dimensionRouting';
import { kindOf, worldPlaysNotes } from '../rack/rackKinds';
import { enabledOf, legalShapes, sameStages } from './routingPresets';
import { switchDimension, tr } from './dimensionSwitch';
import type { OptionalBody } from '../../../../rack/bodies';
import { dawDocsUrl } from '../../../../audio/modules/docsLinks';
import { getCurrentLanguage } from '../../../../i18n/index';
import { BODY_LABEL } from '../../regions/BodySwitcher';
import { usePickBody } from '../stage/StageControls';
import { MOD_WORD, surfaceStore } from '../../regions/surfaceShift';
import { DIMENSIONS, bodyOf, moonDimensionsOf, rackOf, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;


/** Each body's colour, as the Studio design draws it. */
const BODY_ACCENT: Record<BodyKey, string> = {
  world: 'var(--ps-entity-world)',
  moon: 'var(--ps-entity-collection)',
  star: 'var(--ps-entity-clip)',
};

/** Where each body's signal comes from and goes, at the diagram's two ends. */
const BODY_ENDS: Record<BodyKey, () => [string, string]> = {
  world: () => [tr('in.world', 'MIDI in'), tr('out.world', 'to the Star, and sent to the Moon')],
  // The Moon has no shared start: each dimension's own sends feed it.
  moon: () => ['', tr('out.moon', 'return to the Star')],
  star: () => [tr('in.star', 'World + Moon return'), tr('out.star', 'out')],
};

/** The space under a body's line, px. */
const CAPTION_GAP = 6;

/**
 * A body's line over its page, in a DAW's words: the World's dimensions are its tracks (the first an audio
 * or MIDI track, the rest like buses), the Moon's return tracks fed by its sends, the Star the main bus.
 */
function bodyCaption(body: BodyKey, notes: boolean): string {
  if (body === 'moon') return tr('caption.moon', "return tracks — each dimension takes the World's sends, runs its effects and returns to the Star.");
  if (body === 'star') return tr('caption.star', 'the main bus — the World and the Moon meet in its Main mix; its dimensions process the whole mix, one after another.');
  return notes
    ? tr('caption.worldNotes', 'your tracks — each dimension plays an instrument (like a MIDI track) or processes the one before. Each sends to the Moon and plays into the Star.')
    : tr('caption.worldAudio', 'your tracks — I plays the audio (an audio track); II and III process it, one after another or side by side (like buses). Each sends to the Moon and plays into the Star.');
}

/** The bodies as the view switch lists them. */
const TAB_BODY_ORDER: readonly BodyKey[] = ['world', 'moon', 'star'];

/** The bodies as the system diagrams place them: the World feeds the Moon and the Star. */
const BODY_OF: Record<RoutingBodyRole, BodyKey> = { source: 'world', aux: 'moon', main: 'star' };

/** The drawer's padding around the tab, and the gap between its columns. */
const INSET = 12;
/** The All view's latency line under the diagram. */
const LATENCY_LINE = 18;
/** The body view's side columns, each only as wide as it needs: the dimensions' cards, and the wiring
 *  shapes (these widths only stand in until they are measured). */
const CARDS_WIDTH = 224;
const SHAPES_WIDTH = 220;
/** Below this the diagram scrolls sideways with the columns rather than shrink further. */
const MIN_DIAGRAM_WIDTH = 360;

/** The level each branch of a parallel stage is trimmed by, as the engine trims it: "−6 dB" (the Moon's aren't: own inputs). */
const trimHint = (count: number) => `−${Math.abs(parallelTrimDb(count)).toFixed(1).replace(/\.0$/, '')} dB`;

const indexesOf = (stages: readonly (readonly DimensionId[])[]) => stages.map((stage) => stage.map((id) => DIMENSIONS.indexOf(id)));

/** A dimension's chain as a line ("Audio player → Bitcrusher"), and whether it holds an instrument. */
function chainOf(rack: Rack | null | undefined, body: BodyKey, id: DimensionId) {
  // The Channel closes every World chain: the line names what the author put there.
  const slots = (bodyOf(rack, body)?.dimensions.find((d) => d.id === id)?.sound.rack ?? []).filter((slot) => !isChannel(slot));
  return {
    chain: slots.map((slot) => MODULE_CATALOG.get(slot.moduleId)?.manifest.type ?? slot.moduleId).join(' → ') || tr('empty', 'no modules yet'),
    instrument: slots.some((slot) => kindOf(slot.moduleId) === 'instrument'),
  };
}

/** A body as the diagrams draw it: its enabled dimensions' stages, and every dimension's chain and state. */
function routingBodyOf(rack: Rack | null | undefined, body: BodyKey, state: SystemState): RoutingBody {
  const Glyph = BODY_GLYPH[body];
  const enabled = new Set(enabledOf(rack, body));
  const views = body === 'star' ? null : state[body];
  const dimensions: RoutingDimension[] = DIMENSIONS.map((id) => {
    const { chain, instrument } = chainOf(rack, body, id);
    const view = views?.[id];
    return {
      label: id,
      summary: chain,
      tag: instrument ? tr('instrument', 'instrument') : undefined,
      caption: view?.caption,
      solo: view?.solo,
      state: view?.state,
      passes: view?.passes,
      sends: view?.sends.length ? view.sends : undefined,
    };
  });
  const stages = indexesOf((bodyOf(rack, body)?.routing.stages ?? []).map((stage) => stage.filter((id) => enabled.has(id)))).filter((stage) => stage.length > 0);
  const soloed = body === 'star' ? [] : state.soloed[body];
  return {
    label: BODY_LABEL[body](),
    icon: <Glyph />,
    accent: BODY_ACCENT[body],
    stages,
    dimensions,
    // Why a Moon that is there returns nothing: it holds no modules, only its Channels.
    note: body === 'moon' && state.moonSilent ? tr('moonSilentNote', 'no modules · nothing returns') : soloed.length ? tr('soloNote', 'solo {{ids}}', { ids: soloed.join(' + ') }) : undefined,
    soloDirect: body === 'star' ? undefined : state.soloDirect[body].map((id) => DIMENSIONS.indexOf(id)),
    absent: body === 'moon' ? !state.hasMoon : undefined,
    silent: body === 'moon' ? state.moonSilent : undefined,
    mix: body === 'star' ? { label: tr('mainMix', 'Main mix'), source: state.mix.world, aux: state.mix.moon } : undefined,
  };
}

/** The World cards' controls: their knobs' size and each column's width, px. */
const STRIP_KNOB = 30;
const STRIP_COLUMN = 44;
const STRIP_SOLO = 30;
const STRIP_HEAD = 22;
/** A World card beside its controls: its label and switch. */
const STRIP_CARD = 104;
const CHANNEL = MODULE_CATALOG.get(CHANNEL_SLOT.moduleId)!;

/** One knob of a card's row, its value under it. */
function StripKnob({ control }: { control: ReturnType<typeof modulePanelProps>['groups'][number]['controls'][number] | undefined }) {
  if (!control) return <span style={{ width: STRIP_COLUMN }} />;
  return (
    <span style={{ width: STRIP_COLUMN, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, fontSize: 9.5 }} title={control.label}>
      <ModuleKnob control={control} size={STRIP_KNOB} />
      <span style={{ whiteSpace: 'nowrap', opacity: 0.8 }}>{control.format ? control.format(control.value) : control.value}</span>
    </span>
  );
}

/**
 * A dimension's Channel on its card, as the module's panel builds it (its formats, ranges and origins): in
 * the World Level, S (Solo), then one Send per Moon dimension that is on; in the Moon Level, S, Pan. A turn
 * writes the rack's slot.
 */
function ChannelRow({ session, rack, body, dimension, dimensions }: { session: Session; rack: Rack | undefined; body: 'world' | 'moon'; dimension: DimensionId; dimensions: readonly string[] }) {
  const slot = rackOf(rack, body, dimension).find(isChannel);
  const params = slot?.params;
  const slotId = slot?.slotId;
  const group = useMemo(() => {
    if (!slotId) return null;
    const write = (mode: 'preview' | 'commit') => (key: string, value: number | string) =>
      session.setModuleParam({ body, dimension, slotId, key, value }, mode);
    return modulePanelProps(CHANNEL, params, { context: { body, moonDimensions: dimensions }, onParamChange: write('preview'), onParamCommit: write('commit') }).groups[0];
  }, [session, body, dimension, slotId, params, dimensions]);
  if (!group || !slotId) return null;
  const control = (id: string) => group.controls.find((c) => c.id === id);
  const solo = params?.solo === 'on';
  return (
    <div style={{ display: 'flex', alignItems: 'center', flex: 'none' }}>
      <StripKnob control={control('level')} />
      <span style={{ width: STRIP_SOLO, display: 'flex', justifyContent: 'center' }}>
        <Toggle
          size="sm"
          variant="outline"
          pressed={solo}
          aria-label={tr('channel.solo', 'Solo')}
          title={tr('channel.soloHint', 'Solo · {{mod}}-click: this one only', { mod: MOD_WORD })}
          style={{ minWidth: 22, height: 20, padding: 0, fontSize: 10, fontWeight: 700 }}
          // ⌘ on the press clears every other Solo.
          onPressedChange={(on) => session.setMixSwitch({ kind: 'solo', body, dimension, on, only: surfaceStore() })}
        >
          S
        </Toggle>
      </span>
      {body === 'moon'
        ? <StripKnob control={control('pan')} />
        : dimensions.map((moonId) => <StripKnob key={moonId} control={control(`send${moonId}`)} />)}
    </div>
  );
}

/** Every send that isn't Off, for All bodies and the Overview: each with its value, dashed when it is set but silenced. */
const sendsOf = (state: SystemState): RoutingSend[] =>
  state.sends.map((send) => ({ from: DIMENSIONS.indexOf(send.from), to: DIMENSIONS.indexOf(send.to), label: send.value.replace(/\s*dB$/, ''), live: send.live, pre: send.pre }));

/** The size of an element's box, followed as it changes. */
function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => setSize((s) => (s.width === el.clientWidth && s.height === el.clientHeight ? s : { width: el.clientWidth, height: el.clientHeight }));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

/**
 * The dock bar's view switch for the Dimensions tab: each body (World, Moon, Star — picking one
 * picks it everywhere, as the stage's switcher does), all of them, or the orbit overview. The bodies
 * show their glyph and name, on a phone their glyph only; on a phone's width (`compact`) every option also pads tighter, so the
 * switch and the tabs share the bar.
 */
export function DimensionsViewSwitch({ session, compact = false }: { session: Session; compact?: boolean }) {
  const { doc } = useSyncExternalStore(session.docStore.subscribe, session.docStore.getSnapshot);
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const isMobile = useIsMobileNav();
  const pickBody = usePickBody(session);
  const value = view.dimensionsView === 'body' ? view.stage.body : view.dimensionsView;
  const rack = doc.rack as Rack | undefined;
  const change = (next: string) => {
    if (!next) return; // a press on the option already on keeps it (a segmented choice always has one)
    if (next === 'all' || next === 'overview') return session.setDimensionsView(next);
    // A Moon or Star the Orbiter doesn't have: its page, where its switch adds it (the stage stays put).
    if (next !== 'world' && !bodyOf(rack, next as BodyKey)) return session.setDimensionsView(next as OptionalBody);
    pickBody(next as BodyKey);
    session.setDimensionsView('body');
  };
  const item = { fontSize: 11, ...(compact ? { paddingInline: 6 } : {}) };
  return (
    // On a phone it shrinks and scrolls by touch inside its own box (studio.css) before it would
    // push the bar wider than the screen.
    <ToggleGroup
      className="orb-studio__dimensions-views"
      type="single"
      variant="segmentedOutline"
      size="sm"
      aria-label={tr('views', 'Dimensions view')}
      value={value}
      onValueChange={change}
      style={{ flex: '0 1 auto', minWidth: 0 }}
    >
      {TAB_BODY_ORDER.map((body) => {
        const Glyph = BODY_GLYPH[body];
        const label = BODY_LABEL[body]();
        return (
          <ToggleGroupItem key={body} value={body} aria-label={label} title={label} style={item}>
            <Glyph size={14} />
            {!isMobile && label}
          </ToggleGroupItem>
        );
      })}
      <ToggleGroupItem value="all" style={item}>{tr('view.allShort', 'All')}</ToggleGroupItem>
      <ToggleGroupItem value="overview" style={item}>{tr('view.overview', 'Overview')}</ToggleGroupItem>
    </ToggleGroup>
  );
}

/** The picked body: its dimensions' cards, its diagram in the room left, the shapes it may take. */
function BodyView({ session, rack, state, body, width, height }: { session: Session; rack: Rack | undefined; state: SystemState; body: BodyKey; width: number; height: number }) {
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const picked = useMemo(() => routingBodyOf(rack, body, state), [rack, body, state]);
  const current = bodyOf(rack, body)?.routing.stages ?? [];
  const count = enabledOf(rack, body).length;
  const selected = view.stage.dimension[body];
  const [inLabel, outLabel] = BODY_ENDS[body]();
  const [cards, cardsSize] = useBoxSize<HTMLDivElement>();
  const [shapes, shapesSize] = useBoxSize<HTMLDivElement>();
  const diagramWidth = Math.max(MIN_DIAGRAM_WIDTH, width - (cardsSize.width || CARDS_WIDTH) - (shapesSize.width || SHAPES_WIDTH) - 2 * INSET);
  // The World's and the Moon's cards carry each dimension's Channel: a column per control, named once above.
  const channel = body === 'star' ? null : body;
  const dimensionsKey = moonDimensionsOf(rack).join(' ');
  const dimensions = useMemo(() => (dimensionsKey ? dimensionsKey.split(' ') : []), [dimensionsKey]);
  const stripWidth = STRIP_COLUMN + STRIP_SOLO + (channel === 'moon' ? 1 : dimensions.length) * STRIP_COLUMN;

  const attempt = (id: DimensionId, on: boolean) => switchDimension(session, body, id, on);
  // A pick names its body (the page may show one other than the picked body); a body the Orbiter
  // doesn't have has nothing to pick yet.
  const present = !!bodyOf(rack, body);
  const select = (id: DimensionId) => {
    if (present) session.selectDimension(id, body);
  };

  return (
    <div style={{ display: 'flex', gap: INSET, height }}>
      <div ref={cards} style={{ width: channel ? STRIP_CARD + 6 + stripWidth : 'max-content', maxWidth: channel ? undefined : CARDS_WIDTH, flex: 'none', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {channel && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', height: STRIP_HEAD, flex: 'none', fontSize: 9, lineHeight: 1.1, textAlign: 'center', opacity: 0.6 }}>
            <span style={{ width: STRIP_COLUMN, alignSelf: 'flex-end' }}>{tr('channel.level', 'Level')}</span>
            <span style={{ width: STRIP_SOLO, alignSelf: 'flex-end' }}>{tr('channel.solo', 'Solo')}</span>
            {channel === 'moon' && <span style={{ width: STRIP_COLUMN, alignSelf: 'flex-end' }}>{tr('channel.pan', 'Pan')}</span>}
            {channel === 'world' && dimensions.map((moonId) => (
              <span key={moonId} style={{ width: STRIP_COLUMN, color: BODY_ACCENT.moon }}>
                {tr('channel.send', 'Send')}<br />{tr('channel.moon', 'Moon {{id}}', { id: moonId })}
              </span>
            ))}
          </div>
        )}
        {DIMENSIONS.map((id, i) => {
          const on = i < count;
          // Its name and switch only: the diagram beside it names each dimension's modules.
          const card = (
            <RoutingPartCard
              key={id}
              style={{ flex: 1, minWidth: 0 }}
              label={id}
              switchLabel={tr('dimension', 'Dimension {{id}}', { id })}
              accent={picked.accent}
              on={on}
              selected={id === selected}
              onToggle={(next) => attempt(id, next)}
              onSelect={() => select(id)}
            />
          );
          if (!channel) return card;
          return (
            <div key={id} style={{ display: 'flex', alignItems: 'stretch', gap: 6, flex: 1, minHeight: 0 }}>
              {card}
              {on ? <ChannelRow session={session} rack={rack} body={channel} dimension={id} dimensions={dimensions} /> : <span style={{ width: stripWidth, flex: 'none' }} />}
            </div>
          );
        })}
      </div>
      <RoutingDiagram
        aria-label={tr('routingOf', 'How the dimensions are wired')}
        stages={picked.stages}
        dimensions={picked.dimensions}
        selected={DIMENSIONS.indexOf(selected)}
        onSelect={(d) => select(DIMENSIONS[d])}
        // A double press opens the dimension's rack.
        onOpen={(d) => {
          if (!present) return;
          select(DIMENSIONS[d]);
          session.setDockTab('modules');
        }}
        accent={picked.accent}
        // The World shows each ring's sends beside it; the Moon, what feeds each ring (no shared start).
        sendsSide={body === 'world' ? 'out' : body === 'moon' ? 'in' : undefined}
        sendAccent={BODY_ACCENT.moon}
        soloDirect={picked.soloDirect}
        directLabel={tr('direct', 'direct')}
        inLabel={inLabel || undefined}
        outLabel={outLabel}
        parallelHint={body === 'moon' ? undefined : trimHint}
        width={diagramWidth}
        height={height}
      />
      {/* As tall as the cards' column, as wide as the widest shape. */}
      <div ref={shapes} style={{ width: 'max-content', maxWidth: SHAPES_WIDTH, flex: 'none', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {legalShapes(rack, body).map((shape) => {
          const label = routingSummary(indexesOf(shape), picked.dimensions);
          return (
            <RoutingPreset
              key={label}
              style={{ flex: 1 }}
              stages={indexesOf(shape)}
              label={label}
              accent={picked.accent}
              selected={sameStages(shape, current)}
              onClick={() => session.setRouting({ body, stages: shape.map((stage) => [...stage]) })}
            />
          );
        })}
      </div>
    </div>
  );
}

export function DimensionsDock({ session }: { session: Session }) {
  const { doc } = useSyncExternalStore(session.docStore.subscribe, session.docStore.getSnapshot);
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const [box, size] = useBoxSize<HTMLDivElement>();
  const rack = doc.rack as Rack | undefined;
  const body = view.stage.body;
  // The body the tab shows on its own: the picked one, or a Moon or Star the Orbiter doesn't have yet.
  const shown: BodyKey | null = view.dimensionsView === 'body' ? body : view.dimensionsView === 'moon' || view.dimensionsView === 'star' ? view.dimensionsView : null;
  const [captionBox, captionSize] = useBoxSize<HTMLDivElement>();
  // An Orbiter's World plays notes (or was said to) or audio: its line says which kind of track.
  const notes = worldPlaysNotes(rack) || view.worldKind === 'notes';
  const width = Math.max(0, size.width - 2 * INSET);
  const height = Math.max(0, size.height - 2 * INSET);
  // The system views draw every body; the body view builds only its own.
  const state = useMemo(() => routingStateOf(rack), [rack]);
  const bodies =
    shown ? null : { source: routingBodyOf(rack, 'world', state), aux: routingBodyOf(rack, 'moon', state), main: routingBodyOf(rack, 'star', state) };
  const labels = {
    send: tr('send', 'send'),
    return: tr('return', 'return'),
    dry: tr('dry', 'dry'),
    silent: tr('silent', 'no send · silent'),
    silentReturn: tr('silentReturn', 'return · silent'),
    kept: tr('kept', 'kept · goes nowhere'),
    absent: tr('absent', 'no Moon'),
    off: tr('off', 'off'),
  };
  // Each World dimension's sends (its Channel's), drawn one line each: kept ones too, when there is no Moon.
  const sends = useMemo(() => (shown ? undefined : sendsOf(state)), [state, shown]);
  // The latency: the device's output, then each body on the slowest way through them (named when it adds).
  // Read again when the LFO bank changes (a Vibrato swings by it), the track's sink changes (the time
  // stretch's delay), audio starts or stops, or the output changes.
  const lfo = useEngineLfo();
  const modules = useEngineModules();
  const [heard, setHeard] = useState(0);
  const showsAll = view.dimensionsView === 'all';
  useEffect(() => {
    if (!showsAll) return undefined;
    const again = () => setHeard((n) => n + 1);
    const context = getAudioContext();
    const devices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
    const off = lfo.subscribe(again);
    const offSource = modules.subscribeInstruments(again);
    context?.addEventListener('statechange', again);
    devices?.addEventListener?.('devicechange', again);
    return () => {
      off();
      offSource();
      context?.removeEventListener('statechange', again);
      devices?.removeEventListener?.('devicechange', again);
    };
  }, [lfo, modules, showsAll]);
  const parts = useMemo(
    () => {
      if (!showsAll) return null;
      // The track's sink (the Audio player's time stretch): the one thing of the voice a latency reads.
      const { trackLatencyMs } = modules.instrumentContext();
      return routingLatencyOf(rack, state, (b, id) => ({ body: b, lfoBank: lfoBankAt(lfo, placeOf(id)), trackLatencyMs }));
    },
    // `heard` re-reads the bank, the track's sink and the device.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rack, state, showsAll, lfo, modules, heard],
  );
  const latency = parts && (() => {
    const device = outputLatencySec() * 1000;
    const total = device + parts.world + parts.moon + parts.star;
    const named = (['world', 'moon', 'star'] as const)
      .filter((key) => parts[key] >= 0.5)
      .map((key) => tr('latencyBody', '{{body}} +{{ms}} ms', { body: BODY_LABEL[key](), ms: Math.round(parts[key]) }));
    return [
      tr('latencyTotal', 'Latency ≈ {{ms}} ms', { ms: Math.round(total) }),
      ...named,
    ].join(' · ');
  })();
  const sendLabel = (live: number, kept: number) => (kept === 0 ? tr('sendCountNone', 'no sends') : live === kept ? tr('sendCount', '{{count}} sends', { count: kept }) : tr('sendCountLive', '{{live}} of {{count}} sends', { live, count: kept }));

  const pickBody = usePickBody(session);
  /** Pick a body everywhere, and show it. */
  const open = (role: RoutingBodyRole) => {
    const target = BODY_OF[role];
    if (!bodyOf(rack, target)) return;
    if (target !== body) pickBody(target);
    session.setDimensionsView('body');
  };

  return (
    // Scrolls sideways only when the phone is narrower than the body view's columns.
    <div ref={box} style={{ height: '100%', boxSizing: 'border-box', padding: INSET, overflowX: 'auto', overflowY: 'hidden' }}>
      {/* What the body is, in a DAW's words, over its page (always there, so its height is read). */}
      <div ref={captionBox}>
        {shown && (
          // Padding, not margin: the box's height (read for the view under it) counts it.
          <p className="orb-studio__hint" style={{ margin: 0, paddingBottom: CAPTION_GAP }}>
            <b>{BODY_LABEL[shown]()}</b> · {bodyCaption(shown, notes)}{bodyOf(rack, shown) ? '' : ` ${tr('caption.add', 'Turn I on to add it.')}`}{' '}
            <a href={dawDocsUrl(getCurrentLanguage())} target="_blank" rel="noopener noreferrer">{tr('caption.docs', 'For DAW users')}</a>
          </p>
        )}
      </div>
      {size.height > 0 && shown && <BodyView session={session} rack={rack} state={state} body={shown} width={width} height={Math.max(0, height - captionSize.height)} />}
      {size.height > 0 && bodies && view.dimensionsView === 'all' && (
        <>
          <SystemDiagram aria-label={tr('view.all', 'All bodies')} {...bodies} sends={sends} sendsUnit="dB" onOpen={open} labels={labels} width={Math.max(width, 1000)} height={Math.max(0, height - LATENCY_LINE)} />
          <div style={{ height: LATENCY_LINE, display: 'flex', alignItems: 'flex-end', fontSize: 10, opacity: 0.6, whiteSpace: 'nowrap' }}>{latency}</div>
        </>
      )}
      {size.height > 0 && bodies && view.dimensionsView === 'overview' && (
        <OrbitOverview aria-label={tr('view.overview', 'Overview')} {...bodies} sends={sends} sendLabel={sendLabel} onOpen={open} labels={labels} width={Math.max(width, 720)} height={height} />
      )}
    </div>
  );
}
