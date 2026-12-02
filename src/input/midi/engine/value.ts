/**
 * @file src/input/midi/engine/value.ts
 * @description The shapes a control position takes once it lands: a control's scoped state, and a raw
 * value read off an element that has no range of its own, and the scaling between a MIDI position and
 * a parameter value. Pure.
 */

export interface ScopedValueMetadata {
  componentType?: string | null;
  /** The control's canonical scoped-state shape: knob `{ value }`, param/slider a number, switch a boolean. */
  defaultValue?: unknown;
}

export interface ScopedValueInput {
  rawValue: number;
  normalizedValue: number;
  boolValue: boolean;
}

const finiteOr = (value: number, fallback: number) => (Number.isFinite(value) ? Number(value) : fallback);

/**
 * A position as the control's scoped state keeps it, in the control's own shape (its `defaultValue`
 * template). Undefined when there is no control to shape it for.
 */
export function scopedStateValue(
  metadata: ScopedValueMetadata | null | undefined,
  { rawValue, normalizedValue, boolValue }: ScopedValueInput,
  now: number = Date.now(),
): unknown {
  if (!metadata) return undefined;
  const template = metadata.defaultValue;
  const isObject = !!template && typeof template === 'object' && !Array.isArray(template);
  if (metadata.componentType === 'knob' || (!!template && typeof template === 'object' && 'value' in (template as object))) {
    return { value: finiteOr(rawValue, 0), normalized: finiteOr(normalizedValue, 0), _timestamp: now };
  }
  if (typeof template === 'boolean' || /toggle/i.test(metadata.componentType || '')) return Boolean(boolValue);
  if (Array.isArray(template)) return template.slice();
  if (typeof template === 'number') return finiteOr(rawValue, 0);
  if (isObject) {
    const shape = template as Record<string, unknown>;
    return {
      ...shape,
      value: Number.isFinite(rawValue) ? Number(rawValue) : shape.value ?? rawValue,
      normalized:
        Number.isFinite(normalizedValue) && Object.prototype.hasOwnProperty.call(shape, 'normalized')
          ? Number(normalizedValue)
          : shape.normalized ?? normalizedValue,
      _timestamp: now,
    };
  }
  return Number.isFinite(rawValue) ? Number(rawValue) : rawValue;
}

interface RangedElement {
  min?: unknown;
  max?: unknown;
  value?: unknown;
  getAttribute?: (name: string) => string | null;
}

/**
 * A raw value for an element with no range in its descriptor: across the element's own min/max when it
 * has them, else what it holds now, else the position itself.
 */
export function elementRawValue(element: RangedElement | null | undefined, normalizedValue: number): number {
  if (!element) return normalizedValue;
  const min = Number(element.min ?? element.getAttribute?.('min'));
  const max = Number(element.max ?? element.getAttribute?.('max'));
  if (Number.isFinite(min) && Number.isFinite(max)) return min + normalizedValue * (max - min);
  if (typeof element.value === 'number') return element.value;
  const current = Number(element.value);
  return Number.isFinite(current) ? current : normalizedValue;
}

/*
 * Scaling between a MIDI position (0–1) and a parameter value, in both directions, honouring the
 * parameter's `scale`. A `logarithmic` parameter (the manual Cosmic LFO frequency, 0.001–21 Hz) maps
 * MIDI linearly in log space, `value = min·(max/min)^norm`, so equal CC steps are equal knob-position
 * steps, matching a `log` knob; a linear map would cram the whole bottom half of the knob into the
 * first CC step. Log needs a strictly positive range and falls back to linear otherwise.
 */

export function isLogScale(scale: string | null | undefined, min: number, max: number): boolean {
  return scale === 'logarithmic' && Number.isFinite(min) && Number.isFinite(max) && min > 0 && max > 0 && max !== min;
}

/** MIDI position (0–1) → parameter value. `scale`: 'logarithmic' for log; anything else is linear. */
export function midiNormToValue(norm: unknown, min: number, max: number, scale?: string | null): number {
  const n = Math.min(1, Math.max(0, Number(norm) || 0));
  if (isLogScale(scale, min, max)) return min * Math.pow(max / min, n);
  return min + n * (max - min);
}

/** Parameter value → MIDI position (0–1), the inverse of `midiNormToValue`; null if the inputs are unusable. */
export function valueToMidiNorm(value: unknown, min: number, max: number, scale?: string | null): number | null {
  const v = Number(value);
  if (!Number.isFinite(v) || !Number.isFinite(min) || !Number.isFinite(max) || max === min) return null;
  let norm: number;
  if (isLogScale(scale, min, max)) {
    const clamped = Math.min(max, Math.max(min, v));
    norm = Math.log(clamped / min) / Math.log(max / min);
  } else {
    norm = (v - min) / (max - min);
  }
  return Math.min(1, Math.max(0, norm));
}
