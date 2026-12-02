/**
 * @file src/ui/midi/MidiLearnUiController.ts
 * @description Learn mode on the page: the body class, the overlays, the highlighted control, the
 * exit button and the More button turned into a close button while it is open.
 */
import { resolveHerbariumSymbol, fetchHerbariumSymbol, parseHerbariumSvg } from '../../utils/cdnAssets';
import type { MidiOverlayManager } from './MidiOverlayManager';

export interface MidiLearnUiOptions {
  overlayManager?: MidiOverlayManager | null;
  onEnter?: () => void;
  onExit?: () => void;
  onStartLearn?: (element: HTMLElement, identifier: string) => void;
  exitButtonId?: string | null;
  moreButtonId?: string | null;
}

type UiCoreWindow = Window & { uiCore?: { Dropdown?: { getInstance?: (element: Element) => { hide?: () => void } | null } } };

export class MidiLearnUiController {
  overlayManager: MidiOverlayManager | null | undefined;
  exitButtonId: string | null;
  moreButtonId: string | null;
  private readonly _onEnter: MidiLearnUiOptions['onEnter'];
  private readonly _onExit: MidiLearnUiOptions['onExit'];
  private readonly _onStartLearn: MidiLearnUiOptions['onStartLearn'];
  private _isActive = false;
  private readonly _highlightedWidgets = new Set<string>();

  constructor({
    overlayManager,
    onEnter,
    onExit,
    onStartLearn,
    exitButtonId = 'exit-midi-learn',
    moreButtonId = 'moreMenuButton',
  }: MidiLearnUiOptions = {}) {
    this.overlayManager = overlayManager;
    this._onEnter = onEnter;
    this._onExit = onExit;
    this._onStartLearn = onStartLearn;
    this.exitButtonId = exitButtonId;
    this.moreButtonId = moreButtonId;
  }

  get isActive(): boolean {
    return this._isActive;
  }

  enable(): boolean {
    if (this._isActive) {
      return false;
    }
    this._isActive = true;
    // The body class must land BEFORE overlays are collected: learn-only affordances (the
    // collection shell's slot chips) are display:none outside `.midi-learn-mode`, and the
    // overlay manager skips zero-size widgets at collection time — activating first left
    // them permanently overlay-less (visible but inert).
    document.body.classList.add('midi-learn-mode');
    this.overlayManager?.activate();
    this._toggleMoreMenuButton(true);
    this._bindExitButton();
    document.addEventListener('keydown', this._handleEsc);
    this._onEnter?.();
    return true;
  }

  disable(): boolean {
    if (!this._isActive) {
      return false;
    }
    this._isActive = false;
    this.overlayManager?.deactivate();
    this._toggleMoreMenuButton(false);
    document.body.classList.remove('midi-learn-mode');
    this._unbindExitButton();
    document.removeEventListener('keydown', this._handleEsc);
    this._clearHighlights();
    this._onExit?.();
    return true;
  }

  startLearnForElement(element: HTMLElement | null | undefined): void {
    if (!element) {
      return;
    }
    const id = element.id || element.getAttribute?.('data-value');
    if (!id) {
      console.warn('[MidiLearnUiController] Element missing id/data-value.');
      return;
    }
    if (
      !element.hasAttribute?.('data-automatable') &&
      !element.hasAttribute?.('data-midi-controllable')
    ) {
      console.warn('[MidiLearnUiController] Unknown element type for MIDI Learn:', element);
      return;
    }
    this.highlightWidget(id);
    this._onStartLearn?.(element, id);
  }

  highlightWidget(widgetId: string): void {
    if (!widgetId) {
      return;
    }
    const element = document.getElementById(widgetId);
    if (element) {
      element.classList.add('midi-learn-highlight');
      this._highlightedWidgets.add(widgetId);
    }
  }

  unhighlightWidget(widgetId: string): void {
    if (!widgetId) {
      return;
    }
    const element = document.getElementById(widgetId);
    if (element) {
      element.classList.remove('midi-learn-highlight');
    }
    this._highlightedWidgets.delete(widgetId);
  }

  ensureOverlayForElement(element: HTMLElement): void {
    if (!this._isActive) {
      return;
    }
    this.overlayManager?.ensureOverlayForElement(element);
  }

  refreshOverlays(): void {
    if (!this._isActive) {
      return;
    }
    this.overlayManager?.refresh();
  }

  private readonly _handleEsc = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      this.disable();
    }
  };

  private readonly _handleExit = (event?: Event): void => {
    event?.preventDefault();
    this.disable();
  };

  private _bindExitButton(): void {
    if (!this.exitButtonId) {
      return;
    }
    const exitButton = document.getElementById(this.exitButtonId);
    exitButton?.addEventListener('click', this._handleExit);
  }

  private _unbindExitButton(): void {
    if (!this.exitButtonId) {
      return;
    }
    const exitButton = document.getElementById(this.exitButtonId);
    exitButton?.removeEventListener('click', this._handleExit);
  }

  private _toggleMoreMenuButton(isActive: boolean): void {
    if (!this.moreButtonId) {
      return;
    }
    const moreButton = document.getElementById(this.moreButtonId);
    if (!moreButton) {
      return;
    }
    const buttonIcon = moreButton.querySelector<HTMLElement>('.button-icon');
    const newIconSrc = resolveHerbariumSymbol(isActive ? 'close-dinamic.svg' : 'more.svg');
    const newLabel = isActive ? 'Exit MIDI Learn Mode' : 'More options';
    moreButton.setAttribute('aria-label', newLabel);

    if (isActive) {
      moreButton.classList.add('close-mode');
      moreButton.dataset.originalUiCoreToggle = moreButton.getAttribute('data-ui-core-toggle') || '';
      moreButton.removeAttribute('data-ui-core-toggle');
      moreButton.addEventListener('click', this._handleExit, { once: false });
      const dropdownInstance = (window as UiCoreWindow).uiCore?.Dropdown?.getInstance?.(moreButton);
      dropdownInstance?.hide?.();
    } else {
      moreButton.classList.remove('close-mode');
      const previousToggleValue = moreButton.dataset.originalUiCoreToggle || 'dropdown';
      moreButton.setAttribute('data-ui-core-toggle', previousToggleValue);
      delete moreButton.dataset.originalUiCoreToggle;
      moreButton.removeEventListener('click', this._handleExit);
    }

    this._fetchAndSetSVG(newIconSrc, buttonIcon);
  }

  private _fetchAndSetSVG(src: string, element: HTMLElement | null): void {
    if (!element || !src) {
      return;
    }
    fetchHerbariumSymbol(src)
      .then(({ content, url }: { content: string; url: string }) => {
        const svgElement = parseHerbariumSvg(content, url);
        svgElement.setAttribute('fill', 'currentColor');
        svgElement.setAttribute('role', 'img');
        svgElement.classList.add('icon-svg');
        element.innerHTML = '';
        element.appendChild(svgElement);
      })
      .catch((error: unknown) =>
        console.error(`Error loading SVG from ${resolveHerbariumSymbol(src)}:`, error),
      );
  }

  private _clearHighlights(): void {
    this._highlightedWidgets.forEach((widgetId) => this.unhighlightWidget(widgetId));
    this._highlightedWidgets.clear();
    document.querySelectorAll('.midi-learn-highlight').forEach((element) =>
      element.classList.remove('midi-learn-highlight'),
    );
  }
}
