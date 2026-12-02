/**
 * @file src/ui/midi/MidiOverlayManager.ts
 * @description The click targets laid over each learnable control in MIDI Learn mode, and the
 * dropdown items that learn instead of acting while it is open.
 */

export interface MidiOverlayOptions {
  onStartLearn?: (element: HTMLElement) => void;
  onOpenContextMenu?: (event: Event, element: HTMLElement) => void;
  isElementMapped?: (element: HTMLElement) => boolean;
}

interface OverlayEntry {
  overlay: HTMLElement;
  widget: HTMLElement;
}

/** A dropdown item while learn mode holds it: its own click put aside, learn's in its place. */
type LearnableItem = HTMLElement & {
  __midiOriginalClick?: HTMLElement['onclick'];
  __midiDropdownHandler?: (event: Event) => void;
};

export class MidiOverlayManager {
  onStartLearn: MidiOverlayOptions['onStartLearn'];
  onOpenContextMenu: MidiOverlayOptions['onOpenContextMenu'];
  isElementMapped: MidiOverlayOptions['isElementMapped'];
  readonly overlayRegistry = new Map<string, OverlayEntry>();
  private readonly _dropdownItems = new Set<LearnableItem>();
  private _eventsBound = false;
  private _isActive = false;

  constructor({ onStartLearn, onOpenContextMenu, isElementMapped }: MidiOverlayOptions = {}) {
    this.onStartLearn = onStartLearn;
    this.onOpenContextMenu = onOpenContextMenu;
    this.isElementMapped = isElementMapped;
  }

  activate(): void {
    this._isActive = true;
    this._removeOverlayDom();
    this._teardownDropdownItems();
    this._collectWidgetOverlays();
    this._instrumentDropdownItems();
    this.refresh();
    this._bindReflow();
  }

  deactivate(): void {
    if (!this._isActive) {
      return;
    }
    this._isActive = false;
    this._removeOverlayDom();
    this._teardownDropdownItems();
    this._unbindReflow();
  }

  ensureOverlayForElement(element: HTMLElement | null | undefined): void {
    if (!this._isActive || !element) {
      return;
    }
    this._createOverlayForWidget(element);
    this.refresh();
  }

  refresh(): void {
    if (!this._isActive || !this.overlayRegistry.size) {
      return;
    }

    const removals: string[] = [];
    this.overlayRegistry.forEach((entry, id) => {
      const { overlay, widget } = entry || ({} as Partial<OverlayEntry>);
      if (!overlay || !widget) {
        if (overlay) overlay.remove();
        removals.push(id);
        return;
      }

      if (!document.body.contains(widget)) {
        overlay.remove();
        removals.push(id);
        return;
      }

      const rect = widget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        overlay.style.display = 'none';
        return;
      }

      overlay.style.display = 'block';
      overlay.style.position = 'absolute';
      overlay.style.top = `${rect.top + window.scrollY}px`;
      overlay.style.left = `${rect.left + window.scrollX}px`;
      overlay.style.width = `${rect.width}px`;
      overlay.style.height = `${rect.height}px`;
    });

    removals.forEach((id) => this.overlayRegistry.delete(id));
  }

  /**
   * Re-read every live overlay's scope tint from its widget. The tint is copied onto the overlay
   * when it is built, so a scope that changes while learn mode is OPEN — the user switching where
   * mappings are saved — would otherwise keep showing the old colour until learn mode is
   * re-entered. Cheap: a dataset write per overlay, only on an explicit switch.
   */
  refreshScopeTints(): void {
    this.overlayRegistry.forEach(({ overlay, widget }) => {
      if (!overlay?.dataset) {
        return;
      }
      const scope = widget?.dataset?.midiScope;
      if (scope) {
        overlay.dataset.midiScope = scope;
      } else {
        delete overlay.dataset.midiScope;
      }
    });
  }

  private _collectWidgetOverlays(): void {
    const widgets = document.querySelectorAll<HTMLElement>('[data-automatable="true"]');
    widgets.forEach((widget) => this._createOverlayForWidget(widget));
  }

  private _createOverlayForWidget(widget: HTMLElement | null | undefined): HTMLElement | null {
    if (!widget || typeof widget.getBoundingClientRect !== 'function') {
      return null;
    }

    const id = widget.id;
    if (!id) {
      console.warn("MidiOverlayManager: Widget missing 'id' attribute:", widget);
      return null;
    }

    const existing = this.overlayRegistry.get(id);
    if (existing?.overlay) {
      existing.overlay.remove();
      this.overlayRegistry.delete(id);
    }

    const rect = widget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }

    const overlay = document.createElement('div');
    overlay.classList.add('widget-overlay');
    overlay.dataset.widgetId = id;
    // Persistence-scope tint: a widget owned by a non-orbiter slice (collection shell
    // actions) carries `data-midi-scope`; mirror it so CSS can color the overlay per scope.
    if (widget.dataset?.midiScope) {
      overlay.dataset.midiScope = widget.dataset.midiScope;
    }
    overlay.style.position = 'absolute';
    overlay.style.pointerEvents = 'auto';
    // Sit above ALL of the orbiter's own UI but BELOW a host page's shell chrome (nav / header /
    // player bar, z 50 there). A near-1000 z made these overlays cover the Feed's player bar; a
    // modest value keeps the host's z-layering intact while still topping the orbiter controls.
    // The ladder inside that window, low to high: shared realm canvas 40 < multi-stage studio
    // root 41 < THESE overlays 43 < CH/CC badges 44 < right-click menu 46. The studio is a
    // fixed, full-viewport layer, so anything at or under its 41 is unclickable everywhere a
    // collection is open — every control the user tries to map sits inside it.
    overlay.style.zIndex = '43';
    overlay.style.background = 'rgba(255, 255, 255, 0.1)';

    overlay.addEventListener('click', (event) => {
      if (!this._isActive) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const mapped = this.isElementMapped?.(widget);
      if (mapped) {
        this.onOpenContextMenu?.(event, widget);
      } else {
        this.onStartLearn?.(widget);
      }
    });

    document.body.appendChild(overlay);
    this.overlayRegistry.set(id, { overlay, widget });
    return overlay;
  }

  private _instrumentDropdownItems(): void {
    const items = document.querySelectorAll<LearnableItem>('[data-midi-controllable="true"]');
    items.forEach((item) => {
      if (!item || this._dropdownItems.has(item)) {
        return;
      }
      this._dropdownItems.add(item);
      item.classList.add('midi-learn-dropdown');
      if (item.__midiOriginalClick === undefined) {
        item.__midiOriginalClick = item.onclick;
      }
      item.onclick = null;

      const handler = (event: Event) => {
        if (!this._isActive) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const mapped = this.isElementMapped?.(item);
        if (mapped) {
          this.onOpenContextMenu?.(event, item);
        } else {
          this.onStartLearn?.(item);
        }
      };
      item.__midiDropdownHandler = handler;
      item.addEventListener('click', handler);
    });
  }

  private _teardownDropdownItems(): void {
    this._dropdownItems.forEach((item) => {
      if (!item) {
        return;
      }
      item.classList.remove('midi-learn-dropdown');
      if (item.__midiDropdownHandler) {
        item.removeEventListener('click', item.__midiDropdownHandler);
        delete item.__midiDropdownHandler;
      }
      if (item.__midiOriginalClick !== undefined) {
        item.onclick = item.__midiOriginalClick;
        delete item.__midiOriginalClick;
      }
    });
    this._dropdownItems.clear();
  }

  private _removeOverlayDom(): void {
    this.overlayRegistry.forEach(({ overlay }) => overlay?.remove());
    this.overlayRegistry.clear();
  }

  private _bindReflow(): void {
    if (this._eventsBound || typeof window === 'undefined') {
      return;
    }
    window.addEventListener('resize', this._boundReflow);
    window.addEventListener('scroll', this._boundReflow, true);
    this._eventsBound = true;
  }

  private _unbindReflow(): void {
    if (!this._eventsBound || typeof window === 'undefined') {
      return;
    }
    window.removeEventListener('resize', this._boundReflow);
    window.removeEventListener('scroll', this._boundReflow, true);
    this._eventsBound = false;
  }

  private readonly _boundReflow = (): void => {
    this.refresh();
  };
}
