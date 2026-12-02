/**
 * @file src/ui/react/studio/visuals/VisualModule.tsx
 * @description One visual module's card in the Visual step's drawer: a 3D effect of the dimension's
 * visual rack, independent of the sound rack. The card follows the library `ModulePanel` contract like
 * every module in the drawer.
 *
 * Its screen is its preview, drawn by the page's one preview stage as a still each time its values
 * change. Its head is the standard one: its power, the sound it reacts to (Sound input: none, the World's
 * group, the Moon's or the Star), how much that sound's level moves what shows (Sensitivity, the slot's
 * `react`) and whether it shows while nothing plays (Stopped). The choices are menus, one button each,
 * so the head stays narrow, and it has no line of text under them: a line that changed with the
 * choice changed the card's size. (A module embedded in an instrument, the Grain disk, has no card
 * here: it is the Scene half of its instrument's card, VisualDevice.) Then its own knobs, each mappable to an axis in map mode and, once mapped, with
 * the sound rack's right-click menu (mute, move to another axis, remove). The card shows the knobs its
 * manifest exposes; its menu opens the rest. Every edit goes through the `visual.*` capabilities.
 */
import { memo, useMemo, useState } from 'react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from 'plantasia.space-design/react';
import { ModulePanel, ModulePanelTile, type ModulePanelGroup, type ModulePanelScreen } from 'plantasia.space-design/react/module-components';
import { Icon } from 'plantasia.space-design/icons';
import { MoreHorizontal } from 'lucide-react';

import { getT } from '../../../../i18n/index';
import { VISUAL_INPUTS, lookOf, type RackRecord, type VisualInput } from '../../../../rack';
import { resolvePanel, useLookCatalog } from '../../../../visual/lookTheme';
import { ColorRow, ringScene } from './LookModules';
import { isMappable, listParams, type ModuleManifest } from '../../../../audio/modules/schema';
import { SCENE_CATALOG, exposedParams, sceneFormat, sceneValues } from '../../../../visual/scene/catalog';
import type { ParamValues, VisualSlot } from '../../../../rack/types';
import { axisMappingsOf, bodyOf, type BodyKey, type DimensionId, type Rack } from '../rack/stageRack';
import { mappedKnob, useMappableCard, type CardMapping } from '../mappings/mappableCard';
import { useMapMode } from '../mappings/mapMode';
import { ScenePreview } from './ScenePreview';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;

const tr = (key: string, defaultValue: string, options: Record<string, unknown> = {}): string =>
  (getT()(`studio.visual.${key}`, { defaultValue, ...options }) as string | undefined) ?? defaultValue;

const NO_DEVICE: Readonly<ParamValues> = Object.freeze({});
const NONE = 'none';
/** A choice of a head menu: its button shows the word, so the word is its text too. */
const choice = (value: string, label: string) => ({ value, label, text: label });
const INPUT_WORD: Readonly<Record<VisualInput, string>> = { world: 'World', moon: 'Moon', star: 'Star' };
/** A visual module's card is as wide as its controls need, and never narrower than its preview reads. */
export const VISUAL_MODULE_WIDTH = 300;

export interface VisualModuleProps {
  slot: VisualSlot;
  /** Its place in the visual rack, and how many it holds. */
  index: number;
  count: number;
  /** The drawer's module height (240–400 px). */
  drawerHeight: number;
  session: Session;
  rack: Rack | undefined;
  body: BodyKey;
  dimension: DimensionId;
  /** Its values as the voice runs them (what the axes drive): what the card shows, like the world. */
  running?: Readonly<ParamValues>;
  /** The Mappings device's reading of the axes: what the knob menu says and mutes. */
  mapping: CardMapping;
}

export const VisualModule = memo(function VisualModule({ slot, index, count, drawerHeight, session, rack, body, dimension, running, mapping }: VisualModuleProps) {
  const definition = SCENE_CATALOG.resolve(slot.moduleId, slot.moduleVersion);
  const manifest = definition?.manifest;
  const [allKnobs, setAllKnobs] = useState(false);
  const at = useMemo(() => ({ body, dimension, slotId: slot.slotId }), [body, dimension, slot.slotId]);
  // What it shows: the rack's values, with what the axes drive over them (the voice's).
  const params = useMemo(() => (definition ? sceneValues(definition, { ...slot.params, ...running }) : {}), [definition, slot.params, running]);
  const map = useMapMode(session, body, dimension);
  const { x, y, z } = axisMappingsOf(rack, body, dimension);
  const maps = useMemo(() => ({ x, y, z }), [x, y, z]);

  const knobs = useMemo(() => {
    if (!definition) return [];
    const all = listParams(definition.manifest as unknown as ModuleManifest).map(({ param }) => param).filter(isMappable);
    return allKnobs ? all : exposedParams(definition).filter(isMappable);
  }, [definition, allKnobs]);
  const hidden = definition ? listParams(definition.manifest as unknown as ModuleManifest).length - exposedParams(definition).length : 0;

  // The Ring is the World's own element, which the preview stage does not draw: its card shows it from the side.
  const isRing = manifest?.group === 'ring';
  const screen = useMemo<ModulePanelScreen | undefined>(() => (!definition ? undefined : isRing ? {
    label: tr('ring.view', 'Side view'),
    state: slot.on ? 'neutral' : 'bypassed',
    ...(slot.on ? {} : { stateLabel: tr('ring.off', 'Off') }),
    scene: ringScene(Number(params.tilt), Number(params.radius)),
  } : {
    label: `${tr('screen.scene', '3D')} · ${definition.manifest.type}`,
    state: slot.on ? 'engaged' : 'bypassed',
    children: <ScenePreview definition={definition} scene={params} device={NO_DEVICE} off={!slot.on} />,
  }), [definition, isRing, slot.on, params]);

  // A module with a colour of its own (the Ring): that colour, else the look's primary.
  const ownColor = typeof slot.params.color === 'string' ? slot.params.color : null;
  useLookCatalog();
  const panel = manifest?.color && rack ? resolvePanel(lookOf(rack as unknown as RackRecord, body, dimension).panel) : null;

  const hasMoon = !!bodyOf(rack, 'moon');
  const groups = useMemo<ModulePanelGroup[]>(() => {
    if (!manifest) return [];
    const set = (change: Parameters<Session['setVisual']>[0] extends infer T ? Omit<T & object, 'body' | 'dimension' | 'slotId'> : never, mode?: 'preview' | 'commit') =>
      session.setVisual({ ...at, ...change }, mode);
    const stopped = {
      id: 'stopped',
      label: tr('stopped', 'While stopped'),
      menu: true,
      value: slot.stopped ? 'on' : 'off',
      onValueChange: (value: string) => set({ stopped: value === 'on' }),
      options: [choice('off', tr('stopped.off', 'Playing only')), choice('on', tr('stopped.on', 'Always'))],
    };
    const head: ModulePanelGroup = {
        id: 'head',
        title: tr('input', 'Sound input'),
        modes: [{
          id: 'input',
          label: tr('input', 'Sound input'),
          menu: true,
          value: slot.input ?? NONE,
          onValueChange: (value: string) => set({ input: value === NONE ? null : value as VisualInput }),
          options: [
            choice(NONE, tr('input.none', 'None')),
            ...VISUAL_INPUTS.map((input) => ({
              ...choice(input, tr(`input.${input}`, INPUT_WORD[input])),
              ...(input === 'moon' && !hasMoon ? { disabled: true, disabledNote: tr('input.noMoon', 'no Moon') } : {}),
            })),
          ],
        }, stopped],
        controls: [{
          id: 'react',
          label: tr('react', 'Sensitivity'),
          value: slot.react ?? 0,
          defaultValue: manifest.react ?? 0,
          min: 0,
          max: 100,
          step: 1,
          precision: 0,
          format: (v: number) => `${v.toFixed(0)} %`,
          onValueChange: (v: number) => set({ react: v }, 'preview'),
          onValueCommit: (v: number) => set({ react: v }, 'commit'),
        }],
      };
    const own: ModulePanelGroup = {
      id: 'knobs',
      title: (manifest as unknown as ModuleManifest).groups[0]?.caption ?? manifest.type,
      controls: knobs.map((param) => ({
        id: param.key,
        label: param.caption,
        value: Number(params[param.key] ?? param.default),
        defaultValue: param.default,
        min: param.min,
        max: param.max,
        step: param.step,
        precision: param.precision,
        format: sceneFormat(param),
        ...mappedKnob(maps, slot.slotId, param.key, mapping.toggleOwnerOf(slot.slotId, param.key)),
        onValueChange: (v: number) => set({ params: { [param.key]: v } }, 'preview'),
        onValueCommit: (v: number) => set({ params: { [param.key]: v } }, 'commit'),
      })),
      hint: slot.on ? manifest.hint ?? '' : tr('sceneHint.off', 'Off: nothing in the scene'),
    };
    return [head, own];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest, slot, hasMoon, knobs, params, maps, session, at]);

  // In map mode, each of its own knobs offers itself to the picked axis like a sound knob; letting go
  // keeps the value the knob was at.
  const card = useMappableCard({
    session, where: { body, dimension }, module: slot.slotId, maps, mapping,
    axis: map.axis, toggle: map.toggle,
    name: manifest?.type ?? slot.moduleId,
    captionOf: (key) => knobs.find((param) => param.key === key)?.caption ?? key,
    knobs: (key) => knobs.some((param) => param.key === key),
    left: (key) => Number(params[key]),
  });

  // What may take its place: every other module this body's dimensions hold (the Ring is the World's alone; an embedded one is its instrument's).
  const others = SCENE_CATALOG.list().filter((other) => other.manifest.id !== slot.moduleId && !other.manifest.link && (!other.manifest.bodies || other.manifest.bodies.includes(body)));
  return (
    <div style={{ display: 'contents' }}>
      <ModulePanel
        selectionId={slot.slotId}
        name={manifest?.type ?? slot.moduleId}
        sub={tr('kind.visual', 'Visual')}
        icon={<Icon name="visual-screen" aria-hidden />}
        stage={tr('place', '{{n}} of {{count}}', { n: index + 1, count })}
        drawerHeight={drawerHeight}
        width={VISUAL_MODULE_WIDTH}
        power={{ on: slot.on, onToggle: () => session.setVisual({ ...at, on: !slot.on }), label: tr('visualPower', '{{name}} on', { name: manifest?.type ?? slot.moduleId }) }}
        screen={screen}
        {...(isRing ? { picture: true } : {})}
        // Its colour is the Ring's in the scene, never its card's: the card keeps the Studio's, like every module.
        {...(panel ? {
          lead: (
            <ModulePanelTile title={tr('ring.colour', 'Colour')}>
              <ColorRow
                name=""
                value={ownColor ?? panel.colors.primary.value}
                own={ownColor !== null}
                theme={panel.theme.label}
                onPick={(value, mode) => session.setVisual({ ...at, color: value }, mode)}
                onReset={() => session.setVisual({ ...at, color: null })}
              />
            </ModulePanelTile>
          ),
        } : {})}
        groups={groups}
        {...(card.controlOverlay ? { controlOverlay: card.controlOverlay as never } : {})}
        onControlMenu={card.onControlMenu as never}
        actions={(
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={tr('actions', 'Module actions')} className="orb-studio__module-action">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="dark orb-studio__portal-surface" align="end">
              {hidden > 0 && <DropdownMenuItem onSelect={() => setAllKnobs((all) => !all)}>{allKnobs ? tr('fewerKnobs', 'Fewer knobs') : tr('allKnobs', 'All knobs')}</DropdownMenuItem>}
              <DropdownMenuItem disabled={index === 0} onSelect={() => session.moveVisual({ ...at, index: index - 1 })}>{tr('moveEarlier', 'Move earlier')}</DropdownMenuItem>
              <DropdownMenuItem disabled={index === count - 1} onSelect={() => session.moveVisual({ ...at, index: index + 1 })}>{tr('moveLater', 'Move later')}</DropdownMenuItem>
              {others.length > 0 && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>{tr('replace', 'Replace with')}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="dark orb-studio__portal-surface">
                    {others.map((other) => (
                      <DropdownMenuItem key={other.manifest.id} onSelect={() => session.replaceVisual({ ...at, moduleId: other.manifest.id })}>{other.manifest.type}</DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => session.removeVisual(at)}>{tr('remove', 'Remove module')}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      />
      {card.menu}
    </div>
  );
});
