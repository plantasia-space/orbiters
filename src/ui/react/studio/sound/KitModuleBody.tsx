import { useCallback, useMemo, useRef, useState } from 'react';
import {
  DrumSynthModule, isModuleGlyph, type DrumSynthPad, type DrumSynthSection, type ModulePanelControl, type ModulePanelGroup, type ModulePanelProps,
  type ModuleScreenProps,
} from 'plantasia.space-design/react/module-components';
import { enumOptions, findParam, type KitBody, type KitBodySection, type ModuleManifest, type PanelContext, type ParamValues } from '../../../../audio/modules/schema';
import { noteName } from '../../../../audio/notes/noteNames';

const nn = (pad: number) => String(pad).padStart(2, '0');

/**
 * Every control the panel built, by its parameter's key, its tooltip the parameter's description:
 * the body lays them out its own way.
 */
function controlsByKey(groups: readonly ModulePanelGroup[], manifest: ModuleManifest): Map<string, ModulePanelControl> {
  const all = new Map<string, ModulePanelControl>();
  for (const group of groups) {
    for (const control of [group.hero, ...group.controls, ...(group.pages ?? []).flatMap((page) => [page.hero, ...page.controls])]) {
      const hint = control && findParam(manifest, control.id)?.description;
      if (control) all.set(control.id, hint ? { ...control, hint: `${control.label}: ${hint}` } : control);
    }
  }
  return all;
}

/**
 * A kit drawn by its own body (`kitBody`): the pads, lit by their amp envelopes as they ring, and the
 * Kit and Sound modes. The controls are the panel's own (values, mappings, padlocks), laid out here;
 * the selected pad is editor state, never stored: the host's when it shares it with the kit's screen
 * (`selected`, `onSelect`), else the body's own.
 */
export function KitModuleBody({ body, manifest, values, groups, context, drawerHeight, playing, bypassed, onParam, controlOverlay, onControlMenu, screen, selected: selectedProp, onSelect }: {
  body: KitBody;
  manifest: ModuleManifest;
  values: ParamValues;
  groups: readonly ModulePanelGroup[];
  /** What moves (the strikes still sounding). */
  context?: PanelContext | null;
  drawerHeight: number;
  playing: boolean;
  bypassed: boolean;
  /** A value written to the slot, one undo step. */
  onParam: (key: string, value: string) => void;
  controlOverlay?: ModulePanelProps['controlOverlay'];
  onControlMenu?: ModulePanelProps['onControlMenu'];
  /** The kit's screen, drawn in place of the pad buttons: its taps pick the pad through `onSelect`. */
  screen?: ModuleScreenProps;
  selected?: number;
  onSelect?: (index: number) => void;
}) {
  const [own, setOwn] = useState(0);
  const selected = selectedProp ?? own;
  const setSelected = onSelect ?? setOwn;
  // The latest writer, read when a cell is tapped: the memoized sections never hold an old one.
  const write = useRef(onParam);
  write.current = onParam;
  const controls = useMemo(() => controlsByKey(groups, manifest), [groups, manifest]);
  const pad = selected + 1;

  // A pad glows while its strike rings, with its amp envelope: the feed reads the strikes at the
  // pictures' frame rate (the unit reports each strike and how long it rings).
  const voices = context?.voices;
  // With a screen the pads are its rings, which light themselves: no glow to work out here.
  const glows = screen ? undefined : voices;
  const lit = useMemo(() => {
    const level = new Array<number>(body.pads).fill(0);
    for (const voice of glows ?? []) {
      for (let pad = 1; pad <= body.pads; pad += 1) {
        if (body.key(pad) === voice.key) level[pad - 1] = Math.max(level[pad - 1], body.lit(values, pad, voice.t));
      }
    }
    return level;
  }, [glows, values, body]);

  const pads = useMemo<DrumSynthPad[]>(() => Array.from({ length: body.pads }, (_, i) => ({
    name: body.name(values, i + 1),
    note: noteName(body.key(i + 1)),
    level: lit[i],
  })), [body, values, lit]);

  const section = (s: KitBodySection, keyOf: (key: string) => string): DrumSynthSection => {
    const control = (key: string) => controls.get(keyOf(key));
    const stepKey = s.step ? keyOf(s.step) : null;
    return {
      id: s.id,
      ...(s.title ? { title: s.title } : {}),
      ...(s.glyph && isModuleGlyph(s.glyph) ? { glyph: s.glyph } : {}),
      ...(s.hero && control(s.hero) ? { hero: control(s.hero) } : {}),
      controls: s.keys.flatMap((key) => control(key) ?? []),
      ...(s.tier ? { tier: s.tier } : {}),
      ...(s.rows ? { rows: s.rows } : {}),
      ...(stepKey ? {
        step: {
          id: stepKey,
          label: 'Choke',
          value: String(values[stepKey] ?? ''),
          options: enumOptions(manifest, stepKey).map((option) => ({ value: option.value, text: option.text ?? option.value, caption: option.caption })),
          onChange: (value: string) => write.current(stepKey, value),
        },
      } : {}),
    };
  };
  const rename = useCallback((i: number, name: string) => write.current(`name${nn(i + 1)}`, name || body.defaultName(i + 1)), [body]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const kit = useMemo(() => body.kit.map((s) => section(s, (key) => key)), [body, controls]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sound = useMemo(() => body.sound.map((s) => section(s, (key) => `${key}${nn(pad)}`)), [body, controls, pad, values]);

  return (
    <DrumSynthModule
      pads={pads}
      selected={selected}
      onSelect={setSelected}
      onRename={rename}
      {...(screen ? { screen } : {})}
      nameLength={body.nameLength}
      kit={kit}
      sound={sound}
      drawerHeight={drawerHeight}
      playing={playing}
      disabled={bypassed}
      controlOverlay={controlOverlay}
      onControlMenu={onControlMenu}
    />
  );
}
