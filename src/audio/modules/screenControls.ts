/**
 * @file src/audio/modules/screenControls.ts
 * @description A screen's own controls, from its manifest's `screen` places: one named control in
 * each corner and crosshairs over the figure (the design library's `corners` and `crosshairs`). A
 * number is dragged on its curve, a two-option switch tapped, any other choice stepped. A place may
 * name a parameter or a slot that several share (Delay's Time: a note value, or milliseconds), and
 * takes whichever applies to the current values. Writes go through the screen's sinks, so the host
 * decides where they land (the rack in the Studio, the running voice in play).
 */
import type { ModuleScreenCorner, ModuleScreenCorners, ModuleScreenCrosshair, ModuleScreenProps } from 'plantasia.space-design/react/module-components';
import {
  cellKeys, enumOptions, findParam, isNumberParam, listParams, switchValues, symlogOf, whenHolds,
  type ModuleDefinition, type ModuleManifest, type ModuleParam, type ModuleScreenPlaces, type NumberParam, type ParamValues,
} from './schema';

type Write = (key: string, value: number | string) => void;
type WriteAll = (changes: Readonly<Record<string, number | string>>) => void;

export interface ScreenControlSinks {
  onParamChange?: Write;
  onParamCommit?: Write;
  onParamsCommit?: WriteAll;
  /** Bypassed: the screen dims; its controls still write, as its knobs do (a module is set up while off). */
  bypassed?: boolean;
  /** A parameter an axis drives belongs to the axis: its control is a reading. */
  mappings?: Readonly<Record<string, unknown>>;
  /** A switch an axis toggle holds belongs to the toggle: its control is a reading too. */
  switches?: Readonly<Record<string, unknown>>;
  /** What the running sound can't play: a locked control is a reading, as its knob is (one held to a range still moves). */
  locks?: Readonly<Record<string, { range?: unknown; reason?: string; hide?: string }>>;
}

const CORNERS = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const;

/**
 * What a screen may write, one rule for its corners and its own handles (bypassed too, as the knobs: a
 * module is set up while off): nothing an axis drives or a toggle holds, nothing locked; a number held to a range (a stream plays forward
 * only) is written within it, as its knob limits it.
 */
export function writability(sinks: ScreenControlSinks): { free: (key: string) => boolean; held: (param: NumberParam, value: number) => number } {
  return {
    free: (key) => !sinks.mappings?.[key] && !sinks.switches?.[key] && !(sinks.locks?.[key] && !sinks.locks[key].range),
    held: (param, value) => {
      const range = sinks.locks?.[param.key]?.range;
      return Array.isArray(range) ? Math.min(Math.max(value, Number(range[0])), Number(range[1])) : value;
    },
  };
}

/**
 * The table row that switches a parameter off right now (its `enable` enum at its first option, Off:
 * FM's D with its Feedback), or null. It does nothing then, so its place on the screen takes no touch.
 */
export function offRow(manifest: ModuleManifest, key: string, values: ParamValues): { label: string } | null {
  for (const group of manifest.groups ?? []) {
    for (const row of group.table?.rows ?? []) {
      if (!row.enable || !row.cells.some((cell) => cellKeys(cell).includes(key))) continue;
      const off = enumOptions(manifest, row.enable)[0]?.value;
      const current = values[row.enable] ?? findParam(manifest, row.enable)?.default;
      if (off !== undefined && String(current) === String(off)) return { label: row.label };
    }
  }
  return null;
}

/** The parameter a place names: of the slot by that name, the one that applies now; else the one with that key. */
export function placeParam(definition: ModuleDefinition, name: string, values: ParamValues): ModuleParam | null {
  const slot = listParams(definition.manifest).map(({ param }) => param).filter((param): param is NumberParam => isNumberParam(param) && param.slot === name);
  return slot.find((param) => whenHolds(param.when, values)) ?? findParam(definition.manifest, name) ?? slot[0] ?? null;
}

/** What a parameter does, as its knob's hint says it: a corner's or an axis's `hint`, when it has one. */
export const hintOf = (param: ModuleParam | null | undefined): { hint?: string } => (param?.description ? { hint: param.description } : {});

/** Where a number stands on its curve, 0 … 1 (as its knob shows it). */
export function positionOf(param: NumberParam, value: number): number {
  const { min, max } = param;
  if (max === min) return 0;
  const v = Math.max(min, Math.min(max, value));
  if (param.curve === 'exp' && min > 0) return Math.log(v / min) / Math.log(max / min);
  if (param.curve === 'symlog' && param.knee) {
    const lo = symlogOf(min, param.knee);
    return (symlogOf(v, param.knee) - lo) / (symlogOf(max, param.knee) - lo);
  }
  return (v - min) / (max - min);
}

/** The number at a position on its curve, on its step. */
export function valueAt(param: NumberParam, at: number): number {
  const { min, max } = param;
  const u = Math.max(0, Math.min(1, at));
  let v: number;
  if (param.curve === 'exp' && min > 0) v = min * (max / min) ** u;
  else if (param.curve === 'symlog' && param.knee) {
    const k = param.knee;
    const lo = symlogOf(min, k);
    const s = lo + u * (symlogOf(max, k) - lo);
    v = Math.sign(s) * k * Math.expm1(Math.abs(s));
  } else v = min + u * (max - min);
  const step = param.type === 'int' ? Math.max(1, param.step ?? 1) : param.step;
  if (step) v = Math.round((v - min) / step) * step + min;
  return Math.max(min, Math.min(max, param.type === 'int' ? Math.round(v) : v));
}

/**
 * A choice stepped by a drag (0 … 1 across its options): each new option is kept as it is reached,
 * the start one too when the drag comes back to it. Null with nowhere to write.
 */
export function choicePick(values: readonly string[], current: string, write: ((value: string) => void) | undefined): ((at: number) => void) | null {
  if (!write) return null;
  let last = current;
  return (at: number) => {
    const next = values[Math.round(Math.max(0, Math.min(1, at)) * (values.length - 1))];
    if (next === undefined || next === last) return;
    last = next;
    write(next);
  };
}

/**
 * A corner for one number a screen picks itself (a selected band's, a mode's): its caption, and, when
 * `live` with somewhere to write and no axis driving it, dragged on its curve. Otherwise a reading.
 */
export function numberCorner(
  manifest: ModuleDefinition['manifest'], key: string, value: number, text: string,
  options: ScreenControlSinks & { mappings?: Readonly<Record<string, unknown>> }, live: boolean, label?: string,
): ModuleScreenCorner {
  const param = findParam(manifest, key);
  const name = label ?? param?.caption ?? key;
  if (!param || !isNumberParam(param) || !live || options.mappings?.[key] || !(options.onParamChange || options.onParamCommit)) return { label: name, value: text, ...hintOf(param) };
  return {
    label: name,
    value: text,
    ...hintOf(param),
    control: {
      kind: 'drag',
      at: positionOf(param, value),
      reset: positionOf(param, Number(param.default)),
      ...(stepsOf(param) ? { steps: stepsOf(param) } : {}),
      ...(options.onParamChange ? { onChange: (at: number) => options.onParamChange!(key, valueAt(param, at)) } : {}),
      ...(options.onParamCommit ? { onCommit: (at: number) => options.onParamCommit!(key, valueAt(param, at)) } : {}),
    },
  };
}

/** A stepped number's count of steps (an int, or a float on a coarse step), for a key press to move one. */
export const stepsOf = (param: NumberParam): number | undefined => {
  const step = param.type === 'int' ? Math.max(1, param.step ?? 1) : param.step;
  const n = step ? Math.round((param.max - param.min) / step) : 0;
  return n > 0 && n <= 100 ? n : undefined;
};

/**
 * The corners and crosshairs the manifest's places name, or null when it names none. `format` reads
 * a number as its knob does; `caption` names a parameter as its knob does.
 */
export function screenControls(
  definition: ModuleDefinition,
  values: ParamValues,
  sinks: ScreenControlSinks,
  format: (param: NumberParam, value: number) => string,
  caption: (param: ModuleParam) => string,
): { corners?: ModuleScreenCorners; cornersInRows?: boolean; crosshairs?: ModuleScreenCrosshair[] } | null {
  const places: ModuleScreenPlaces | undefined = definition.manifest.screen;
  // A screen takes its corners once its design names its right rail or a crosshair, or says its
  // top-left number is its one control; until then it keeps its own captions and readings.
  if (!places || !(places.single || places.rows || places.topRight || places.bottomRight || places.crosshairs?.length)) return null;
  const rows = places.rows === true;
  const manifest = definition.manifest;
  const { free, held } = writability(sinks);
  const numberOf = (param: NumberParam): number => Number(values[param.key] ?? param.default);

  // A control its lock hides (what a stream can't play at all) leaves its place to the lock's word.
  const hidden: { word?: string; reason?: string } = {};
  const corner = (name: string, place: (typeof CORNERS)[number]): ModuleScreenCorner | null => {
    const right = place.endsWith('Right');
    const param = placeParam(definition, name, values);
    if (!param) return null;
    const lock = sinks.locks?.[param.key];
    if (lock?.hide) {
      if (!hidden.word) Object.assign(hidden, { word: lock.hide, reason: lock.reason });
      return null;
    }
    const label = caption(param);
    const off = offRow(manifest, param.key, values);
    const writable = free(param.key) && !off;
    // A locked one says why where its hint shows, as its knob's lock does; so does one its row switches off.
    const hint = lock && !lock.range && lock.reason ? { hint: lock.reason } : off ? { hint: `Off while ${off.label} is off` } : hintOf(param);
    if (isNumberParam(param)) {
      const value = numberOf(param);
      return {
        label,
        value: format(param, value),
        ...hint,
        control: {
          kind: 'drag',
          at: positionOf(param, value),
          reset: positionOf(param, Number(param.default)),
          ...(stepsOf(param) ? { steps: stepsOf(param) } : {}),
          // The left rail's number and meter are the screen's drawing; a right-rail value stands as a ladder.
          ...(right && !rows ? { part: 'ladder' as const } : {}),
          ...(places.momentary?.includes(param.key) ? { momentary: true } : {}),
          ...(writable && sinks.onParamChange ? { onChange: (at: number) => sinks.onParamChange!(param.key, held(param, valueAt(param, at))) } : {}),
          ...(writable && sinks.onParamCommit ? { onCommit: (at: number) => sinks.onParamCommit!(param.key, held(param, valueAt(param, at))) } : {}),
        },
      };
    }
    if (param.type !== 'enum') return null;
    const commit = writable ? sinks.onParamCommit : undefined;
    const options = enumOptions(manifest, param.key);
    const current = String(values[param.key] ?? param.default);
    // Off and on are a switch; any other choice, two options too, is stepped and named.
    const pair = switchValues(manifest, param.key);
    if (pair && String(pair[0]) === 'off' && String(pair[1]) === 'on') {
      const on = current === String(pair[1]);
      return {
        label,
        value: on ? 'on' : 'off',
        ...hint,
        control: { kind: 'switch', on, ...(commit ? { onToggle: () => commit(param.key, String(on ? pair[0] : pair[1])) } : {}) },
      };
    }
    if (!options.length) return null;
    const index = Math.max(0, options.findIndex((o) => o.value === current));
    // An option's word: its name, its text, or a caption that is a word ("Clip"), else the value.
    const word = (o: (typeof options)[number] | undefined) => o?.name ?? o?.text ?? (o?.caption && !o.caption.includes(' · ') ? o.caption : undefined) ?? current;
    // In the caption rows every corner is dragged the same way: a choice in steps, each step kept. So is
    // the left rail's number when it is a choice (FM's Algorithm), which the screen draws; a double-click
    // resets it. Under it, a choice is a list (its dots), as on the right.
    if ((rows || place === 'topLeft') && options.length > 1) {
      const pick = choicePick(options.map((o) => o.value), current, commit ? (v) => commit(param.key, v) : undefined);
      const home = options.findIndex((o) => o.value === String(param.default));
      return {
        label,
        value: word(options[index]),
        ...hint,
        control: {
          kind: 'drag', at: index / (options.length - 1), steps: options.length - 1,
          ...(!rows && home >= 0 ? { reset: home / (options.length - 1) } : {}),
          ...(pick ? { onChange: pick, onCommit: pick } : {}),
        },
      };
    }
    return {
      label,
      value: word(options[index]),
      ...hint,
      control: { kind: 'list', index, count: options.length, ...(commit ? { onPick: (i: number) => commit(param.key, options[i].value) } : {}) },
    };
  };

  const corners: ModuleScreenCorners = {};
  for (const place of CORNERS) {
    const name = places[place];
    const built = name ? corner(name, place) : null;
    if (built) corners[place] = built;
  }
  if (hidden.word) {
    const { word, reason } = hidden;
    const free = (['topRight', 'bottomRight', 'topLeft', 'bottomLeft'] as const).find((place) => !corners[place]);
    if (free) corners[free] = { label: word, ...(reason ? { hint: reason } : {}) };
  }

  const crosshairs: ModuleScreenCrosshair[] = [];
  (places.crosshairs ?? []).forEach((pair, i) => {
    if (!whenHolds(pair.when, values)) return;
    const px = placeParam(definition, pair.x, values);
    const py = placeParam(definition, pair.y, values);
    if (!isNumberParam(px) || !isNumberParam(py)) return;
    // A parameter that runs against its axis (note values, long to short) is read from the far end.
    const flip = (param: NumberParam) => (at: number) => (pair.reverse?.includes(param.key) ? 1 - at : at);
    const fx = flip(px);
    const fy = flip(py);
    const crossFree = free(px.key) && free(py.key);
    const write = (x: number, y: number) => ({ [px.key]: held(px, valueAt(px, fx(x))), [py.key]: held(py, valueAt(py, fy(y))) });
    // An axis's own switch: dimmed while off, flipped on its own (a drag never turns it on).
    const switchOf = (key: string | undefined) => {
      const pair = key ? switchValues(manifest, key) : null;
      if (!key || !pair) return {};
      const on = String(values[key] ?? findParam(manifest, key)?.default) === String(pair[1]);
      const commit = free(key) ? sinks.onParamCommit : undefined;
      return { ...(on ? {} : { off: true }), ...(commit ? { onToggle: () => commit(key, String(on ? pair[0] : pair[1])) } : {}) };
    };
    // A live move sends only the axes whose value it changed: one triangle moves one value.
    const moved = (x: number, y: number) => Object.fromEntries(Object.entries(write(x, y))
      .filter(([key, value]) => value !== numberOf(key === px.key ? px : py)));
    crosshairs.push({
      id: `${i}:${px.key}:${py.key}`,
      x: { at: fx(positionOf(px, numberOf(px))), label: caption(px), ...hintOf(px), ...(stepsOf(px) ? { steps: stepsOf(px) } : {}), ...switchOf(pair.toggle?.x) },
      y: { at: fy(positionOf(py, numberOf(py))), label: caption(py), ...hintOf(py), ...(stepsOf(py) ? { steps: stepsOf(py) } : {}), ...switchOf(pair.toggle?.y) },
      ...(crossFree && sinks.onParamChange ? { onChange: (x: number, y: number) => { for (const [key, value] of Object.entries(moved(x, y))) sinks.onParamChange!(key, value); } } : {}),
      ...(crossFree && sinks.onParamsCommit ? { onCommit: (x: number, y: number) => sinks.onParamsCommit!(write(x, y)) } : {}),
    });
  });

  const any = Object.keys(corners).length > 0 || crosshairs.length > 0;
  return any ? { ...(Object.keys(corners).length ? { corners, ...(rows ? { cornersInRows: true } : {}) } : {}), ...(crosshairs.length ? { crosshairs } : {}) } : null;
}

/**
 * Whether a screen has controls of its own to touch (play's monitor; what a released head keeps on AudioParams): corners, crosshairs, a strip's taps (Solo, Mute,
 * Pre / Post), its sliders (Level, Pan, sends) or handles that write (a list a frame gives is drawn only
 * once measured: such a screen has corners too, as Axis Notes does). An empty list is none; a list a frame gives counts,
 * as what it gives is known only once drawn.
 */
export function screenTakesInput(screen: Pick<ModuleScreenProps, 'corners' | 'crosshairs' | 'taps' | 'sliders' | 'markers'>): boolean {
  const some = (list: unknown) => (Array.isArray(list) ? list.length > 0 : !!list);
  // A handle counts only when it writes: a playhead drawn as a marker is a reading.
  const handles = Array.isArray(screen.markers) && screen.markers.some((m) => !!(m.onValueChange || m.onValueCommit));
  return !!screen.corners || some(screen.crosshairs) || some(screen.taps) || some(screen.sliders) || handles;
}
