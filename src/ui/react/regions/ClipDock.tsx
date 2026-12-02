/**
 * @file src/ui/react/regions/ClipDock.tsx
 * @description Jamming's Clips panel, under the knobs: the launch grid (a column per World dimension
 * that plays notes, a row per scene with its ▶ at the left) over a toolbar like the piano roll's
 * (+ Scene, − Scene, Stop all … Clips to fold). Folded, only the toolbar's Clips is left.
 *
 * The lanes stand in the knobs' columns (a third of the row each), each World in its own: World I under
 * the left knob, II the middle, III the right, whichever of them hold clips.
 * Four scene rows show at most; more scroll, so the panel never pushes the knobs off the screen.
 *
 * A scene's ▶ launches its row; its number picks the row without launching (the one − Scene removes).
 * Tap a clip: it launches on the launch grid. Double click (or tap twice) it: it opens in the piano
 * roll, not launched (an empty slot gets a clip first). Double click its name: rename it. An empty slot
 * stops its lane; a scene's ▶ launches the row in every lane together.
 *
 * A click on a clip's name picks it (an empty place's too), launching nothing; with the focus in the
 * grid the keys edit the pick as in Ableton: Delete / Backspace removes it, ⌘/Ctrl+D duplicates it into
 * the next empty place below, ⌘/Ctrl+C, X, V copy, cut and paste, the arrows move the pick. A clip
 * drags to any place, another World's too: moved, or copied with ⌥/Alt held at the drop. Every edit is
 * one undo step.
 *
 * The same panel shows under the piano roll in Playback, as wide as the roll, its fold in the roll's
 * toolbar (`ClipsFold`): its own fold, folded at first, so the clips the roll edits are a click away.
 * There it is a section the player sizes (the lib's BottomDock, as the Studio's drawer): its handle
 * drags between one scene row and four, a tap or a drag well down closes it (the same fold).
 */
import * as React from 'react';
import { ActionButtonGroup, BottomDock } from 'plantasia.space-design/react';
import { FlatButton, PatternPad } from 'plantasia.space-design/react/module-components';
import { SurfaceCaption } from 'plantasia.space-design/react/timeline';
import { Icon } from 'plantasia.space-design/icons';

import { useValueTargets } from '../parameters';
import { CollapsedMidiAnchors } from './CollapsedMidiAnchors';
import { useActivePanel } from './useActivePanel';
import { useStageSize } from './stageSize';
import { editingContext } from './editingContext';
import { CLIP_PLACES, WORLD_DIMENSION_KEYS } from '../../../rack/constants';
import { clipPad, setClipsFolded, setClipsUnderRollSize, useClipGrid, useClipsFolded, useClipsUnderRollSize, type ClipLane, type ClipSpot } from './useClipGrid';

/** The widest a pad's ring grows, px: wide, and on a phone. */
const RING = 48;
const PHONE_RING = 36;
/** How far a press on a clip moves before it is a drag, px. */
const DRAG_SLOP = 6;
/** A row's height over its ring: the tag above, the name under, the pad's padding. */
const ROW_EXTRA = 46;
/** The scene rows shown at once in Jamming; more scroll. */
const ROWS_SHOWN = 4;
/** Under the piano roll the player sizes the rows: one at least, two at first, every row at most, as the room allows. */
const ROWS_UNDER_ROLL = { min: 1, first: 2, max: CLIP_PLACES } as const;
/** The lane names over the rows, with the grid's padding, px. */
const GRID_HEAD = 38;
/** The knobs' column (1 … 3) each lane stands in, by how many lanes there are. */
/** Each World's lane stands in its own knob column, whatever else holds clips: World I left, II middle, III right. */
const columnOf = (dimensionId: string): number => Math.max(0, WORLD_DIMENSION_KEYS.indexOf(dimensionId)) + 1;

/** A clip place's MIDI component id (`clip-world-II-3`, places counted from 1). Saved mappings key on it. */
const clipMidiId = (dimensionId: string, place: number) => `clip-world-${dimensionId.replace(/^EW::/, '')}-${place + 1}`;

interface ClipTarget {
  id: string;
  label: string;
  dimensionId: string;
  place: number;
}

/**
 * Every clip place of every lane (all of them, not only the rows shown) as a MIDI target that toggles:
 * a press launches the place on the launch grid exactly as a tap does, and a press while it plays
 * stops its lane; a release does nothing (a key's or pad's note off, a button's CC back to 0).
 * Registered once, by Jamming's dock, whether it shows or not.
 */
function useClipTargets(grid: ReturnType<typeof useClipGrid>, owner: boolean) {
  const gridRef = React.useRef(grid);
  gridRef.current = grid;
  // The same targets while the same lanes play notes (the grid is a new object every render).
  const laneKey = owner && grid ? JSON.stringify(grid.lanes.map((lane) => [lane.dimensionId, lane.label])) : '';
  const targets = React.useMemo<ClipTarget[]>(() => (laneKey ? gridRef.current?.lanes ?? [] : []).flatMap(({ dimensionId, label }) =>
    Array.from({ length: CLIP_PLACES }, (_, place) => ({ id: clipMidiId(dimensionId, place), label: `${label} · ${place + 1}`, dimensionId, place }))), [laneKey]);
  const held = React.useRef(new Map<string, boolean>());
  const onMidi = React.useCallback((id: string, value: number) => {
    // A press is any value above nothing after nothing: a key's velocity, a pad's or button's 127.
    const down = value > 0;
    const was = held.current.get(id) ?? false;
    held.current.set(id, down);
    if (!down || was) return;
    const target = targets.find((t) => t.id === id);
    const lane = target && gridRef.current?.lanes.find((l) => l.dimensionId === target.dimensionId);
    if (target && lane) gridRef.current?.toggle(lane, target.place);
  }, [targets]);
  const ids = React.useMemo(() => targets.map((t) => t.id), [targets]);
  const { domProps } = useValueTargets(ids, onMidi);
  return { targets, domProps };
}

const icon = (name: Parameters<typeof Icon>[0]['name']) => <Icon name={name} style={{ width: 18, height: 18 }} />;

/** The Clips panel's fold, as a toolbar's last control: at the end of Jamming's panel, and of the piano roll's toolbar. */
export function ClipsFold({ underRoll = false }: { underRoll?: boolean } = {}) {
  const folded = useClipsFolded(underRoll);
  return (
    <ActionButtonGroup
      labeled
      expandable
      onTrigger={() => setClipsFolded(!folded, underRoll)}
      options={[{ value: 'fold', label: folded ? 'Show the clips' : 'Fold the clips away', short: 'Clips', kind: 'action', icon: icon(folded ? 'module-up' : 'module-down') }]}
    />
  );
}

/**
 * `underRoll`: under the piano roll (it mounts it there, unfolded only: the fold is in the roll's
 * toolbar), its rows at most `room` px (what the roll leaves itself); else Jamming's, under the knobs.
 */
export function ClipDock({ pinned, underRoll = false, room }: { pinned?: string | null; underRoll?: boolean; room?: number }) {
  const jamming = useActivePanel()?.action === 'jamming';
  const narrow = useStageSize().w === 'narrow';
  const grid = useClipGrid();
  const underRollSize = useClipsUnderRollSize();
  const [naming, setNaming] = React.useState<{ dimensionId: string; place: number } | null>(null);
  const rowsRef = React.useRef<HTMLDivElement>(null);
  // A clip being dragged (a press that moved past the slop), and the place it would land on.
  const drag = React.useRef<{ from: ClipSpot; x: number; y: number; moving: boolean } | null>(null);
  const dropped = React.useRef(false);
  const [dropAt, setDropAt] = React.useState<ClipSpot | null>(null);
  // The grid's move as it is now: the window listeners stay bound once for the panel's life.
  const moveTo = React.useRef(grid?.move);
  moveTo.current = grid?.move;
  React.useEffect(() => {
    const spotAt = (x: number, y: number): ClipSpot | null => {
      const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-clip-spot]');
      const [dimensionId, place] = cell?.dataset.clipSpot?.split('|') ?? [];
      return dimensionId ? { dimensionId, place: Number(place) } : null;
    };
    const move = (event: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (!d.moving && Math.hypot(event.clientX - d.x, event.clientY - d.y) < DRAG_SLOP) return;
      d.moving = true;
      const at = spotAt(event.clientX, event.clientY);
      setDropAt((was) => (was?.dimensionId === at?.dimensionId && was?.place === at?.place ? was : at));
    };
    const up = (event: PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d?.moving) return;
      setDropAt(null);
      dropped.current = true;
      // The click this release makes, if any, comes at once; none came: nothing to swallow later.
      setTimeout(() => { dropped.current = false; }, 0);
      const to = spotAt(event.clientX, event.clientY);
      if (to) moveTo.current?.(d.from, to, event.altKey);
    };
    const cancel = () => { drag.current = null; setDropAt(null); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
  }, []);
  // A pick moved by the arrows takes the focus with it, so the keys go on working from there.
  const keyed = React.useRef(false);
  const pickKey = grid?.picked ? `${grid.picked.dimensionId}:${grid.picked.place}` : '';
  React.useEffect(() => {
    if (!keyed.current) return;
    keyed.current = false;
    rowsRef.current?.querySelector<HTMLElement>('[data-selected] [data-slot="pattern-pad-name"]')?.focus();
  }, [pickKey]);
  // A row added shows: the rows scroll to it.
  const rows = grid?.rows ?? 0;
  const lastRows = React.useRef(rows);
  React.useEffect(() => {
    // What scrolls: the rows in Jamming, the section's body under the roll.
    const scroller = rowsRef.current?.closest<HTMLElement>('[data-slot="bottom-dock-body"]') ?? rowsRef.current;
    if (rows > lastRows.current) scroller?.scrollTo({ top: scroller.scrollHeight });
    lastRows.current = rows;
  }, [rows]);
  // Jamming's dock owns the clips' MIDI targets: on its pads while it shows, else on hidden anchors.
  const owner = !underRoll;
  const { targets, domProps } = useClipTargets(grid, owner);
  const shown = (jamming || underRoll) && !pinned && !!grid;
  const onScreen = (target: ClipTarget) => shown && owner && !grid?.folded && target.place < (grid?.rows ?? 0);
  const anchors = owner && (
    <CollapsedMidiAnchors
      learnable={false}
      items={targets.filter((target) => !onScreen(target)).map((target) => ({ componentId: target.id, label: target.label, midiProps: domProps(target.id) }))}
    />
  );
  // A Moon's or the Star's dimension has no clips: the panel is the World's.
  if (!shown || !grid) return anchors || null;
  const ring = narrow ? PHONE_RING : RING;
  const onGridKey = (event: React.KeyboardEvent) => {
    // The keys edit the pick while the focus is on a clip (its name), never from a scene's buttons.
    if (!grid.picked || event.altKey || !(event.target as HTMLElement).closest('[data-clip-spot]')) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const arrows: Record<string, readonly [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    if (!mod && arrows[key]) {
      keyed.current = true;
      grid.movePick(...arrows[key]);
    } else if (!mod && (key === 'delete' || key === 'backspace')) grid.deletePicked();
    else if (mod && key === 'd') grid.duplicatePicked();
    else if (mod && key === 'c') grid.copyPicked();
    else if (mod && key === 'x') grid.cutPicked();
    else if (mod && key === 'v') grid.pastePicked();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const rowPx = ring + ROW_EXTRA;

  const padOf = (lane: ClipLane, place: number, column: number) => {
    const pad = clipPad(lane.set, place);
    const isNaming = naming?.dimensionId === lane.dimensionId && naming.place === place;
    const here = { dimensionId: lane.dimensionId, place };
    const isTarget = dropAt?.dimensionId === lane.dimensionId && dropAt.place === place;
    return (
      <div
        key={lane.dimensionId}
        className="orbiters-react-ui__clip-cell"
        style={{ gridColumn: column }}
        data-drop={isTarget || undefined}
        data-clip-spot={`${lane.dimensionId}|${place}`}
        // A clip drags to any place (another World's too) with a mouse or a pen: moved, or copied with
        // ⌥/Alt held at the drop. A finger scrolls the rows instead.
        onPointerDown={(event) => {
          if (event.button !== 0 || event.pointerType === 'touch' || pad.state === 'empty' || isNaming) return;
          drag.current = { from: here, x: event.clientX, y: event.clientY, moving: false };
        }}
        onClickCapture={(event) => {
          // The click that ends a drag is no tap: it never launches the clip.
          if (!dropped.current) return;
          dropped.current = false;
          event.stopPropagation();
          event.preventDefault();
        }}
      >
      {/* The pad's own box is its MIDI target (the cell spans its whole column). */}
      <div {...(owner ? domProps(clipMidiId(lane.dimensionId, place)) : {})}>
      <PatternPad
        pad={pad}
        ring={ring}
        stop
        // The row says its number already; the pad's edge says where it plays in its loop.
        numbered={false}
        sweep={grid.sweep(lane, place)}
        onPress={() => grid.tap(lane, place)}
        onSelect={() => grid.pick(lane, place)}
        selected={grid.picked?.dimensionId === lane.dimensionId && grid.picked.place === place}
        onOpen={() => grid.open(lane, place)}
        naming={isNaming}
        onStartNaming={pad.state === 'empty' ? undefined : () => setNaming({ dimensionId: lane.dimensionId, place })}
        onFinishNaming={(name) => {
          setNaming(null);
          if (name !== null && name !== (lane.set.clips[place]?.name ?? '')) grid.rename(lane, place, name);
        }}
      />
      </div>
      </div>
    );
  };

  const gridView = (
    <div className="orbiters-react-ui__clip-grid" onKeyDown={(event) => onGridKey(event)}>
      <div className="orbiters-react-ui__clip-row orbiters-react-ui__clip-head">
        {grid.lanes.map((lane) => (
          <span key={lane.dimensionId} className="orbiters-react-ui__clip-lane" style={{ gridColumn: columnOf(lane.dimensionId) }}>
            {/* Named as every surface names what it edits (the roll's title): the body's glyph, then "EW:I". */}
            <SurfaceCaption text={lane.label} icon={editingContext(lane.dimensionId)?.icon} />
          </span>
        ))}
      </div>
      <div className="orbiters-react-ui__clip-rows" ref={rowsRef}>
        {Array.from({ length: grid.rows }, (_, row) => (
          <div key={row} className="orbiters-react-ui__clip-row">
            {/* The scene: its ▶ launches the row; its number picks it, launching nothing. */}
            <span className="orbiters-react-ui__clip-scene">
              <FlatButton aria-label={`Launch scene ${row + 1}`} onClick={() => grid.scene(row)}>
                <Icon name="play" style={{ width: 10, height: 10 }} />
              </FlatButton>
              <FlatButton on={grid.selected === row} aria-label={`Pick scene ${row + 1}`} onClick={() => grid.select(row)}>
                {row + 1}
              </FlatButton>
            </span>
            {grid.lanes.map((lane) => padOf(lane, row, columnOf(lane.dimensionId)))}
          </div>
        ))}
      </div>
    </div>
  );
  const actions = (
    <ActionButtonGroup
      labeled
      expandable
      onTrigger={(action) => {
        if (action === 'add') grid.addScene();
        else if (action === 'remove') grid.removeScene();
        else grid.stopAll();
      }}
      options={[
        { value: 'add', label: 'Add a scene row', short: 'Scene', kind: 'action', icon: icon('module-add') },
        { value: 'remove', label: 'Remove the picked scene row', short: 'Scene', kind: 'action', glyph: '−', disabled: !grid.canRemove },
        { value: 'stop', label: 'Stop every lane (on the launch grid)', short: 'Stop all', kind: 'action', icon: icon('stop') },
      ]}
    />
  );
  const look = { ['--clip-row' as string]: `${rowPx}px`, ['--clip-rows-shown' as string]: ROWS_SHOWN };

  if (underRoll) {
    // Sized by rows: a stop at each one, from one to four.
    const sizeOf = (rows: number) => GRID_HEAD + rows * rowPx;
    // As many rows as there are scenes (every place at most), within the room the roll leaves.
    const least = sizeOf(ROWS_UNDER_ROLL.min);
    const most = Math.max(least, Math.min(sizeOf(Math.min(ROWS_UNDER_ROLL.max, Math.max(grid.rows, ROWS_UNDER_ROLL.first))), room ?? Infinity));
    const stops = Array.from({ length: ROWS_UNDER_ROLL.max - ROWS_UNDER_ROLL.min + 1 }, (_, i) => sizeOf(ROWS_UNDER_ROLL.min + i)).filter((stop) => stop <= most);
    return (
      <BottomDock
        className="orbiters-react-ui__clip-dock orbiters-react-ui__clip-dock-under"
        data-narrow={narrow || undefined}
        style={look}
        surface="clear"
        bar={actions}
        open
        onOpenChange={(open) => { if (!open) setClipsFolded(true, true); }}
        size={underRollSize ?? sizeOf(ROWS_UNDER_ROLL.first)}
        onSizeChange={setClipsUnderRollSize}
        minSize={least}
        maxSize={most}
        maxFraction={1}
        stops={stops}
        resizeLabel="Resize the clips"
      >
        {gridView}
      </BottomDock>
    );
  }

  return (
    <>
      {anchors}
      <div className="orbiters-react-ui__clip-dock" data-folded={grid.folded || undefined} data-narrow={narrow || undefined} style={look}>
        {!grid.folded && gridView}
        <div className="orbiters-react-ui__clip-toolbar">
          {!grid.folded && actions}
          <span className="orbiters-react-ui__clip-toolbar-end">
            <ClipsFold />
          </span>
        </div>
      </div>
    </>
  );
}
