/**
 * @file src/ui/react/studio/visuals/VisualDock.tsx
 * @description The Visual step's drawer: the visual rack of the body and dimension picked on the
 * stage. First the Mappings device (the same one as the Instrument step's: Map, the axes, the list,
 * where a visual module's knobs map like sound knobs), then the look (the Panel), then the dimension's
 * visual rack (its 3D modules, the World's Ring among them: one card each, and the place to add one), then one Panel card per sound module, in the Panels' own order (play's). Every module is the
 * drawer's height (the library `ModulePanel` contract), and the row scrolls sideways when it outgrows
 * the dock.
 */
import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { dropMarkAt, type HeaderDrag } from '../shell/headerDrag';
import { BODY_GLYPH, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from 'plantasia.space-design/react';
import { DRAWER_MAX_HEIGHT, DRAWER_MIN_HEIGHT, ModuleChain, ModuleChainAdd } from 'plantasia.space-design/react/module-components';

import { getT } from '../../../../i18n/index';
import { MODULE_CATALOG } from '../../../../audio/modules/catalog';
import { busDimensionId } from '../../../../audio/mainBus';
import { useEngineDims, useEngineModules } from '../../engine/EngineContext';
import { useEngineSubscription } from '../../engine/useEngineSubscription';
import { AxesModule } from '../mappings/AxesModule';
import { runningParams } from '../rack/rackVoice';
import { useMappingsDevice } from '../mappings/useMappingsDevice';
import { PanelModule } from './LookModules';
import { VisualDevice } from './VisualDevice';
import { VisualModule } from './VisualModule';
import { SCENE_CATALOG } from '../../../../visual/scene/catalog';
import { MAX_VISUAL_RACK_LENGTH, STAR_MIXER, panelPlaces, panelsFull } from '../../../../rack';
import { DIMENSIONS, dimensionOf, ownVisualSlots, panelsOf, rackOf, visualRackOf, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';
import type { RackSlot } from '../../../../rack/types';
import { STAR_MIXER_DEFINITION } from '../../../../audio/modules/starMixer';
import type { RackRecord } from '../../../../rack';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;

const tr = (key: string, defaultValue: string) => getT()(`studio.visual.${key}`, { defaultValue }) as string;

/** A part's name down the drawer's side, read bottom to top: LOOK, DEVICES. */
function SideLabel({ children }: { children: string }) {
  return <span className="orb-studio__visual-label" aria-hidden>{children}</span>;
}

/**
 * @param drawerRoom the height the dock leaves its modules (the dock's size less the chain's inset).
 */
export function VisualDock({ drawerRoom, session }: { drawerRoom: number; session: Session }) {
  // As in the Instrument step: the row's sideways scrollbar comes off the modules' height first.
  const [scrollbar, setScrollbar] = useState(0);
  const drawerHeight = Math.min(DRAWER_MAX_HEIGHT, Math.max(DRAWER_MIN_HEIGHT - scrollbar, drawerRoom - scrollbar));
  const view = useSyncExternalStore(session.view.subscribe, session.view.getSnapshot);
  const rack = useSyncExternalStore(session.docStore.subscribe, () => session.docStore.getSnapshot().doc.rack) as Rack | undefined;
  const body: BodyKey = view.stage.body;
  const dimension: DimensionId = view.stage.dimension[body];
  const rackDevices = rackOf(rack, body, dimension).filter((slot) => MODULE_CATALOG.get(slot.moduleId));
  // The voice's modules, and the Main mix as it runs.
  const modules = useEngineModules();
  const runningMixer = useSyncExternalStore(modules.subscribe, modules.getMixer) as Record<string, number | string>;
  // The Main mix, shown once in Star I, as in the Instrument step: a device like a module's, its Panel first.
  const mixerDevice = useMemo(() => (body === 'star' && dimension === 'I' && rack?.bodies.star
    ? { slotId: STAR_MIXER, moduleId: STAR_MIXER, params: runningMixer } as unknown as RackSlot
    : null), [body, dimension, rack?.bodies.star, runningMixer]);
  const devices = mixerDevice ? [mixerDevice, ...rackDevices] : rackDevices;
  // The Panel cards, in the Panels' order, each on one naming its place in play's grid. A card moved
  // to another's place takes that Panel's place in the order (stepping over a Panel with no card).
  const panels = panelsOf(rack, body, dimension);
  const full = panelsFull(panels);
  const places = panelPlaces(panels, (panel) => devices.some((s) => s.slotId === panel.slotId));
  const shown = panels.filter((panel) => devices.some((s) => s.slotId === panel.slotId));
  const cards = shown.map((panel) => ({ slot: devices.find((s) => s.slotId === panel.slotId)!, panel, place: places.includes(panel) ? places.indexOf(panel) + 1 : null }));
  const [drag, setDrag] = useState<HeaderDrag | null>(null);
  // One function for every card, reading the cards as they are now: the cards stay memoized.
  const order = useRef({ shown, panels });
  order.current = { shown, panels };
  // By the moved card's id: the cards may have changed since the drag began.
  const moveCard = useMemo(() => (_from: number, to: number, slotId: string) => {
    const { shown: now, panels: all } = order.current;
    if (now[to] && now.some((panel) => panel.slotId === slotId)) session.moveDevicePanel({ body, dimension, slotId, index: all.indexOf(now[to]) });
  }, [session, body, dimension]);
  // A body the Orbiter doesn't have (no Moon) has no look to edit.
  const record = rack?.bodies[body]?.dimensions.some((d) => d.id === dimension) ? (rack as unknown as RackRecord) : null;
  // The voice's dimension at the same place, as the Instrument step's drawer reads it.
  const dims = useEngineDims();
  useEngineSubscription(dims);
  const chains = useSyncExternalStore(modules.subscribe, modules.getChains);
  // Each Scene as the voice runs it (what the axes drive over the rack's values).
  const runningScenes = useSyncExternalStore(modules.subscribe, modules.getScenes);
  const dimensionOn = !!dimensionOf(rack, body, dimension);
  const dim = body === 'world'
    ? dims.list()[DIMENSIONS.indexOf(dimension)]?.id ?? null
    : dimensionOn ? busDimensionId(body, dimension) : null;
  const slots = useMemo(() => rackDevices.map((slot) => ({ slotId: slot.slotId, moduleId: slot.moduleId, params: runningParams(slot) })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
    [rackDevices.map((slot) => slot.slotId).join('|'), rack]);
  // The dimension's visual rack, each module as the voice runs it (what the axes drive over the rack's values).
  // The modules of its own: one embedded in an instrument (the Grain disk) is on that instrument's card.
  const all = visualRackOf(rack, body, dimension);
  const visual = useMemo(() => ownVisualSlots(all), [all]);
  const visualFull = visual.length >= MAX_VISUAL_RACK_LENGTH;
  const Glyph = BODY_GLYPH[body];
  const { axesProps, isMuted, axisLabelOf, toggleOwnerOf, toggleLabels } = useMappingsDevice({
    list: 'visual',
    session, rack, body, dimension, drawerHeight, slots, running: dim ? chains[dim] : undefined, dim,
    mixerShown: body === 'star' ? runningMixer : null, dimensionOn,
    keysEnabled: dimensionOn && dims.list().length > 0,
    icon: <Glyph size={13} />,
  });
  // One object for every card, reading the Mappings device's latest: the cards stay memoized.
  const latest = useRef({ isMuted, axisLabelOf, toggleOwnerOf, toggleLabels });
  latest.current = { isMuted, axisLabelOf, toggleOwnerOf, toggleLabels };
  const mapping = useMemo(() => ({
    isMuted: (module: string, parameter: string) => latest.current.isMuted(module, parameter),
    axisLabelOf: (axis: Parameters<typeof axisLabelOf>[0]) => latest.current.axisLabelOf(axis),
    toggleOwnerOf: (module: string, parameter: string) => latest.current.toggleOwnerOf(module, parameter),
    toggleLabelOf: (axis: Parameters<typeof axisLabelOf>[0]) => latest.current.toggleLabels[axis],
  }), []);
  return (
    // One stage: the visual rack is no signal chain, so its modules sit side by side with no links.
    <ModuleChain className="orb-studio__modules" aria-label={tr('rack', 'Visual rack')} onScrollbarHeight={setScrollbar} overview selectable>
      <div className="orb-studio__visual-row">
        <AxesModule {...axesProps} />
        <span className="orb-studio__visual-separator" aria-hidden />
        <SideLabel>{tr('look', 'Look')}</SideLabel>
        {record && (
          <PanelModule session={session} record={record} body={body} dimension={dimension} drawerHeight={drawerHeight} />
        )}
        {record && (
          <>
            <span className="orb-studio__visual-separator" aria-hidden />
            <SideLabel>{tr('visuals', 'Visuals')}</SideLabel>
            {visual.map((slot, index) => (
              <VisualModule
                key={slot.slotId} slot={slot} index={index} count={visual.length} drawerHeight={drawerHeight}
                session={session} rack={rack} body={body} dimension={dimension}
                running={(dim ? runningScenes[dim] : undefined)?.find((scene) => scene.slotId === slot.slotId)?.params}
                mapping={mapping}
              />
            ))}
            <DropdownMenu>
              <DropdownMenuTrigger asChild disabled={visualFull}>
                <ModuleChainAdd
                  orientation="vertical"
                  label={visualFull ? tr('full', 'All three slots filled') : tr('addVisual', 'Visual module')}
                  data-tutorial="orbiter-add-visual"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="dark orb-studio__portal-surface" align="start">
                <DropdownMenuLabel>{tr('pickerTitle', 'Visual modules')}</DropdownMenuLabel>
                {/* A module only some bodies hold (the Ring is the World's) is offered there alone; an embedded one comes with its instrument, never from here. */}
                {SCENE_CATALOG.list().filter(({ manifest }) => !manifest.link && (!manifest.bodies || manifest.bodies.includes(body))).map(({ manifest }) => (
                  <DropdownMenuItem key={manifest.id} onSelect={() => session.addVisual({ body, dimension, moduleId: manifest.id })}>
                    <span className="flex flex-col">
                      {manifest.type}
                      {manifest.hint && <span className="text-muted-foreground text-xs">{manifest.hint}</span>}
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
        {cards.length > 0 && (
          <>
            <span className="orb-studio__visual-separator" aria-hidden />
            <SideLabel>{tr('devices', 'Devices')}</SideLabel>
            {cards.map(({ slot, panel, place }, index) => {
              // Its embedded visual module, and both as the voice runs them (what the axes drive).
              const embedded = all.find((v) => v.link === slot.slotId);
              return (
                <VisualDevice
                  key={slot.slotId} slot={slot} {...(slot.slotId === STAR_MIXER ? { definition: STAR_MIXER_DEFINITION } : {})} panel={panel} place={place} index={index} count={cards.length} move={moveCard} drag={setDrag}
                  dragOffset={drag?.id === slot.slotId ? drag.offset : undefined} dropMark={dropMarkAt(drag, slot.slotId, index)} full={full} drawerHeight={drawerHeight} session={session} rack={rack} body={body} dimension={dimension}
                  running={embedded ? (dim ? runningScenes[dim] : undefined)?.find((scene) => scene.slotId === embedded.slotId)?.params : undefined}
                  runningDevice={embedded ? (dim ? chains[dim] : undefined)?.find((run) => run.slotId === slot.slotId)?.params : undefined}
                  mapping={mapping}
                />
              );
            })}
          </>
        )}
      </div>
    </ModuleChain>
  );
}
