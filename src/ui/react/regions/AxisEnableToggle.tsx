/**
 * @file src/ui/react/regions/AxisEnableToggle.tsx
 * @description The per-axis enable/disable hexagon toggle, SHARED by the Cosmic LFO panel
 * (cosmic enable — `1cX`, `2cY` …) and the Sensors panel (sensor enable — `1sX`, `2sY` …). Both
 * panels show the SAME control with only a different label, so it lives in ONE place
 * (Bruna: "match them — they should look the same but with different labels"). The label is
 * ALWAYS visible below the hexagon.
 *
 * It is the lib arrow `Switch` toggle (which defaults to a hexagon), in the brilliant ink
 * (no muted `--input` outline, matching the cosmic kicks). Audio wiring is deferred —
 * each consumer passes its own `onToggle` (a `// TODO` no-op for now).
 */
import type { ReactNode } from 'react';
import { Switch } from 'plantasia.space-design/react/arrow';
import { useOrbiterColors, toggleColors } from '../parameters';

export interface AxisEnableToggleProps {
  /** Always-visible label under the hexagon (e.g. `1cX` for cosmic, the LFO it reads, `1sX` for sensors). */
  label: string;
  'aria-label': string;
  /** Controlled on/off state. When provided, the hexagon reflects it (the Cosmic panel drives
   *  it from the `cosmic` surface); omit to leave it uncontrolled (the Sensors panel). */
  value?: boolean;
  /** Fired with the new on/off state. Deferred audio bridge lives in the caller. */
  onToggle?: (on: boolean) => void;
  /** Scoped MIDI-learn attributes (`id` + `data-automatable`) from `useToggle`, spread onto the
   *  underlying Switch so a learned CC can drive the hexagon. Omit for no MIDI. */
  midiProps?: Record<string, string>;
  /**
   * A small BADGE on the hexagon's upper-right edge (never over the label). Used by the SENSORS
   * panel to show whose device is on the axis — a sensor is somebody's actual phone, and with two
   * players "on" alone does not say whose. Passed by that caller rather than built in here, so the
   * Cosmic LFO enable — which is this same control — keeps looking exactly as it did.
   *
   * It does not take the pointer: the hexagon underneath is still the thing you press.
   */
  overlay?: ReactNode;
  /** The `data-tutorial` name a guided tutorial points at this hexagon by. */
  tutorial?: string;
}

export function AxisEnableToggle({
  label,
  'aria-label': ariaLabel,
  value,
  onToggle,
  midiProps,
  overlay,
  tutorial,
}: AxisEnableToggleProps) {
  // Brilliant orbiter primary for both states (off outline + on fill), kept live across
  // theme edits — no muted `--input` grey. See the canvas-widget note in `parameters`.
  const [c1] = useOrbiterColors();
  const toggle = (
    <Switch
      kind="toggle"
      shape="hexagon"
      colors={toggleColors(c1)}
      label={label}
      showLabel
      className="orbiters-react-ui__axis-enable"
      aria-label={ariaLabel}
      data-tutorial={tutorial}
      {...midiProps}
      {...(value === undefined ? {} : { value: value ? 1 : 0 })}
      onValueChange={(v) => onToggle?.(v === 1)}
    />
  );
  if (!overlay) return toggle;
  // The overlay box is pinned to the hexagon, not the whole wrapper: the Switch renders its label
  // underneath, so measuring the wrapper would place the badge off the label instead of the control.
  return (
    <span className="orbiters-react-ui__axis-enable-wrap">
      {toggle}
      <span className="orbiters-react-ui__axis-enable-overlay" aria-hidden="true">{overlay}</span>
    </span>
  );
}
