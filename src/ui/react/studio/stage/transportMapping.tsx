/**
 * @file src/ui/react/studio/stage/transportMapping.tsx
 * @description The header's transport (play, stop, loop, REC) as mappable controls, built from the parts every
 * card's controls use: the map badge laid over a control while map mode offers it (mappableCard's
 * MapBadge), and the right-click menu of a mapped one (the pointer menu with the mapping's items).
 * The play UI only lays what this makes over its buttons (regions/Transport.tsx).
 *
 * The transport is a fixed target (`transport`): its buttons are switches, so a toggle maps them, one
 * toggle per button in the whole record. Whether map mode is offering is mapMode.ts's to say.
 */
import { useCallback, useMemo, useState } from 'react';
import { TRANSPORT_TARGET, type AxisKey } from '../../../../rack';
import { getT } from '../../../../i18n/index';
import type { StageTransportKey, StageTransportMapping } from '../../regions/stageSlots';
import { MappingMenuItems, PointerMenu } from '../mappings/AxesModule';
import { MENU_LABELS, MapBadge, toggleLetter } from '../mappings/mappableCard';
import type { BodyKey, DimensionId } from '../rack/stageRack';
import type { createStudioSession } from '../session/studioSession';

type Session = ReturnType<typeof createStudioSession>;

/** The toggle that flips a button: where it sits, as the rack holds it. */
export interface TransportFlipper {
  body: BodyKey;
  dimension: DimensionId;
  axis: AxisKey;
}

/** The buttons' flippers as one string of `key:body.dimension.axis` entries (a stable store snapshot). */
export function flippersKey(claims: readonly { key: string; body: string; dimension: string; axis: string }[]): string {
  return claims.map((claim) => `${claim.key}:${claim.body}.${claim.dimension}.${claim.axis}`).join('|');
}

/** The toggle flipping `key`, from `flippersKey`'s string. */
export function flipperOf(entries: string, key: StageTransportKey): TransportFlipper | null {
  const entry = entries.split('|').find((e) => e.startsWith(`${key}:`));
  if (!entry) return null;
  const [body, dimension, axis] = entry.slice(key.length + 1).split('.');
  return { body: body as BodyKey, dimension: dimension as DimensionId, axis: axis as AxisKey };
}

/** What a stored mapping of a button holds, to put it back as it was: its line and whether it inverts. */
export interface StoredTransportMapping {
  line: number;
  inverse: boolean;
}

/**
 * The mapping of `key` in the body and dimension, as the rack stores it: which line of toggles and
 * whether it is inverse. Null when nothing there flips it.
 */
export function storedTransportMapping(
  rack: { bodies?: Record<string, { dimensions?: readonly { id: string; toggles?: readonly Record<string, { mappings?: readonly { module: string; parameter: string; inverse?: boolean }[] }>[] }[] } | null> } | null | undefined,
  at: { body: string; dimension: string; axis: AxisKey },
  key: StageTransportKey,
): StoredTransportMapping | null {
  const lines = rack?.bodies?.[at.body]?.dimensions?.find((d) => d.id === at.dimension)?.toggles ?? [];
  for (let line = 0; line < lines.length; line += 1) {
    const found = lines[line]?.[at.axis]?.mappings?.find((m) => m.module === TRANSPORT_TARGET && m.parameter === key);
    if (found) return { line, inverse: found.inverse === true };
  }
  return null;
}

const tr = (key: string, defaultValue: string, options: Record<string, unknown> = {}) =>
  getT()(`studio.stage.${key}`, { defaultValue, ...options }) as string;

const NAMES: Readonly<Record<StageTransportKey, string>> = { play: 'Play', stop: 'Stop', loop: 'Loop', rec: 'REC' };

/**
 * `body` / `dimension`: the one the stage edits; `offered`: the toggle map mode offers the buttons to
 * (null when it is not offering); `flippers`: who flips each button now, in any body (`flippersKey`);
 * `select`: shows the picked toggle's list in the Mappings device.
 */
export function useTransportMapping({ session, body, dimension, offered, flippers, select }: {
  session: Session;
  body: BodyKey;
  dimension: DimensionId;
  offered: AxisKey | null;
  flippers: string;
  select(kind: 'toggle', axis: AxisKey): void;
}): StageTransportMapping {
  const [menu, setMenu] = useState<{ x: number; y: number; key: StageTransportKey } | null>(null);
  const refuse = (what: string, error: unknown) => console.warn(`[transport] the rack refused ${what}`, error);

  const unmapFrom = useCallback((owner: TransportFlipper, key: StageTransportKey) => {
    try {
      session.removeToggleMapping({ body: owner.body, dimension: owner.dimension, module: TRANSPORT_TARGET, parameter: key });
    } catch (error) {
      refuse('to let the button go', error);
    }
  }, [session]);

  const mapTo = useCallback((axis: AxisKey, key: StageTransportKey, as?: StoredTransportMapping): boolean => {
    try {
      session.addToggleMapping({
        body, dimension, axis, ...(as ? { line: as.line } : {}),
        mapping: { module: TRANSPORT_TARGET, parameter: key, ...(as?.inverse ? { inverse: true } : {}) },
      });
      // The device shows that toggle's switches now, with the one just mapped.
      select('toggle', axis);
      return true;
    } catch (error) {
      refuse('the mapping', error);
      return false;
    }
  }, [session, body, dimension, select]);

  return useMemo<StageTransportMapping>(() => {
    const here = (owner: TransportFlipper) => owner.body === body && owner.dimension === dimension;
    const open = menu ? flipperOf(flippers, menu.key) : null;
    return {
      overlay(key) {
        if (!offered) return null;
        const owner = flipperOf(flippers, key);
        const mine = !!owner && here(owner) && owner.axis === offered;
        const shown = owner?.axis ?? offered;
        return (
          <MapBadge
            toggle
            claim={!owner ? 'free' : mine ? 'mine' : 'taken'}
            letter={toggleLetter(shown)}
            // The button's own name is under the badge, which hides it: the badge says which it is.
            label={`${toggleLetter(shown)} (${NAMES[key]})`}
            onMap={() => mapTo(offered, key)}
            onUnmap={() => owner && unmapFrom(owner, key)}
          />
        );
      },
      onMenu(key, event) {
        if (!flipperOf(flippers, key)) return;
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY, key });
      },
      menu: (
        <PointerMenu
          at={menu && open ? menu : null}
          onClose={() => setMenu(null)}
          label={menu && open ? `${tr('transport', 'Transport')} · ${NAMES[menu.key]} · ${toggleLetter(open.axis)}` : undefined}
        >
          {menu && open && (
            <MappingMenuItems
              axis={open.axis}
              muted={false}
              axisLabelOf={toggleLetter}
              // Moving is within the dimension that holds it: the toggles are its own.
              onMove={here(open) ? (to) => {
                const from = open;
                const key = menu.key;
                // It keeps its line and whether it inverts, there and back.
                const stored = storedTransportMapping(session.docStore.getSnapshot().doc.rack as never, from, key) ?? undefined;
                unmapFrom(from, key);
                // Refused: it goes back where it was, so a move never loses the mapping.
                if (!mapTo(to, key, stored)) mapTo(from.axis, key, stored);
              } : undefined}
              onRemove={() => unmapFrom(open, menu.key)}
              labels={MENU_LABELS}
            />
          )}
        </PointerMenu>
      ),
    };
  }, [menu, flippers, offered, body, dimension, mapTo, unmapFrom, session]);
}
