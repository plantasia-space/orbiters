/**
 * @file src/input/midi/contextMenu.ts
 * @description The MIDI Learn context menu (Learn / Delete / Close) on a control, and where it opens.
 */
import notifications from '../../core/AppNotifications';

interface AnchorRect {
  left: number;
  top: number;
  bottom: number;
}

interface MenuSize {
  width: number;
  height: number;
}

interface Viewport {
  innerWidth: number;
  innerHeight: number;
  margin?: number;
}

/**
 * Place the menu so it always stays fully on screen. Opens downward from the anchor control by default,
 * but flips to open above it when there isn't room below (so a control near the bottom edge doesn't
 * push "Delete" off the bottom and out of reach), and clamps both axes to the viewport.
 */
export function computeContextMenuPosition(
  anchorRect: AnchorRect,
  menuRect: MenuSize,
  { innerWidth, innerHeight, margin = 8 }: Viewport,
): { top: number; left: number } {
  let top = anchorRect.bottom;
  // Not enough room below: flip up and open above the control.
  if (anchorRect.bottom + menuRect.height > innerHeight - margin) {
    top = anchorRect.top - menuRect.height;
  }
  // No room above either (very short viewport): clamp to the bottom of the viewport.
  if (top < margin) {
    top = Math.max(margin, innerHeight - menuRect.height - margin);
  }
  let left = anchorRect.left;
  if (left + menuRect.width > innerWidth - margin) {
    left = innerWidth - menuRect.width - margin;
  }
  if (left < margin) {
    left = margin;
  }
  return { top: Math.round(top), left: Math.round(left) };
}

export interface MenuSelection {
  widget: HTMLElement | null;
  param: string | null;
}

export interface MidiContextMenuOptions {
  onLearn?: (selection: MenuSelection) => void;
  onDelete?: (selection: MenuSelection) => void;
  onCancel?: () => void;
}

const overlayFor = (widgetId: string): HTMLElement | undefined =>
  Array.from(document.querySelectorAll<HTMLElement>('.widget-overlay')).find((ov) => ov.dataset.widgetId === widgetId);

export class MidiContextMenu {
  onLearn: MidiContextMenuOptions['onLearn'];
  onDelete: MidiContextMenuOptions['onDelete'];
  onCancel: MidiContextMenuOptions['onCancel'];
  currentWidget: HTMLElement | null = null;
  currentParam: string | null = null;

  constructor({ onLearn, onDelete, onCancel }: MidiContextMenuOptions) {
    this.onLearn = onLearn;
    this.onDelete = onDelete;
    this.onCancel = onCancel;
  }

  attach(): void {
    const passive = { passive: true };
    for (const [id, handler] of this.buttons()) {
      const button = document.getElementById(id);
      button?.addEventListener('click', handler);
      button?.addEventListener('touchstart', handler, passive);
    }
    document.addEventListener('click', this.handleOutsideClick);
    document.addEventListener('keydown', this.handleEsc);
  }

  detach(): void {
    for (const [id, handler] of this.buttons()) {
      const button = document.getElementById(id);
      button?.removeEventListener('click', handler);
      button?.removeEventListener('touchstart', handler);
    }
    document.removeEventListener('click', this.handleOutsideClick);
    document.removeEventListener('keydown', this.handleEsc);
  }

  open(event: Event, element: HTMLElement): void {
    event.preventDefault();
    event.stopPropagation();

    const contextMenu = document.getElementById('midi-context-menu');
    if (!contextMenu) {
      console.error('[MidiContextMenu] Context menu not found.');
      return;
    }

    const elementId = element?.id || element?.getAttribute?.('data-value');
    if (!elementId) {
      console.warn('[MidiContextMenu] Element missing id/data-value.');
      return;
    }

    // Lay the menu out (but invisible) so we can measure its real size, then place it so it never
    // runs off screen. We toggle `visibility`, not `display`, for the measure so the close /
    // outside-click guards that key on `display === 'block'` are unaffected.
    contextMenu.style.visibility = 'hidden';
    contextMenu.style.display = 'block';
    contextMenu.classList.add('show');
    // z-index is owned by the `#midi-context-menu.show` CSS rule (a modest layer that sits below a
    // host page's shell chrome). No inline override here — an inline z would win over that rule and
    // re-raise the menu above the host chrome in the embed.
    const { top, left } = computeContextMenuPosition(element.getBoundingClientRect(), contextMenu.getBoundingClientRect(), {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    });
    contextMenu.style.left = `${left}px`;
    contextMenu.style.top = `${top}px`;
    contextMenu.style.visibility = '';

    const overlay = overlayFor(element.id);
    if (overlay) overlay.style.pointerEvents = 'none';

    this.currentWidget = element;
    this.currentParam = elementId;
  }

  close(): void {
    const contextMenu = document.getElementById('midi-context-menu');
    if (contextMenu) {
      contextMenu.classList.remove('show');
      contextMenu.style.display = 'none';
    }
    if (this.currentWidget) {
      const overlay = overlayFor(this.currentWidget.id);
      if (overlay) overlay.style.pointerEvents = 'auto';
    }
    this.currentWidget = null;
    this.currentParam = null;
  }

  private buttons(): [string, (event: Event) => void][] {
    return [
      ['midi-context-learn', this.handleLearn],
      ['midi-context-delete', this.handleDelete],
      ['midi-context-close', this.handleClose],
    ];
  }

  private readonly handleLearn = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
    if (!this.currentWidget && !this.currentParam) {
      notifications.showToast('Select a widget or parameter first.', 'warning');
      return;
    }
    this.onLearn?.({ widget: this.currentWidget, param: this.currentParam });
    this.close();
  };

  private readonly handleDelete = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
    if (!this.currentWidget && !this.currentParam) {
      notifications.showToast('Select a widget or parameter first.', 'warning');
      return;
    }
    this.onDelete?.({ widget: this.currentWidget, param: this.currentParam });
    this.close();
  };

  private readonly handleClose = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
    this.onCancel?.();
    this.close();
  };

  private readonly handleOutsideClick = (event: Event): void => {
    const contextMenu = document.getElementById('midi-context-menu');
    if (contextMenu && contextMenu.style.display === 'block' && !contextMenu.contains(event.target as Node)) {
      this.onCancel?.();
      this.close();
    }
  };

  private readonly handleEsc = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      this.onCancel?.();
      this.close();
    }
  };
}
