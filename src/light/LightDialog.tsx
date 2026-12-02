/**
 * @file src/light/LightDialog.tsx
 * @description The light settings: the lights on the left, and what feeds them on the right (the
 * cabin layer, the window layer, the mix). One dialog per page, opened from the More menu or its
 * key; it edits `lightSettings`, which the follower obeys at once.
 *
 * Loaded only when first opened, and only where light out runs.
 */

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  ColorControl,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
  type CctValue,
  type HsiValue,
} from 'plantasia.space-design/react';
import { AudioSlider, Slider as ArrowSlider, ValueSlider } from 'plantasia.space-design/react/arrow';
import { ModuleScreen, type ModuleScreenSceneFrame, type ModuleScreenSceneItem } from 'plantasia.space-design/react/module-components';
import { Bluetooth, ChevronRight, Lightbulb, Trash2 } from 'lucide-react';
import { getT } from '../i18n/index';
import { attachStudioChromeTheme } from '../ui/studioChromeTheme';
import { voiceRegistry } from '../voice/VoiceRegistry';
import { subscribeHostStar } from '../orbiter/play/setupStar';
import * as CABIN from './cabinFigure';
import { getScreenSeen, watchScreenSeen } from './lightOut';
import { getLightControl, getLightLive, subscribeLightControl, subscribeLightLive, type LightLive } from './lightControl';
import { MAX_LIGHTS, lightRegistry, type LayerArgs, type LightArgs, type LookArgs } from './lightCapabilities';
import {
  COLOUR_FROM,
  COLOUR_MODES,
  DMX_LAYOUTS,
  LEVEL_FROM,
  LIGHT_NAME_MAX,
  LIGHT_RANGES,
  LIGHT_TAKES,
  canOwnLook,
  getLightSettings,
  lookFor,
  orbiterIdOf,
  subscribeLightSettings,
  type LayerName,
  type LightFixture,
  type LightLayer,
  type LightLook,
  type LightOutput,
  type ScreenArea,
} from './lightSettings';

/** The person's chrome theme, as the Studio's dialogs wear it. */
const SURFACE = 'dark orb-studio__portal-surface';
const LABEL = 'text-xs text-muted-foreground';
/** What a swatch shows when there is nothing to read yet (light out just started, nobody playing). */
const UNKNOWN = 'var(--muted)';

const percent = (value: number): string => `${Math.round(value * 100)}%`;
const times = (value: number): string => `×${Math.round(value * 100)}%`;

/** A colour, as a small square: what a light or a layer shows now. */
function Swatch({ color, size = 16, title }: { color: string | undefined; size?: number; title?: string }) {
  return <span aria-hidden title={title} className="rounded-sm" style={{ width: size, height: size, flex: 'none', background: color ?? UNKNOWN }} />;
}

/**
 * One value of what light out shows now, read where it is drawn: only that small part repaints on
 * each tick, never the dialog around it. `pick` answers a string or a number, so an unchanged value
 * is no repaint.
 */
function useLive<T extends string | number | null | undefined>(pick: (live: LightLive) => T): T {
  return useSyncExternalStore(subscribeLightLive, () => pick(getLightLive()), () => pick(getLightLive()));
}

function LiveSwatch({ pick, title }: { pick: (live: LightLive) => string | undefined; title?: string }) {
  return <Swatch color={useLive(pick)} title={title} />;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    // The label column fits the longest word it holds (Universo, Dirección) instead of cutting it.
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(56px, max-content) minmax(0, 1fr)', gap: 8, alignItems: 'center' }}>
      <span className={LABEL}>{label}</span>
      {/* Wraps: in a narrow window the slider drops under its choice instead of being squeezed out. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', minWidth: 0 }}>{children}</div>
    </div>
  );
}

/**
 * A part of the dialog: no border. A wash of the text colour sets it apart from what it sits on, so
 * each layer in (panel, card, what folds inside a card) is one step nearer the text: lighter on a
 * dark theme, darker on a light one.
 */
const RAISED = 'rounded-md bg-foreground/5';

function Panel({ title, lead, action, children }: { title: string; lead?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className={RAISED} style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        {lead}
        <span className="text-sm font-medium" style={{ flex: '1 1 auto', minWidth: 0 }}>{title}</span>
        {action}
      </div>
      {children}
    </section>
  );
}

function Choice<T extends string>({ label, value, options, text, onChange }: {
  label: string;
  value: T;
  options: readonly T[];
  text: (option: T) => string;
  onChange: (next: T) => void;
}) {
  return (
    <Select value={value} onValueChange={(next: string) => onChange(next as T)}>
      <SelectTrigger aria-label={label} style={{ flex: '1 1 120px', maxWidth: 170, minWidth: 0 }}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className={SURFACE}>
        {options.map((option) => (
          <SelectItem key={option} value={option}>{text(option)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Fader({ label, value, range, step, precision = 0, format, onChange }: {
  label: string;
  value: number;
  range: readonly [number, number];
  step: number;
  precision?: number;
  format?: (value: number) => string;
  onChange: (next: number) => void;
}) {
  return (
    <div style={{ flex: '1 1 170px', minWidth: 0 }}>
      <ValueSlider
        label={label}
        value={value}
        min={range[0]}
        max={range[1]}
        step={step}
        precision={precision}
        format={format}
        onValueChange={onChange}
        // A release repeats the last value: only a value typed in the box is news here.
        onValueCommit={(next: number) => { if (next !== value) onChange(next); }}
      />
    </div>
  );
}

/** Where on the picture the layer looks: a small picture of the screen, tinted with what the area shows. */
function AreaPicture({ name, area }: { name: LayerName; area: ScreenArea }) {
  const width = 112;
  const height = 63;
  const side = Math.max(4, height * area.size);
  // What the area shows right now, colour and brightness as read: a small monitor of the input.
  const seen = useSyncExternalStore(watchScreenSeen, () => getScreenSeen(name), () => null);
  const channel = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 255);
  const colour = seen ? `rgb(${channel(seen.r)}, ${channel(seen.g)}, ${channel(seen.b)})` : undefined;
  return (
    <div className="rounded-md bg-muted" aria-hidden style={{ position: 'relative', width, height, flex: 'none', overflow: 'hidden' }}>
      {/* The whole picture takes a wash of the colour read, so the input is seen at a glance. */}
      {colour ? <div style={{ position: 'absolute', inset: 0, background: colour, opacity: 0.35 }} /> : null}
      <div
        style={{
          position: 'absolute',
          width: side,
          height: side,
          left: width * area.x - side / 2,
          top: height * area.y - side / 2,
          border: '1px dashed currentColor',
          background: colour,
        }}
      />
    </div>
  );
}

/**
 * The dialog's own calls, through the same light actions an assistant uses. A call refused (light
 * out stopped while the dialog was closing) changes nothing, and the controls still show the truth.
 */
const UI = { source: 'ui' } as const;
function act(name: string, args: Record<string, unknown>): void {
  try {
    lightRegistry.invokeSync(name, args, UI);
  } catch (err) {
    // Refused (light out stopped, a value out of range, or a guard said no): nothing changed. Anything else is a bug.
    const code = (err as { code?: unknown })?.code;
    if (code !== 'UNAVAILABLE' && code !== 'PRECHECK_FAILED' && code !== 'VALIDATION') throw err;
  }
}
const setLook = (change: LookArgs): void => act('light.setLook', { ...change });
const AREA_ARG = { x: 'areaX', y: 'areaY', size: 'areaSize' } as const;

/** The star of the scene: a swatch of its colour and its temperature, as the layer takes it. */
function StarNow({ name }: { name: LayerName }) {
  const t = getT();
  const starK = useLive((live) => live.starK);
  const color = useLive((live) => live.layers[name]?.color);
  return (
    <span className={LABEL} style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 120px', minWidth: 0 }}>
      <Swatch color={starK ? color : undefined} />
      {starK ? t('light.starNow', { kelvin: Math.round(starK) }) : t('light.noStar')}
    </span>
  );
}

/** A level that follows an input: the slider sets how much of it, its track shows what comes in now. */
function InputLevel({ name, amount, onChange }: { name: LayerName; amount: number; onChange: (next: number) => void }) {
  const t = getT();
  const color = useLive((live) => live.layers[name]?.color);
  return (
    <div style={{ flex: '1 1 170px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
      <div style={{ flex: '1 1 auto', minWidth: 0 }}>
        <AudioSlider
          aria-label={t('light.level')}
          scale="linear"
          accent={color ?? 'var(--success)'}
          source={() => getLightLive().layers[name]?.input ?? 0}
          value={amount}
          min={LIGHT_RANGES.amount[0]}
          max={LIGHT_RANGES.amount[1]}
          step={0.01}
          onValueChange={onChange}
        />
      </div>
      <span className={LABEL} style={{ flex: 'none', minWidth: 44, textAlign: 'right' }}>{times(amount)}</span>
    </div>
  );
}

function LayerPanel({ name, layer }: { name: LayerName; layer: LightLayer }) {
  const t = getT();
  const edit = (change: Omit<LayerArgs, 'layer'>): void => act('light.setLayer', { layer: name, ...change });
  const { colour, level, area } = layer;
  const onScreen = colour.from === 'screen' || level.from === 'screen';
  return (
    <Panel
      title={t(`light.layers.${name}`)}
      lead={<LiveSwatch pick={(live) => (layer.on ? live.layers[name]?.color : undefined)} title={t('light.now')} />}
      action={<Switch checked={layer.on} onCheckedChange={(on: boolean) => edit({ on })} aria-label={t(`light.layers.${name}`)} />}
    >
      <Row label={t('light.colour')}>
        <Choice
          label={t('light.colour')}
          value={colour.from}
          options={COLOUR_FROM}
          text={(option) => t(`light.colourFrom.${option}`)}
          onChange={(next) => edit({ colourFrom: next })}
        />
        {colour.from === 'picked' ? (
          <ToggleGroup
            type="single"
            variant="segmentedOutline"
            size="sm"
            aria-label={t('light.modeLabel')}
            value={colour.mode}
            onValueChange={(next: string) => next && edit({ colourMode: next as LightLayer['colour']['mode'] })}
          >
            {COLOUR_MODES.map((mode) => (
              <ToggleGroupItem key={mode} value={mode}>{t(`light.mode.${mode}`)}</ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : colour.from === 'star' ? (
          // The star's own colour and temperature, as the light takes it.
          <StarNow name={name} />
        ) : (
          <span className={LABEL} style={{ flex: '1 1 120px', minWidth: 0 }}>{t(`light.colourNote.${colour.from}`)}</span>
        )}
      </Row>
      {colour.from === 'picked' && colour.mode === 'cct' ? (
        <ColorControl
          mode="cct"
          hideLabel
          kelvin={colour.kelvin}
          gm={colour.gm}
          range={LIGHT_RANGES.kelvin as [number, number]}
          labels={{ temperature: t('light.kelvin'), gm: t('light.gm') }}
          onValueChange={({ kelvin, gm }: CctValue) => edit({ kelvin, gm })}
          // A release repeats the last value: only a preset or a typed value is news here.
          onValueCommit={({ kelvin, gm }: CctValue) => { if (kelvin !== colour.kelvin || gm !== colour.gm) edit({ kelvin, gm }); }}
        />
      ) : null}
      {colour.from === 'picked' && colour.mode === 'hsi' ? (
        <ColorControl
          mode="hsi"
          hideLabel
          hue={colour.hue}
          saturation={colour.saturation}
          labels={{ hue: t('light.hue'), saturation: t('light.saturation') }}
          onValueChange={({ hue, saturation }: HsiValue) => edit({ hue, saturation })}
          onValueCommit={({ hue, saturation }: HsiValue) => { if (hue !== colour.hue || saturation !== colour.saturation) edit({ hue, saturation }); }}
        />
      ) : null}
      <Row label={t('light.level')}>
        <Choice
          label={t('light.level')}
          value={level.from}
          options={LEVEL_FROM}
          text={(option) => t(`light.levelFrom.${option}`)}
          // A level that is set runs to full; a multiplier may pass it. The action keeps it sane.
          onChange={(next) => edit({ levelFrom: next })}
        />
        {level.from === 'set' ? (
          <Fader label={t('light.level')} value={level.amount} range={[0, 1]} step={0.01} precision={2} format={percent} onChange={(next) => edit({ amount: next })} />
        ) : (
          <InputLevel name={name} amount={level.amount} onChange={(next) => edit({ amount: next })} />
        )}
      </Row>
      {onScreen ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start', minWidth: 0 }}>
          <AreaPicture name={name} area={area} />
          <div style={{ flex: '1 1 200px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {(['x', 'y', 'size'] as const).map((key) => (
              <Row key={key} label={t(`light.area.${key}`)}>
                <Fader label={t(`light.area.${key}`)} value={area[key]} range={LIGHT_RANGES[key]} step={0.01} precision={2} format={percent} onChange={(next) => edit({ [AREA_ARG[key]]: next })} />
              </Row>
            ))}
          </div>
        </div>
      ) : null}
    </Panel>
  );
}

/** Where a light's state goes, as one choice: the lamp, or DMX by its protocol. */
const OUTPUT_KINDS = ['bluetooth', 'sacn', 'artnet'] as const;
type OutputKind = (typeof OUTPUT_KINDS)[number];
const kindOf = (output: LightOutput): OutputKind => (output.kind === 'dmx' ? output.protocol : 'bluetooth');

/** The output a light gets when its kind is picked: a DMX light keeps its place, its universe held in range. */
function outputFor(kind: OutputKind, from: LightOutput): Record<string, unknown> {
  if (kind === 'bluetooth') return { kind: 'bluetooth' };
  const dmx = from.kind === 'dmx' ? from : { universe: 1, address: 1, layout: 'rgb' as const };
  return { ...dmx, kind: 'dmx', protocol: kind, universe: kind === 'sacn' ? Math.max(1, dmx.universe) : dmx.universe };
}

/** How many channels each DMX layout takes. */
const LAYOUT_CHANNELS: Record<string, number> = { dimmer: 1, rgb: 3, 'dimmer-rgb': 4, rgbw: 4, 'dimmer-cct': 2 };

/** A light added where the app drives DMX: an sACN RGB light in universe 1, just after the DMX lights already there. */
function newDmxLight(lights: readonly LightFixture[]): Record<string, unknown> {
  const next = lights.reduce((at, { output }) => (output.kind === 'dmx' && output.universe === 1 ? Math.max(at, output.address + LAYOUT_CHANNELS[output.layout]) : at), 1);
  return { kind: 'dmx', protocol: 'sacn', universe: 1, address: Math.min(next, 510), layout: 'rgb' };
}

/** Statuses that mean the light is working; any other is worth a look. */
const TONE: Record<string, 'positive' | 'info' | 'neutral'> = { ready: 'positive', connecting: 'info', idle: 'neutral' };

/**
 * A field that is said when it is left (or on Enter), not on every key: an address half typed is not
 * an address. A value the light action refuses goes back to what the light has.
 */
function Field({ label, value, placeholder, numeric, onCommit }: {
  label: string;
  value: string;
  placeholder?: string;
  numeric?: boolean;
  onCommit: (text: string) => void;
}) {
  return (
    <Input
      // A new value from the light (or a refused one) starts the field over.
      key={value}
      aria-label={label}
      defaultValue={value}
      placeholder={placeholder}
      inputMode={numeric ? 'numeric' : undefined}
      style={{ flex: '1 1 90px', maxWidth: 170, minWidth: 0 }}
      onBlur={(event: React.FocusEvent<HTMLInputElement>) => {
        const text = event.currentTarget.value.trim();
        if (text === value) return;
        onCommit(text);
        event.currentTarget.value = value;
      }}
      onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}

/** The light's name, said in place: a click turns it into a field, Enter or leaving it saves it. */
function LightName({ name, fallback, onRename }: { name: string | undefined; fallback: string; onRename: (next: string) => void }) {
  const t = getT();
  const [editing, setEditing] = useState(false);
  const shown = name ?? fallback;
  if (!editing) {
    return (
      <Button variant="ghost" size="sm" fit="truncate" aria-label={t('light.rename', { name: shown })} onClick={() => setEditing(true)} style={{ flex: '0 1 auto', minWidth: 0, justifyContent: 'flex-start', paddingInline: 4 }}>
        {shown}
      </Button>
    );
  }
  return (
    <Input
      autoFocus
      data-light-name=""
      aria-label={t('light.nameLabel')}
      defaultValue={name ?? ''}
      placeholder={fallback}
      maxLength={LIGHT_NAME_MAX}
      style={{ flex: '1 1 auto', minWidth: 0, height: 28 }}
      onBlur={(event: React.FocusEvent<HTMLInputElement>) => {
        const text = event.currentTarget.value.trim();
        setEditing(false);
        // Emptied: the name goes, and the light is called after its output again.
        if (text !== (name ?? '')) onRename(text);
      }}
      onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        // Escape gives the name back (the dialog stays: see `keepWhileNaming`).
        if (event.key === 'Escape') {
          event.currentTarget.value = name ?? '';
          event.currentTarget.blur();
        }
      }}
    />
  );
}

/** Where the light is: set once (protocol, universe, address, layout), then folded out of sight. */
function Connection({ light, outputs }: { light: LightFixture; outputs: readonly string[] }) {
  const t = getT();
  const [open, setOpen] = useState(false);
  const edit = (change: Omit<LightArgs, 'id'>): void => act('light.setLight', { id: light.id, ...change });
  const { output } = light;
  const setDmx = (change: Record<string, unknown>): void => edit({ output: { ...output, ...change } });
  const whole = (text: string): number | string => (/^\d+$/.test(text) ? Number(text) : text);
  // DMX is offered where the desktop app drives it; a DMX light saved elsewhere still shows as it is.
  const kinds = OUTPUT_KINDS.filter((kind) => kind === 'bluetooth' || outputs.includes('dmx') || kindOf(output) === kind);
  const summary = output.kind === 'dmx'
    ? t('light.dmxName', { protocol: t(`light.outputKind.${output.protocol}`), universe: output.universe, address: output.address })
    : t('light.outputKind.bluetooth');
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={RAISED} style={{ minWidth: 0 }}>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" fit="truncate" aria-expanded={open} style={{ width: '100%', justifyContent: 'flex-start', gap: 6 }}>
          <ChevronRight size={14} aria-hidden style={{ transform: open ? 'rotate(90deg)' : undefined, flex: 'none' }} />
          <span>{t('light.connection')}</span>
          <span className={LABEL} style={{ marginLeft: 'auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{summary}</span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 8px 8px', minWidth: 0 }}>
          <Row label={t('light.output')}>
            <Choice label={t('light.output')} value={kindOf(output)} options={kinds} text={(option) => t(`light.outputKind.${option}`)} onChange={(next) => edit({ output: outputFor(next, output) })} />
          </Row>
          {output.kind === 'dmx' ? (
            <>
              <Row label={t('light.layout')}>
                <Choice label={t('light.layout')} value={output.layout} options={DMX_LAYOUTS} text={(option) => t(`light.layouts.${option}`)} onChange={(layout) => setDmx({ layout })} />
              </Row>
              <Row label={t('light.universe')}>
                <Field label={t('light.universe')} value={String(output.universe)} numeric onCommit={(text) => setDmx({ universe: whole(text) })} />
              </Row>
              <Row label={t('light.address')}>
                <Field label={t('light.address')} value={String(output.address)} numeric onCommit={(text) => setDmx({ address: whole(text) })} />
              </Row>
              <Row label={t('light.target')}>
                <Field
                  label={t('light.target')}
                  value={output.target ?? ''}
                  placeholder={t(`light.targetDefault.${output.protocol}`)}
                  // Emptied: the protocol's own default (multicast, broadcast).
                  onCommit={(text) => {
                    const { target: _was, ...rest } = output;
                    edit({ output: text ? { ...rest, target: text } : rest });
                  }}
                />
              </Row>
              {output.layout === 'dimmer-cct' ? (
                <Row label={t('light.warmK')}>
                  <Field label={t('light.warmK')} value={String(output.warmK ?? 2700)} numeric onCommit={(text) => setDmx({ warmK: whole(text) })} />
                  <Field label={t('light.coolK')} value={String(output.coolK ?? 6500)} numeric onCommit={(text) => setDmx({ coolK: whole(text) })} />
                </Row>
              ) : null}
            </>
          ) : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * One light, as a card that folds. Folded: what it shows now, its name, its level and its switch, with
 * a level bar in its colour. Unfolded: what it takes, its status when it needs a look, where it is,
 * and identify, hold and remove.
 */
/** A light's level, as a bar in the colour it shows now: brighter as it goes up. */
function LightLevel({ light, onChange }: { light: LightFixture; onChange: (next: number) => void }) {
  const t = getT();
  const color = useLive((live) => (light.on ? live.lights[light.id]?.color : undefined));
  return (
    <ArrowSlider
      aria-label={t('light.intensity')}
      value={light.intensity}
      min={0}
      max={1}
      step={0.01}
      gradient
      colors={`${color ?? 'var(--muted-foreground)'};var(--muted);var(--foreground);var(--foreground);var(--muted)`}
      onValueChange={onChange}
    />
  );
}

function LightCard({ light, outputs, status, held, removable }: {
  light: LightFixture;
  outputs: readonly string[];
  status: string | undefined;
  held: boolean;
  removable: boolean;
}) {
  const t = getT();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const edit = (change: Omit<LightArgs, 'id'>): void => act('light.setLight', { id: light.id, ...change });
  const { output } = light;
  const fallback = output.kind === 'dmx'
    ? t('light.dmxName', { protocol: t(`light.outputKind.${output.protocol}`), universe: output.universe, address: output.address })
    : t('light.studioLight');
  const name = light.name ?? fallback;
  // A problem shows even on a held light; otherwise a held light says so. A light working says nothing.
  const shownStatus = held && (!status || TONE[status]) ? 'held' : status;
  // Folded, only what needs a look shows (a problem, or a light held): connecting and ready say nothing.
  const needsLook = Boolean(shownStatus && !TONE[shownStatus]);
  const help = status && ['blocked', 'unsupported', 'second-lamp'].includes(status) ? t(`light.statusHelp.${status}`) : null;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={RAISED} style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={t(open ? 'light.fold' : 'light.unfold', { name })} style={{ width: 24, height: 24, flex: 'none' }}>
            <ChevronRight size={14} aria-hidden style={{ transform: open ? 'rotate(90deg)' : undefined }} />
          </Button>
        </CollapsibleTrigger>
        <LiveSwatch pick={(live) => (light.on ? live.lights[light.id]?.color : undefined)} title={t('light.now')} />
        <LightName name={light.name} fallback={fallback} onRename={(next) => edit({ name: next })} />
        {output.kind === 'bluetooth' ? <Bluetooth size={14} aria-label={t('light.outputKind.bluetooth')} style={{ flex: 'none' }} className="text-muted-foreground" /> : null}
        {needsLook && !open ? <Badge tone={shownStatus === 'held' ? 'info' : 'warning'} fit="truncate">{t(`light.status.${shownStatus}`, { defaultValue: shownStatus })}</Badge> : null}
        <span className={LABEL} style={{ marginLeft: 'auto', flex: 'none', minWidth: 36, textAlign: 'right' }}>{percent(light.intensity)}</span>
        <Switch checked={light.on} onCheckedChange={(on: boolean) => edit({ on })} aria-label={name} />
      </div>
      {/* The level bar, in the colour the light shows now. */}
      <div style={{ paddingLeft: 30, minWidth: 0 }}>
        <LightLevel light={light} onChange={(next) => edit({ intensity: next })} />
      </div>
      <CollapsibleContent>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingLeft: 30, minWidth: 0 }}>
          <Row label={t('light.takes')}>
            <ToggleGroup
              type="single"
              variant="segmentedOutline"
              size="sm"
              aria-label={t('light.takes')}
              value={light.takes}
              onValueChange={(next: string) => next && edit({ takes: next as LightFixture['takes'] })}
            >
              {LIGHT_TAKES.map((option) => (
                <ToggleGroupItem key={option} value={option}>{t(`light.takesOptions.${option}`)}</ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Row>
          {shownStatus && TONE[shownStatus] !== 'neutral' ? (
            <Row label={t('light.statusLabel')}>
              <Badge tone={TONE[shownStatus] ?? (held ? 'info' : 'warning')} fit="truncate">{t(`light.status.${shownStatus}`, { defaultValue: shownStatus })}</Badge>
            </Row>
          ) : null}
          {help ? <span className={LABEL}>{help}</span> : null}
          <Connection light={light} outputs={outputs} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', minWidth: 0 }}>
            <Button variant="outline" size="sm" fit="truncate" onClick={() => act('light.identify', { id: light.id })}>{t('light.identify')}</Button>
            <Toggle variant="outline" size="sm" fit="truncate" pressed={held} onPressedChange={(hold: boolean) => act('light.hold', { id: light.id, hold })}>{t('light.hold')}</Toggle>
            {removable ? (
              // Apart from the rest, and asked twice: a light removed takes its connection with it.
              <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, minWidth: 0 }}>
                {removing ? (
                  <>
                    <Button variant="ghost" size="sm" fit="truncate" onClick={() => setRemoving(false)}>{t('light.keep')}</Button>
                    <Button variant="destructive" size="sm" fit="truncate" onClick={() => act('light.removeLight', { id: light.id })}>{t('light.remove')}</Button>
                  </>
                ) : (
                  <Button variant="ghost" size="icon" className="text-destructive" aria-label={t('light.removeNamed', { name })} onClick={() => setRemoving(true)} style={{ width: 28, height: 28 }}>
                    <Trash2 size={14} aria-hidden />
                  </Button>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * Escape in the name field ends the renaming, not the dialog. The dialog hears the key on the
 * document before the field does, so it is told here rather than stopped from the field.
 */
const keepWhileNaming = (event: KeyboardEvent): void => {
  if ((event.target as Element | null)?.closest?.('[data-light-name]')) event.preventDefault();
};

/**
 * The Orbiter being played changes with the focus, and without it: a voice finishes loading, a
 * stage swaps its Orbiter. Both end in a new star for the scene, which the follower listens to as
 * well. One function for good, so the dialog subscribes once, not on every render.
 */
const subscribePlaying = (listener: () => void): (() => void) => {
  const releases = [voiceRegistry.onActiveChange(listener), subscribeHostStar(() => listener())];
  return () => releases.forEach((release) => release());
};
const getPlaying = (): string | null => orbiterIdOf(voiceRegistry.getActive());

/**
 * The picture of what the two layers light, each part in ONE colour so they are told apart: the
 * cabin's lamps in what the cabin layer shows, the window (the dome's glass and frame) in what the
 * window layer shows. The sun outside is neither: it is the star of the scene, in the star's own
 * colour, whichever layer takes its colour from the star. The planet stays plain lines. Grey until
 * a colour is known. The still lines first, the lit shapes over them. One function for good, so
 * the screen draws it once per size.
 */
const CABIN_INK = 'var(--light-cabin, var(--muted-foreground))';
const WINDOW_INK = 'var(--light-window, var(--muted-foreground))';
const STAR_INK = 'var(--light-star, var(--muted-foreground))';
const cabinScene = ({ unit }: ModuleScreenSceneFrame): readonly ModuleScreenSceneItem[] => [
  ...CABIN.FAINT.map((pts): ModuleScreenSceneItem => ({ pts, ink: 'muted' })),
  ...CABIN.OUTLINE.map((pts): ModuleScreenSceneItem => ({ pts })),
  { pts: CABIN.DOME.glass, close: true, ink: 'none', fill: WINDOW_INK, fillOp: 0.12 },
  { pts: CABIN.DOME.outline, ink: WINDOW_INK },
  ...CABIN.RAYS.map((pts): ModuleScreenSceneItem => ({ pts, ink: STAR_INK })),
  { c: CABIN.SUN.c, r: CABIN.SUN.r * unit, ink: 'none', fill: STAR_INK },
  ...CABIN.LAMPS.map(({ c, r }): ModuleScreenSceneItem => ({ c, r: r * unit, ink: 'none', fill: CABIN_INK })),
];

/**
 * The cabin figure on a screen, lit in what each layer shows now and the star's own colour. The
 * live colours are written straight onto the screen's box as CSS values: a colour that moves many times a second
 * repaints the picture and renders nothing.
 */
const CabinScreen = memo(function CabinScreen({ cabinOn, windowOn, cabinFrom, windowFrom }: {
  cabinOn: boolean;
  windowOn: boolean;
  /** Where each layer's colour comes from, as words. */
  cabinFrom: string;
  windowFrom: string;
}) {
  const t = getT();
  const box = useRef<HTMLDivElement | null>(null);
  // Before the first paint, so the picture opens in its colours; then only a colour that changed is written.
  useLayoutEffect(() => {
    const said: Record<string, string | undefined> = {};
    const set = (name: string, color: string | undefined): void => {
      if (said[name] === color) return;
      said[name] = color;
      if (color) box.current?.style.setProperty(name, color);
      else box.current?.style.removeProperty(name);
    };
    const paint = (): void => {
      const { layers, starColor } = getLightLive();
      set('--light-cabin', cabinOn ? layers.cabin?.color : undefined);
      set('--light-window', windowOn ? layers.window?.color : undefined);
      set('--light-star', starColor ?? undefined);
    };
    // A layer switched off since the last run of this effect: its colour goes.
    for (const name of ['--light-cabin', '--light-window', '--light-star']) box.current?.style.removeProperty(name);
    paint();
    return subscribeLightLive(paint);
  }, [cabinOn, windowOn]);
  const readouts = useMemo(() => [
    { label: t('light.layers.cabin'), value: cabinFrom },
    { label: t('light.layers.window'), value: windowFrom },
  ], [t, cabinFrom, windowFrom]);
  return (
    <div ref={box} style={{ minWidth: 0 }}>
      <ModuleScreen
        readOnly
        aria-label={`${t('light.layers.cabin')} · ${t('light.layers.window')}`}
        plotHeight={115}
        scene={cabinScene}
        // Each layer by name, and where its colour comes from.
        readouts={readouts}
      />
    </div>
  );
});

let shown = false;
const openListeners = new Set<() => void>();
const subscribeOpen = (listener: () => void): (() => void) => {
  openListeners.add(listener);
  return () => {
    openListeners.delete(listener);
  };
};
const show = (next: boolean): void => {
  shown = next;
  openListeners.forEach((listener) => listener());
};

/** The mix, painted from the cabin's colour now to the window's: where the knob sits is the light it makes. */
function MixTrack({ look, onChange }: { look: LightLook; onChange: (next: number) => void }) {
  const t = getT();
  const cabin = useLive((live) => (look.layers.cabin.on ? live.layers.cabin?.color : undefined)) ?? UNKNOWN;
  const windowColour = useLive((live) => (look.layers.window.on ? live.layers.window?.color : undefined)) ?? UNKNOWN;
  return <ArrowSlider aria-label={t('light.mix')} value={look.mix} min={0} max={1} step={0.01} trackColors={[cabin, windowColour]} onValueChange={onChange} />;
}

function LightDialog() {
  const open = useSyncExternalStore(subscribeOpen, () => shown, () => false);
  const settings = useSyncExternalStore(subscribeLightSettings, getLightSettings, getLightSettings);
  // The Orbiter being played: the one whose look is shown, and may be made its own.
  const playing = useSyncExternalStore(subscribePlaying, getPlaying, () => null);
  // Only an Orbiter the platform holds can carry a look of its own.
  const orbiterId = canOwnLook(playing) ? playing : null;
  const own = Boolean(orbiterId && settings.looks[orbiterId]);
  const look = lookFor(settings, orbiterId);
  const control = useSyncExternalStore(subscribeLightControl, getLightControl, getLightControl);
  const t = getT();
  // The person's chrome, not the Orbiter's content: their Plantasia Space theme paints it.
  useEffect(() => {
    if (!open) return undefined;
    const anchor = document.createElement('span');
    anchor.hidden = true;
    document.body.append(anchor);
    const detach = attachStudioChromeTheme(anchor);
    return () => {
      detach();
      anchor.remove();
    };
  }, [open]);
  const container = (typeof document !== 'undefined' ? document.fullscreenElement : null) as HTMLElement | null;
  return (
    <Dialog open={open} onOpenChange={show}>
      <DialogContent className={SURFACE} container={container ?? undefined} onEscapeKeyDown={keepWhileNaming} style={{ maxWidth: 820, maxHeight: '90dvh', overflowY: 'auto' }}>
        <DialogHeader>
          <DialogTitle style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Lightbulb size={18} aria-hidden />
            {t('light.title')}
          </DialogTitle>
          <DialogDescription>{t('light.description')}</DialogDescription>
        </DialogHeader>
        {/* Two columns, the lights and what feeds them; one under the other when the window is narrow. */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'stretch', minWidth: 0 }}>
          {/* As tall as the column beside it, whatever it holds. */}
          <section aria-label={t('light.lights')} style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span className="text-sm font-medium" style={{ flex: '1 1 auto', minWidth: 0 }}>{t('light.lights')}</span>
              {settings.lights.length < MAX_LIGHTS ? (
                <Button variant="outline" size="sm" fit="truncate" onClick={() => act('light.addLight', control.outputs.includes('dmx') ? { output: newDmxLight(settings.lights) } : {})}>{t('light.addLight')}</Button>
              ) : null}
            </div>
            {settings.lights.map((light) => (
              <LightCard
                key={light.id}
                light={light}
                outputs={control.outputs}
                status={control.status[light.id]}
                held={control.held.includes(light.id)}
                removable={settings.lights.length > 1}
              />
            ))}
          </section>
          <div style={{ flex: '2 1 340px', display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
            <CabinScreen
              cabinOn={look.layers.cabin.on}
              windowOn={look.layers.window.on}
              cabinFrom={t(`light.colourFrom.${look.layers.cabin.colour.from}`)}
              windowFrom={t(`light.colourFrom.${look.layers.window.colour.from}`)}
            />
            {/* Whose look this is: every Orbiter's (the default), or only the one being played. */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', minWidth: 0 }}>
              <span className={LABEL}>{t('light.scope.label')}</span>
              <ToggleGroup
                type="single"
                variant="segmentedOutline"
                size="sm"
                aria-label={t('light.scope.label')}
                value={own ? 'orbiter' : 'everywhere'}
                disabled={!orbiterId}
                onValueChange={(next: string) => { if (next && orbiterId) setLook({ ownLook: next === 'orbiter' }); }}
              >
                <ToggleGroupItem value="everywhere">{t('light.scope.everywhere')}</ToggleGroupItem>
                <ToggleGroupItem value="orbiter">{t('light.scope.orbiter')}</ToggleGroupItem>
              </ToggleGroup>
              {own && orbiterId ? (
                <Button variant="outline" size="sm" onClick={() => setLook({ useEverywhere: true })}>{t('light.scope.useEverywhere')}</Button>
              ) : null}
            </div>
            <LayerPanel name="cabin" layer={look.layers.cabin} />
            <LayerPanel name="window" layer={look.layers.window} />
            <Panel title={t('light.mix')} action={<span className={LABEL}>{percent(look.mix)}</span>}>
              {/* Painted from the cabin's colour to the window's: where the knob sits is the light the mix makes. */}
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', minWidth: 0 }}>
                <span className={LABEL} style={{ flex: 'none' }}>{t('light.layers.cabin')}</span>
                <div style={{ flex: '1 1 auto', minWidth: 0 }}>
                  <MixTrack look={look} onChange={(next) => setLook({ mix: next })} />
                </div>
                <span className={LABEL} style={{ flex: 'none' }}>{t('light.layers.window')}</span>
              </div>
            </Panel>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

let mounted = false;

/** Open the light settings, or close them if they are open. */
export function toggleLightDialog(): void {
  if (!mounted && typeof document !== 'undefined') {
    mounted = true;
    const host = document.createElement('div');
    host.setAttribute('data-orbiters-light', '');
    document.body.append(host);
    createRoot(host).render(<LightDialog />);
  }
  show(!shown);
}

/** Close them (light out stopped). */
export function closeLightDialog(): void {
  if (shown) show(false);
}
