/**
 * @file src/input/midi/engine/indicators.ts
 * @description The CH/CC badges: which binding of a control is in view, painted on its badge, and the
 * badges (and learn overlays) kept on their controls while learn mode is open.
 */
import { voiceRegistry } from '../../../voice/VoiceRegistry';
import { DEFAULT_DIMENSION_ID, DEFAULT_STACK_ID } from '../uiComponents';
import { bindingLabel } from './binding';
import type { BindingRecord, BindingStore } from './store';
import type { MidiScope } from './scope';
import type { MidiTargetDescriptor } from './targets';

/** What a badge shows. */
export interface BadgeMeta {
  midiCC: number;
  midiChannel: number;
  type: string;
  layerIndex: number;
  stackId: string;
  dimensionId?: string;
  dimensionLabel?: string;
}

/** The badge manager (`ui/midi/MidiIndicatorManager.ts`), as much of it as this drives. */
export interface BadgeView {
  hasIndicator(id: string): boolean;
  markAsMapped(id: string, meta: BadgeMeta): unknown;
  updateIndicator(id: string, meta: Partial<BadgeMeta>): void;
  updateIndicatorForElement(element: Element): void;
  removeIndicator(id: string, options?: { suppressClassRemoval?: boolean }): void;
  setVisibility(visible: boolean): void;
  refreshPositions(): void;
  refreshScopeTints?(): void;
}

export interface IndicatorDeps {
  view: BadgeView;
  store: BindingStore;
  scope: MidiScope;
  element(widgetId: string): HTMLElement | null;
  /** Whether learn mode is open: badges show only then, and track their controls each frame. */
  learning(): boolean;
  /** Re-place the learn overlays (each frame while learning). */
  refreshOverlays(): void;
}

/** A dimension's place and name among the World's, for the badge. */
export function dimensionPresentation(dimensionId: string | null): { index: number; label: string } {
  const list: Array<{ id: string; label?: string }> = voiceRegistry.getActive()?.worldMode?.getAvailableDimensions?.() ?? [];
  const index = dimensionId ? list.findIndex((entry) => entry.id === dimensionId) : -1;
  return { index: Math.max(0, index), label: list[index]?.label ?? dimensionId ?? DEFAULT_DIMENSION_ID };
}

export class MidiIndicators {
  private trackingFrame: number | null = null;

  constructor(private readonly deps: IndicatorDeps) {}

  /**
   * Paint a control's binding in view on its badge (and, for a dimension control, its key on the
   * element), or take the badge off when it has none in view.
   */
  show(widgetId: string, descriptor: MidiTargetDescriptor, element: HTMLElement | null = this.deps.element(widgetId)): void {
    const record = this.deps.store.active(widgetId);
    if (!record) {
      if (descriptor.supportsLayers) element?.removeAttribute?.('data-midi-param-id');
      this.remove(widgetId);
      return;
    }
    let meta: Omit<BadgeMeta, 'midiCC' | 'midiChannel' | 'type'> = { layerIndex: 0, stackId: DEFAULT_STACK_ID };
    if (descriptor.supportsLayers) {
      element?.setAttribute?.('data-midi-param-id', record.key);
      const context = this.deps.scope.stackContextFor(descriptor.voiceId ?? null);
      const presentation = dimensionPresentation(context.dimensionId);
      meta = { layerIndex: presentation.index, dimensionId: context.dimensionId, stackId: context.stackId, dimensionLabel: presentation.label };
    }
    const badge: BadgeMeta = { ...meta, midiCC: record.binding.cc, midiChannel: record.binding.channel, type: bindingLabel(record.binding) };
    if (this.deps.view.hasIndicator(widgetId)) {
      this.deps.view.updateIndicator(widgetId, badge);
      if (element) this.deps.view.updateIndicatorForElement(element);
    } else {
      this.deps.view.markAsMapped(widgetId, badge);
    }
  }

  /**
   * A dimension control was touched: its badge names the dimension that binding is on — also when
   * takeover held the value back, since the badge describes the binding, not the value.
   */
  touched(widgetId: string, record: BindingRecord): void {
    const dimensionId = record.dimensionId || DEFAULT_DIMENSION_ID;
    const presentation = dimensionPresentation(dimensionId);
    this.deps.view.updateIndicator(widgetId, {
      midiCC: record.binding.cc,
      midiChannel: record.binding.channel,
      type: bindingLabel(record.binding),
      layerIndex: presentation.index,
      dimensionId,
      stackId: record.stackId || DEFAULT_STACK_ID,
      dimensionLabel: presentation.label,
    });
  }

  remove(widgetId: string): void {
    this.deps.view.removeIndicator(widgetId);
  }

  /** A control's element is going away: its badge goes too, leaving the element's own classes alone. */
  detach(widgetId: string): void {
    this.deps.view.removeIndicator(widgetId, { suppressClassRemoval: true });
  }

  setVisible(visible: boolean): void {
    this.deps.view.setVisibility(Boolean(visible && this.deps.learning()));
  }

  refreshScopeTints(): void {
    this.deps.view.refreshScopeTints?.();
  }

  /**
   * While learn mode is open, keep every badge and overlay on its control each frame. They are placed
   * off the control's rectangle, and controls move without telling anyone (a panel opening, a
   * waveform laying out, a transition). It stops the moment learn mode ends.
   */
  startTracking(): void {
    if (this.trackingFrame != null || typeof window === 'undefined') return;
    const tick = () => {
      if (!this.deps.learning()) {
        this.trackingFrame = null;
        return;
      }
      this.deps.view.refreshPositions();
      this.deps.refreshOverlays();
      this.trackingFrame = window.requestAnimationFrame(tick);
    };
    this.trackingFrame = window.requestAnimationFrame(tick);
  }

  stopTracking(): void {
    if (this.trackingFrame != null && typeof window !== 'undefined') window.cancelAnimationFrame(this.trackingFrame);
    this.trackingFrame = null;
  }
}
