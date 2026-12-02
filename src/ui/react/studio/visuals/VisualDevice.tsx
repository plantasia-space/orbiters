/**
 * @file src/ui/react/studio/visuals/VisualDevice.tsx
 * @description One sound module's card in the Visual step's drawer: its Panel 2D (what play shows
 * while an axis moves it) and, for a module with an embedded visual module (the Granular's Grain disk),
 * its Scene 3D beside it. The card follows the library `ModulePanel` contract like every module in the
 * drawer: the drawer's height, 240 px wide alone, wider with a Scene half.
 *
 * Its screen is what play shows: the module's own screen, or its mapping lines (axis · parameter,
 * where it rests between min and max). Dimmed while the Panel is off. The cards stand in the Panels'
 * own order, the order play shows the ones that are on; an on card names its place in play's grid.
 * At most six are on: with six on, an off card's Panel can't come on. Every edit goes through
 * `visual.setPanel` and `visual.movePanel`.
 *
 * Every card has its own power in its header, like any module's. A card that holds only its Panel
 * has that one on/off. A card with both halves also has one switch per half: its power is on while
 * either half is, and switches both together.
 *
 * Its Scene 3D half is the visual module embedded in the sound module: the effect that draws what the
 * instrument plays, on or off, its knobs (each mappable to an axis in map mode and, once mapped, with
 * the sound rack's right-click menu), and its preview beside the 2D screen. It comes and goes with the
 * module; edits go through `visual.set` on its own slot. (A 3D effect that stands on its own is a
 * module of the visual rack, VisualModule.)
 */
import { memo, useCallback, useMemo } from 'react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from 'plantasia.space-design/react';
import { ModulePanel, ModuleRangeLine, type ModuleKind as PanelKind, type ModulePanelGroup, type ModulePanelScreen } from 'plantasia.space-design/react/module-components';
import { Icon } from 'plantasia.space-design/icons';
import { MoreHorizontal } from 'lucide-react';

import { getT } from '../../../../i18n/index';
import { AXIS_KEYS, MAX_PANELS_ON, isBodyAxes, targetKindOf, type DevicePanel, type PanelShow } from '../../../../rack';
import { fixedTargetOf } from '../../../../audio/modules/mappingTargets';
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { moduleScreenProps, paramFormat } from '../../../../audio/modules/panel';
import { findParam, hasScreen, isMappable, isDrumsPlayerDefinition, listParams, type ModuleDefinition, type ModuleManifest } from '../../../../audio/modules/schema';
import { sceneFormat, sceneValues } from '../../../../visual/scene/catalog';
import type { ParamValues, RackSlot } from '../../../../rack/types';
import { kindOf } from '../rack/rackKinds';
import { along } from '../../regions/crossMonitorModel';
import { axisMappingsOf, embeddedVisualOf, suggestedVisual, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';
import { runningParams } from '../rack/rackVoice';
import { mappedKnob, useMappableCard, type CardMapping } from '../mappings/mappableCard';
import { useMapMode } from '../mappings/mapMode';
import { ScenePreview } from './ScenePreview';
import { headerDragStart, type DragRow, type HeaderDrag } from '../shell/headerDrag';
import { DrumsScreen } from '../../regions/DrumsSurface';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;

const tr = (key: string, defaultValue: string, values?: Record<string, number>): string => (getT()(`studio.visual.${key}`, { defaultValue, ...values }) as string | undefined) ?? defaultValue;

/** A module kind as the panel draws its glyph: notes modules share the MIDI effect's. */
const PANEL_KIND = { generator: 'midi-effect', midi: 'midi-effect', instrument: 'instrument', effect: 'audio-effect' } as const;
const KIND_WORD = { generator: 'Generator', midi: 'MIDI effect', instrument: 'Instrument', effect: 'Effect' } as const;

/** The Panel cards, as a header drag reads their places. */
const PANEL_ROW: DragRow = { row: '.orb-studio__visual-row', place: 'data-panel-index' };

/** A device with only its Panel half is the narrowest module; a Scene half beside it widens it. */
export const DEVICE_WIDTH = Object.freeze({ panel: 240, both: 352 });

export interface VisualDeviceProps {
  slot: RackSlot;
  /** What it is when no module of the catalog is (the Main mix, a fixed surface of the Star): its definition. */
  definition?: ModuleDefinition;
  /** Its Panel, and its place in play's grid (1–6) while it has one, else null. */
  panel: DevicePanel;
  place: number | null;
  /** Where its card stands among the Panel cards (`index` of `count`), and how one moves to another's place. */
  index: number;
  count: number;
  move: (from: number, to: number, id: string) => void;
  /** A header drag along the cards: every step heard, this card's offset while it is the one dragged, and where one would land. */
  drag: (next: HeaderDrag | null) => void;
  dragOffset?: number;
  dropMark?: 'before' | 'after';
  /** Six Panels are on: an off one can't come on. */
  full: boolean;
  /** The drawer's module height (240–400 px). */
  drawerHeight: number;
  session: Session;
  rack: Rack | undefined;
  body: BodyKey;
  dimension: DimensionId;
  /** Its embedded visual module's values as the voice runs them (what the axes drive). */
  running?: Readonly<ParamValues>;
  /** Its sound's values as the voice runs them: what its embedded module's still is drawn from. */
  runningDevice?: Readonly<ParamValues>;
  /** The Mappings device's reading of the axes: what the knob menu says and mutes. */
  mapping: CardMapping;
}

/** A sound module's visual part, in the Panels' order. */
export const VisualDevice = memo(function VisualDevice({ slot, definition: given, panel, place, index, count, move, drag, dragOffset, dropMark, full, drawerHeight, session, rack, body, dimension, running, runningDevice, mapping }: VisualDeviceProps) {
  const definition = given ?? MODULE_CATALOG.get(slot.moduleId);
  const kind = kindOf(slot.moduleId);
  // Off with every place taken: its Panel can't come on (the lib locks a power with no press).
  const blocked = full && !panel.on;
  // Its embedded visual module: the one its module carries (the Granular's Grain disk), and its slot.
  const suggested = suggestedVisual(slot);
  const offered = suggested?.manifest.link ? suggested : null;
  const scene = embeddedVisualOf(rack, body, dimension, slot.slotId);
  const sceneOn = !!offered && !!scene?.on;
  const sceneParams = useMemo(() => (offered ? sceneValues(offered, { ...scene?.params, ...running }) : {}), [offered, scene?.params, running]);
  // Its still shows the sound as it runs: a mapped axis moves it like the scene's picture.
  const sceneDevice = useMemo(() => ({ ...runningParams(slot), ...runningDevice }), [slot, runningDevice]);
  const map = useMapMode(session, body, dimension);
  // A module without a screen of its own shows its line whatever the Panel says.
  const screenable = !!definition && hasScreen(definition);
  const shows: PanelShow = screenable ? panel.show : 'mapping';
  // The stored arrays keep their identity until they change; the object around them does not.
  const { x, y, z } = axisMappingsOf(rack, body, dimension);

  const lines = useMemo(() => {
    if (!definition) return [];
    const mappings = { x, y, z };
    return AXIS_KEYS.flatMap((axis) => mappings[axis].flatMap((m) => {
      // Body axes: its dimension's mappings onto the World's and Moon's axes ("X · World I X").
      if (isBodyAxes(slot) && targetKindOf(m.module) === 'bodyAxis') {
        const fixed = fixedTargetOf(m.module, m.parameter);
        if (!fixed) return [];
        return [{ id: `${axis}:${m.module}:${m.parameter}`, label: `${axis.toUpperCase()} · ${fixed.type} ${fixed.param.caption}`, value: fixed.format(m.equilibrium), rest: along(m, fixed.param, m.equilibrium) }];
      }
      const param = m.module === slot.slotId ? findParam(definition.manifest, m.parameter) : undefined;
      if (!isMappable(param)) return [];
      const format = paramFormat(definition, param, slot.params);
      const rest = along(m, param, m.equilibrium);
      return [{ id: `${axis}:${m.parameter}`, label: `${axis.toUpperCase()} · ${param.caption}`, value: format(m.equilibrium), rest }];
    }));
  }, [definition, x, y, z, slot.slotId, slot.params]);

  const mainScreen = useMemo<ModulePanelScreen | undefined>(() => {
    if (!definition) return undefined;
    // The module's own screen (a step player has none of its definition's: its editor stands in).
    const { side: _side, sideRatio: _ratio, ...own } = (!isDrumsPlayerDefinition(definition) && moduleScreenProps(definition, slot.params ?? {}, { bypassed: !panel.on })) || {};
    if (shows === 'screen' && !isDrumsPlayerDefinition(definition)) return { ...own, label: tr('screen.own', '2D · its screen'), readOnly: true };
    // Every other view keeps the screen's frame (its state word and readouts), so switching between
    // Screen and Mapping never changes the screen's height: only the picture in its plot changes.
    const frame: ModulePanelScreen = {
      label: shows === 'screen' ? tr('screen.own', '2D · its screen') : tr('screen.mapping', '2D · its mapping'),
      state: panel.on ? own.state ?? 'neutral' : 'bypassed',
      ...(own.stateLabel ? { stateLabel: own.stateLabel } : {}),
      ...(own.readouts ? { readouts: own.readouts } : {}),
    };
    const note = (text: string) => <span style={{ display: 'flex', height: '100%', alignItems: 'center', justifyContent: 'center', fontSize: 10, opacity: 0.5 }}>{text}</span>;
    // A step player's screen is its editor's, read-only: the beat at rest here, as play shows it moving.
    if (shows === 'screen') return { ...frame, children: <DrumsScreen slot={slot} /> };
    return {
      ...frame,
      children: lines.length
        ? (
          <div style={{ display: 'flex', height: '100%', flexDirection: 'column', justifyContent: 'center', gap: 6, padding: '0 8px', overflow: 'hidden' }}>
            {lines.map((line) => <ModuleRangeLine key={line.id} label={line.label} value={line.value} position={line.rest} rest={line.rest} size="s" />)}
          </div>
        )
        : note(tr('screen.unmapped', 'No axis moves it yet')),
    };
  }, [definition, shows, slot, panel.on, lines]);
  const screen = useMemo<ModulePanelScreen | undefined>(() => (mainScreen && offered ? {
    ...mainScreen,
    side: {
      label: `${tr('screen.scene', '3D')} · ${offered.manifest.type}`,
      state: sceneOn ? 'engaged' : 'bypassed',
      children: <ScenePreview definition={offered} scene={sceneParams} device={sceneDevice} off={!sceneOn} />,
    },
    sideRatio: 0.5,
  } : mainScreen), [mainScreen, offered, sceneOn, sceneParams, sceneDevice]);

  const sceneKnobs = useMemo(() => (offered ? listParams(offered.manifest as unknown as ModuleManifest).map(({ param }) => param).filter(isMappable) : []), [offered]);
  const maps = useMemo(() => ({ x, y, z }), [x, y, z]);
  const sceneGroup = useMemo<ModulePanelGroup | null>(() => {
    if (!offered) return null;
    // A module saved without its embedded one gets it back with the first switch on; until then its half has no knobs.
    const setScene = (change: { on?: boolean; params?: Record<string, number> }, mode?: 'preview' | 'commit') => {
      if (scene) session.setVisual({ body, dimension, slotId: scene.slotId, ...change }, mode);
      else if (change.on) session.setDevicePanel({ body, dimension, slotId: slot.slotId, scene: true });
    };
    return {
      id: 'scene',
      title: tr('scene', 'Scene 3D'),
      power: { on: sceneOn, onToggle: () => setScene({ on: !sceneOn }), label: tr('scenePower', 'Scene 3D on') },
      controls: (scene ? sceneKnobs : []).map((param) => ({
        id: param.key,
        label: param.caption,
        value: Number(sceneParams[param.key] ?? param.default),
        defaultValue: param.default,
        min: param.min,
        max: param.max,
        step: param.step,
        precision: param.precision,
        format: sceneFormat(param),
        ...mappedKnob(maps, scene!.slotId, param.key, mapping.toggleOwnerOf(scene!.slotId, param.key)),
        onValueChange: (v: number) => setScene({ params: { [param.key]: v } }, 'preview'),
        onValueCommit: (v: number) => setScene({ params: { [param.key]: v } }, 'commit'),
      })),
      hint: sceneOn ? offered.manifest.hint ?? '' : tr('sceneHint.off', 'Off: nothing in the scene'),
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offered, scene, sceneKnobs, sceneOn, sceneParams, maps, session, body, dimension, slot.slotId]);

  // In map mode, each knob of its Scene offers itself to the picked axis like a sound knob.
  const card = useMappableCard({
    session, where: { body, dimension }, module: scene?.slotId ?? '', maps, mapping,
    axis: map.axis, toggle: map.toggle,
    name: offered?.manifest.type ?? slot.moduleId,
    captionOf: (key) => sceneKnobs.find((param) => param.key === key)?.caption ?? key,
    knobs: (key) => !!scene && sceneKnobs.some((param) => param.key === key),
    left: (key) => Number(sceneParams[key]),
  });

  const set = useCallback((change: { on?: boolean; show?: PanelShow }) => session.setDevicePanel({ body, dimension, slotId: slot.slotId, ...change }), [session, body, dimension, slot.slotId]);
  const power = useMemo(() => ({ on: panel.on, ...(blocked ? {} : { onToggle: () => set({ on: !panel.on }) }), label: tr('panelPower', 'Panel 2D on') }), [panel.on, blocked, set]);
  // A card with both halves: its own power is on while either half is, and switches both together, in one step
  // (with every place taken, its Scene comes on alone).
  const cardPower = useMemo(() => {
    if (!offered) return power;
    const on = panel.on || sceneOn;
    return {
      on,
      onToggle: () => session.setDevicePanel({ body, dimension, slotId: slot.slotId, ...(on || !blocked ? { on: !on } : {}), scene: !on }),
      label: `${definition?.manifest.type ?? slot.moduleId} ${tr('visualsOn', 'visuals on')}`,
    };
  }, [offered, power, panel.on, sceneOn, blocked, session, body, dimension, definition, slot.slotId, slot.moduleId]);
  const groups = useMemo<ModulePanelGroup[]>(() => {
    return [{
      id: 'panel',
      title: tr('panel', 'Panel 2D'),
      controls: [],
      // With a Scene half beside it, each half has its own switch under the card's power; alone, the card's power is the Panel's.
      ...(offered ? { power } : {}),
      modes: {
        label: tr('shows', 'Shows in play'),
        value: shows,
        tiles: true,
        onValueChange: (show) => set({ show: show as PanelShow }),
        options: [
          { value: 'screen', label: tr('show.screen', 'Screen'), icon: <Icon name="visual-screen" />, disabled: !screenable, disabledNote: tr('noScreen', 'it has none') },
          { value: 'mapping', label: tr('show.mapping', 'Mapping'), icon: <Icon name="visual-mapping" /> },
        ],
      },
      hint: panel.on
        ? tr('hint.on', 'Shows in play')
        : blocked ? tr('hint.full', 'All {{max}} on: turn one off to show it', { max: MAX_PANELS_ON }) : tr('hint.off', 'Off: never shows in play'),
    }, ...(sceneGroup ? [sceneGroup] : [])];
  }, [panel.on, blocked, shows, screenable, set, offered, power, sceneGroup]);

  return (
    <div style={{ display: 'contents' }}>
      <ModulePanel
      selectionId={slot.slotId}
      name={definition?.manifest.type ?? slot.moduleId}
      // Body axes makes no sound: no kind word under its name.
      sub={kind && !isBodyAxes(slot) ? tr(`kind.${kind}`, KIND_WORD[kind]) : undefined}
      kind={(kind ? PANEL_KIND[kind] : 'audio-effect') as PanelKind}
      // As in the sound rack: a One module's screen and a picture screen are drawn as pictures.
      {...(definition?.manifest.category ? { category: definition.manifest.category } : {})}
      {...(definition?.picture ? { picture: true } : {})}
      {...(place ? { stage: tr('place', 'Place {{n}} of {{max}}', { n: place, max: MAX_PANELS_ON }) } : {})}
      drawerHeight={drawerHeight}
      width={offered ? DEVICE_WIDTH.both : DEVICE_WIDTH.panel}
      power={cardPower}
      screen={screen}
      groups={groups}
      {...(card.controlOverlay ? { controlOverlay: card.controlOverlay as never } : {})}
      onControlMenu={card.onControlMenu as never}
      data-panel-index={index}
      // Dragged by its header along the cards, as the sound rack's modules are; from the keyboard, ← / → move it.
      headerDrag={{
        label: `${definition?.manifest.type ?? slot.moduleId} · ${tr('reorder', 'Drag to reorder')}`,
        keys: 'ArrowLeft ArrowRight',
        onKeyDown: (event) => {
          const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
          if (!step || index + step < 0 || index + step >= count) return;
          event.preventDefault();
          move(index, index + step, slot.slotId);
        },
        onPointerDown: headerDragStart({ id: slot.slotId, index, row: PANEL_ROW, drag, move }),
      }}
      dragging={dragOffset !== undefined ? { offset: dragOffset } : undefined}
      dropMark={dropMark}
      actions={(
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={tr('actions', 'Module actions')} className="orb-studio__module-action">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="dark orb-studio__portal-surface" align="end">
            <DropdownMenuItem disabled={index === 0} onSelect={() => move(index, index - 1, slot.slotId)}>{tr('moveEarlier', 'Move earlier')}</DropdownMenuItem>
            <DropdownMenuItem disabled={index === count - 1} onSelect={() => move(index, index + 1, slot.slotId)}>{tr('moveLater', 'Move later')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      />
      {card.menu}
    </div>
  );
});
