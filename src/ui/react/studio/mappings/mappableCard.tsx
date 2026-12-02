/**
 * @file src/ui/react/studio/mappings/mappableCard.tsx
 * @description What makes a card's knobs and switches mappable, once: the badge over a control while
 * map mode offers it to the picked axis or toggle, the picked axis's tag and mapped range on a knob, and
 * the right-click menu of a mapped knob (mute, move to another axis, remove). The sound modules, a
 * visual module and the World's Ring are cards; each names the target its controls map (a sound slot, a
 * visual slot, the Ring) and asks for the rest, so no card can ship without one of them.
 *
 * Whether map mode is offering is mapMode.ts's to say (`useMapMode`: `axis`, `toggle`).
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ModuleControlBadge } from 'plantasia.space-design/react/module-components';
import type { AxisKey } from '../../../../rack';
import { ownerOf, type AxisMappings } from '../../../../audio/modules/axisMapping';
import { getT } from '../../../../i18n/index';
import { MappingMenuItems, PointerMenu } from './AxesModule';
import { MAP_ACCENT } from './mapMode';
import type { BodyKey, DimensionId } from '../rack/stageRack';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;

const tr = (key: string, defaultValue: string, options: Record<string, unknown> = {}) =>
  getT()(`studio.modules.${key}`, { defaultValue, ...options }) as string;

/** Who holds a control while an axis or a toggle maps. */
export type Claim = 'free' | 'mine' | 'taken';

/**
 * A control's or a switch's claim: who holds it, as its badge says. `by`: what holds it (an axis or a
 * toggle); `cross`: the other kind than the one picked, which the badge's words say.
 */
export type ClaimOf = (key: string) => { claim: Claim; letter: string; label: string; by?: 'axis' | 'toggle'; cross?: boolean };

/** The Mappings device's reading of the axes and toggles, for a card's badges and its menu. */
export interface CardMapping {
  isMuted(module: string, parameter: string): boolean;
  axisLabelOf(axis: AxisKey): string;
  toggleOwnerOf(module: string, parameter: string): AxisKey | null;
  toggleLabelOf(axis: AxisKey): string;
}

/** The mapping menu's words, wherever it opens. */
export const MENU_LABELS = {
  get mute() { return tr('mute', 'Mute'); },
  get unmute() { return tr('unmute', 'Unmute'); },
  get moveTo() { return tr('moveTo', 'Move to {{axis}}'); },
  get remove() { return tr('removeMapping', 'Remove'); },
};

/**
 * The claim of a control: `owner` holds it, or it is free for `picked`. The letter and the name are the
 * holder's (the picked one's when it is free).
 */
export function claimOf(owner: AxisKey | null, picked: AxisKey, letterOf: (axis: AxisKey) => string, labelOf: (axis: AxisKey) => string) {
  const shown = owner ?? picked;
  const claim: Claim = !owner ? 'free' : owner === picked ? 'mine' : 'taken';
  return { claim, letter: letterOf(shown), label: labelOf(shown) };
}

/** What drives a control: an axis, or a toggle. One parameter has one driver of either kind. */
export interface Driver {
  kind: 'axis' | 'toggle';
  axis: AxisKey;
}

/** A control's claim when either kind may hold it: who drives it, or the picked one it is free for. */
export function claimBy(
  owner: Driver | null,
  picked: Driver,
  labelOf: { axis(axis: AxisKey): string; toggle(axis: AxisKey): string },
) {
  const shown = owner ?? picked;
  const claim: Claim = !owner ? 'free' : owner.kind === picked.kind && owner.axis === picked.axis ? 'mine' : 'taken';
  return {
    claim,
    letter: shown.kind === 'toggle' ? toggleLetter(shown.axis) : axisLetter(shown.axis),
    label: labelOf[shown.kind](shown.axis),
    /** What holds it, for the badge's words when it is taken. */
    by: shown.kind,
    /** Held by the other kind than the one picked: no "one axis per control" for a toggle's number. */
    cross: !!owner && owner.kind !== picked.kind,
  };
}

/** The letter an axis or a toggle wears on a badge: "X", or "tX" for a toggle. */
export const axisLetter = (axis: AxisKey) => axis.toUpperCase();
export const toggleLetter = (axis: AxisKey) => `t${axis.toUpperCase()}`;

/**
 * The badge over a knob while an axis maps, or over a switch while a toggle maps (the library's
 * ModuleControlBadge): "map" when it is free, the letter of the one mapping when that one holds it (a
 * press lets go), and the owner's letter, locked, when another does (one axis per control, one toggle
 * per switch).
 */
export function MapBadge({ claim, letter, label, toggle, cross, onMap, onUnmap }: { claim: Claim; letter: string; label: string; toggle?: boolean; cross?: boolean; onMap: () => void; onUnmap: () => void }) {
  if (claim === 'free') {
    return <ModuleControlBadge state="open" accent={MAP_ACCENT} label={tr('mapTo', 'Map to {{axis}}', { axis: label })} onPress={onMap}>{tr('map', 'map')}</ModuleControlBadge>;
  }
  if (claim === 'mine') {
    return <ModuleControlBadge state="own" accent={MAP_ACCENT} label={tr('unmapHere', 'Unmap from {{axis}}', { axis: label })} onPress={onUnmap}>{letter}</ModuleControlBadge>;
  }
  // An axis and a toggle are one driver each: the words say which holds it, and that it takes only one.
  const taken = cross
    ? tr('drivenElsewhere', 'Driven by {{driver}}: one driver per control', { driver: label })
    : toggle
      ? tr('switchedElsewhere', 'Flipped by {{toggle}}: one toggle per switch', { toggle: label })
      : tr('mappedElsewhere', 'Driven by {{axis}}: one axis per control', { axis: label });
  return <ModuleControlBadge state="other" accent={MAP_ACCENT} label={taken}>{letter}</ModuleControlBadge>;
}

/**
 * What a knob shows while an axis drives it (the axis's tag, and the range it sweeps), or a toggle (its
 * tag, no range: it sets one value). `toggleOwner`: the toggle that drives it, when there is one.
 */
export function mappedKnob(
  maps: AxisMappings,
  module: string,
  parameter: string,
  toggleOwner?: AxisKey | null,
): { tag?: string; mappedRange: readonly [number, number, number] | null } {
  const axis = ownerOf(maps, module, parameter);
  const mapping = axis ? maps[axis].find((m) => m.module === module && m.parameter === parameter) : undefined;
  if (!axis && toggleOwner) return { tag: toggleLetter(toggleOwner), mappedRange: null };
  return { ...(axis ? { tag: axisLetter(axis) } : {}), mappedRange: mapping ? [mapping.min, mapping.equilibrium, mapping.max] as const : null };
}

type MenuEvent = { clientX: number; clientY: number; preventDefault(): void };
type Where = { body: BodyKey; dimension: DimensionId };

/**
 * The right-click menu of a mapped knob, for the module that owns it: open it from the card's
 * `onControlMenu`, and render `element` once. `ownerOf`: the axis that drives a knob (a knob nothing
 * drives has no menu). `titleOf`: what the menu's header says. `unmap`: letting go (a card may keep the
 * value the knob was at).
 */
export function useKnobMenu({ session, where, mapping, ownerOf: ownerOfKnob, titleOf, unmap }: {
  session: Session;
  where: Where;
  mapping: Pick<CardMapping, 'isMuted' | 'axisLabelOf'>;
  ownerOf(module: string, parameter: string): AxisKey | null;
  titleOf(module: string, parameter: string, axis: AxisKey): string;
  unmap(module: string, parameter: string): void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; module: string; parameter: string } | null>(null);
  const axis = menu ? ownerOfKnob(menu.module, menu.parameter) : null;
  return {
    /** The knob `parameter` of `module` was right-clicked. */
    open(module: string, parameter: string, event: MenuEvent) {
      if (!ownerOfKnob(module, parameter)) return;
      event.preventDefault();
      setMenu({ x: event.clientX, y: event.clientY, module, parameter });
    },
    element: (
      <PointerMenu at={menu && axis ? menu : null} onClose={() => setMenu(null)} label={menu && axis ? titleOf(menu.module, menu.parameter, axis) : undefined}>
        {menu && axis && (
          <MappingMenuItems
            axis={axis}
            muted={mapping.isMuted(menu.module, menu.parameter)}
            axisLabelOf={mapping.axisLabelOf}
            onMute={(muted) => session.muteAxisMapping({ ...where, module: menu.module, parameter: menu.parameter, muted })}
            onMove={(to) => session.moveAxisMapping({ ...where, module: menu.module, parameter: menu.parameter, axis: to })}
            onRemove={() => unmap(menu.module, menu.parameter)}
            labels={MENU_LABELS}
          />
        )}
      </PointerMenu>
    ),
  };
}

/** What a card hands its Panel to be mappable. */
export interface MappableControls {
  /** The badge over a knob while an axis maps; absent when map mode is not offering. */
  controlOverlay?: (control: { id: string }) => ReactNode;
  /** The badge over a switch while a toggle maps; absent when map mode is not offering or the card has no switch. */
  switchOverlay?: (target: { kind: string }) => ReactNode;
  /** The right-click of a knob. */
  onControlMenu: (control: { id: string }, event: MenuEvent) => void;
  /** Render once, beside the Panel. */
  menu: ReactNode;
}

/**
 * Everything a card with one mapping target needs to be mappable: `module` is what its controls map (a
 * sound or visual slot's id, `ring`). `axis` / `toggle`: what map mode offers its controls to
 * (`useMapMode`). `knobs`: whether a control is a mappable knob. `switchOf`: the switch a Panel's switch
 * target maps (its power as the module's bypass), or null. `left`: the value to keep when a knob is let
 * go, where the card owns it (a Scene's); a look's value returns by itself.
 */
export function useMappableCard({ session, where, module, maps, mapping, axis, toggle, name, captionOf, knobs, switchOf, left }: {
  session: Session;
  where: Where;
  module: string;
  maps: AxisMappings;
  mapping: CardMapping;
  axis: AxisKey | null;
  toggle: AxisKey | null;
  name: string;
  captionOf(parameter: string): string;
  knobs(parameter: string): boolean;
  switchOf?: (target: { kind: string }) => string | null;
  left?: (parameter: string) => number | undefined;
}): MappableControls {
  // What the card says changes with every render (its closures); the overlays keep their identity until
  // map mode or the mappings change, so a Panel that skips an unchanged prop skips here too while the
  // axes move a driven value many times a second.
  const latest = useRef({ mapping, captionOf, knobs, switchOf, left, name });
  latest.current = { mapping, captionOf, knobs, switchOf, left, name };
  const { body, dimension } = where;
  const unmap = (parameter: string) => {
    const value = latest.current.left?.(parameter);
    session.removeAxisMapping({ body, dimension, module, parameter, ...(value !== undefined && Number.isFinite(value) ? { value } : {}) });
  };
  const menu = useKnobMenu({
    session, where, mapping,
    ownerOf: (m, parameter) => (m === module ? ownerOf(maps, module, parameter) : null),
    titleOf: (_m, parameter, owner) => `${name} · ${captionOf(parameter)} · ${axisLetter(owner)}`,
    unmap: (_m, parameter) => unmap(parameter),
  });
  const hasSwitch = !!switchOf;
  /** Who drives `parameter` of this card's target now: an axis or a toggle, if either. */
  const driverOf = (parameter: string): Driver | null => {
    const owner = ownerOf(maps, module, parameter);
    if (owner) return { kind: 'axis', axis: owner };
    const toggled = latest.current.mapping.toggleOwnerOf(module, parameter);
    return toggled ? { kind: 'toggle', axis: toggled } : null;
  };
  // What map mode offers the card's controls to: the picked axis, or the picked toggle.
  const picked: Driver | null = axis ? { kind: 'axis', axis } : toggle ? { kind: 'toggle', axis: toggle } : null;
  const pickedKey = picked ? `${picked.kind}.${picked.axis}` : '';
  const add = (parameter: string) => (picked?.kind === 'toggle'
    ? session.addToggleMapping({ body, dimension, axis: picked.axis, mapping: { module, parameter } })
    : picked ? session.addAxisMapping({ body, dimension, axis: picked.axis, mapping: { module, parameter } }) : undefined);
  const remove = (parameter: string) => (driverOf(parameter)?.kind === 'toggle'
    ? session.removeToggleMapping({ body, dimension, module, parameter })
    : unmap(parameter));
  const badge = (parameter: string) => {
    if (!picked) return null;
    const { mapping: reading } = latest.current;
    const { claim, letter, label, cross, by } = claimBy(driverOf(parameter), picked, { axis: reading.axisLabelOf, toggle: reading.toggleLabelOf });
    return (
      <MapBadge toggle={by === 'toggle'} cross={cross} claim={claim} letter={letter} label={label}
        onMap={() => add(parameter)} onUnmap={() => remove(parameter)} />
    );
  };
  // A knob offers itself to the picked axis (a range) or the picked toggle (a value); a switch to the
  // picked toggle (flipped) or the picked axis (flipped past a point).
  const controlOverlay = useMemo(() => (picked ? (control: { id: string }) => {
    if (!latest.current.knobs(control.id)) return null;
    return badge(control.id);
  } : undefined),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [pickedKey, maps, module, session, body, dimension]);
  const switchOverlay = useMemo(() => (picked && hasSwitch ? (target: { kind: string }) => {
    const key = latest.current.switchOf?.(target);
    if (!key) return null;
    return badge(key);
  } : undefined),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [pickedKey, maps, hasSwitch, module, session, body, dimension]);
  const { open } = menu;
  const onControlMenu = useMemo(() => (control: { id: string }, event: MenuEvent) => open(module, control.id, event), [module, open]);
  return {
    ...(controlOverlay ? { controlOverlay } : {}),
    ...(switchOverlay ? { switchOverlay } : {}),
    onControlMenu,
    menu: menu.element,
  };
}
