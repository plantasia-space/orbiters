/**
 * @file src/rack/panels.ts
 * @description A dimension's Panels: one per sound slot, in the order play shows them, at most
 * `MAX_PANELS_ON` on. The one rule that keeps them in step with the sound rack; pure.
 */
import { MAX_PANELS_ON, STAR_MIXER } from './constants';
import type { DevicePanel } from './types';

/**
 * What takes a Panel in a dimension: its sound slots, and in the Star's I first the Main mix it shows
 * (the Star's one fixed surface, a device of the Visual step like a module).
 */
export const panelSlots = <S extends { slotId: string }>(body: string, dimension: string, sound: readonly S[]): readonly { slotId: string }[] =>
  (body === 'star' && dimension === 'I' ? [{ slotId: STAR_MIXER }, ...sound] : sound);

/** How many of the Panels are on. */
export const panelsOnCount = (panels: readonly DevicePanel[]): number => panels.filter((panel) => panel.on).length;

/**
 * The Panels that take a place in play's grid: those on whose module `has` holds, in order, the first
 * `MAX_PANELS_ON`. A Panel's place is its index here plus one. The one rule the Studio's cards and
 * play's monitor both count by.
 */
export function panelPlaces<T extends DevicePanel>(panels: readonly T[], has: (panel: T) => boolean): T[] {
  return panels.filter((panel) => panel.on && has(panel)).slice(0, MAX_PANELS_ON);
}

/** Every place is taken: no other Panel comes on until one goes off. */
export const panelsFull = (panels: readonly DevicePanel[]): boolean => panelsOnCount(panels) >= MAX_PANELS_ON;

/**
 * The Panels for the sound rack `sound`: one per slot, in their own order. A slot that left takes its
 * Panel along. A slot without one gets one right after the Panel of the slot before it in the sound
 * rack (first when none), showing its screen, on while a place is free. Past `MAX_PANELS_ON` on, the
 * later ones go off. The same array when nothing changes.
 */
export function arrangePanels(panels: readonly DevicePanel[], sound: readonly { slotId: string }[]): DevicePanel[] {
  const there = new Set(sound.map((slot) => slot.slotId));
  const seen = new Set<string>();
  let on = 0;
  const next = panels.flatMap((panel): DevicePanel[] => {
    if (!there.has(panel.slotId) || seen.has(panel.slotId)) return [];
    seen.add(panel.slotId);
    if (!panel.on) return [panel];
    on += 1;
    return [on <= MAX_PANELS_ON ? panel : { ...panel, on: false }];
  });
  sound.forEach(({ slotId }, at) => {
    if (seen.has(slotId)) return;
    seen.add(slotId);
    // Slots are taken in rack order, so the one before it already has its Panel.
    const before = at > 0 ? next.findIndex((panel) => panel.slotId === sound[at - 1].slotId) : -1;
    next.splice(before + 1, 0, { slotId, on: on < MAX_PANELS_ON, show: 'screen' });
    if (on < MAX_PANELS_ON) on += 1;
  });
  return next.length === panels.length && next.every((panel, at) => panel === panels[at]) ? (panels as DevicePanel[]) : next;
}
