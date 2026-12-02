/**
 * @file src/ui/react/studio/shell/headerDrag.ts
 * @description A module dragged by its header along a row of modules in the drawer (the library
 * `ModulePanel`'s `headerDrag`): a press moves it once it has travelled a few pixels, so a click on the
 * header still only clicks; it follows the pointer, and where it is let go decides its new place. The
 * sound rack's modules and the Visual step's Panel cards move this one way.
 */
import type { PointerEvent as ReactPointerEvent } from 'react';

/** How far (px) a press on a module's header moves before it becomes a drag. */
const DRAG_THRESHOLD = 4;

/** A header drag in progress: which module, from where, how far it has moved, and where it would land. */
export interface HeaderDrag {
  id: string;
  index: number;
  offset: number;
  to: number;
}

/** A row of modules: its element (`row`, a selector) and the attribute its modules carry their place in. */
export interface DragRow {
  row: string;
  place: string;
}

/** Where a module dropped at `x` lands in its row: after every other module whose middle is left of it. */
function dropIndex(header: Element, x: number, { row: rowOf, place }: DragRow): number | null {
  const panel = header.closest(`[${place}]`);
  const row = header.closest(rowOf);
  if (!panel || !row) return null;
  return [...row.querySelectorAll(`[${place}]`)]
    .filter((other) => other !== panel)
    .filter((other) => {
      const rect = other.getBoundingClientRect();
      return rect.left + rect.width / 2 < x;
    }).length;
}

/**
 * The header's `onPointerDown`: the module `id` at `index` of its `row`. `drag` hears every step (null
 * when it ends); `move` the new place, on a drop elsewhere, with the dragged module's `id` (the row may
 * have changed under the drag: a room peer's edit, an undo).
 */
export function headerDragStart({ id, index, row, drag, move }: {
  id: string;
  index: number;
  row: DragRow;
  drag: (next: HeaderDrag | null) => void;
  move: (from: number, to: number, id: string) => void;
}) {
  return (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const header = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    let dragging = false;
    // On the window, not the header: a press that slides off before it becomes a drag still ends here.
    const follow = (step: PointerEvent) => {
      if (step.pointerId !== pointerId) return;
      if (!dragging) {
        if (Math.abs(step.clientX - startX) < DRAG_THRESHOLD) return;
        dragging = true;
        header.setPointerCapture(pointerId);
      }
      drag({ id, index, offset: step.clientX - startX, to: dropIndex(header, step.clientX, row) ?? index });
    };
    const drop = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', follow);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', drop);
      if (!dragging) return;
      drag(null);
      if (up.type !== 'pointerup') return;
      const to = dropIndex(header, up.clientX, row);
      if (to !== null && to !== index) move(index, to, id);
    };
    window.addEventListener('pointermove', follow);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', drop);
  };
}

/** Where a module being dragged would land, as the module at `at` shows it: an edge mark, or none. */
export function dropMarkAt(drag: HeaderDrag | null, id: string, at: number): 'before' | 'after' | undefined {
  if (!drag || drag.id === id || drag.to === drag.index || at !== drag.to) return undefined;
  return drag.to < drag.index ? 'before' : 'after';
}
