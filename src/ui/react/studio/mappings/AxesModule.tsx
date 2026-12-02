/**
 * @file src/ui/react/studio/mappings/AxesModule.tsx
 * @description The Mappings device at the head of every chain: one Map in its header, and the list of
 * what the axis or toggle picked on the Orbiter drives (an axis's parameters, or a toggle's
 * switches). The axes and toggles themselves are the Orbiter's own, on the stage. App
 * code, not a library component: built here from the design library's arrow controls, menus and
 * toggle groups.
 */
import * as React from 'react';
import { Ellipsis } from 'lucide-react';
import { Icon } from 'plantasia.space-design/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
  cn,
} from 'plantasia.space-design/react';
import { ArrowRange, Param, type ArrowGateProps, type RangeValue } from 'plantasia.space-design/react/arrow';
import {
  MODULE_ACCENT,
  MODULE_COMPACT_PARAM as COMPACT_PARAM,
  ModulePanel,
  moduleFg as fg,
  type ModulePanelFold,
} from 'plantasia.space-design/react/module-components';
import { AXIS_KEYS, CURVES } from '../../../../rack';
import { type AxisKey, type Curve } from '../../../../audio/modules/axisMapping';
import { MAP_ACCENT } from './mapMode';

/** One parameter an axis drives, as its row in the mapping list. */
export type AxisMappingRow = {
  id: string
  /** The parameter's caption, e.g. "Cutoff". */
  target: string
  /** The module it sits in, e.g. "Filters". */
  module: string
  /** Where the parameter sits with the axis all the way down, at rest, and all the way up. */
  min: number
  equilibrium: number
  max: number
  /** How each half of the axis's travel moves the parameter: min → equilibrium, equilibrium → max. */
  curveLow: Curve
  curveHigh: Curve
  /** Muted for a listen: it holds at rest whatever the axis does. */
  muted?: boolean
  /** The parameter's own range, which the editor's handles and numbers move within. */
  range: { min: number; max: number; step?: number; precision?: number; format?: (value: number) => string }
  /** Where a double-click puts each handle back: the mapping a new one starts from. */
  defaults?: { min: number; equilibrium: number; max: number }
  /**
   * A two-state switch (a bypass, an enable): the axis flips it past `threshold` (0 to 1 of the travel)
   * instead of sweeping a range, so the row has that one point, and which side is on. Absent: a number.
   */
  flip?: { threshold: number; inverse: boolean }
}

export type AxisMappingEdit = Partial<Pick<AxisMappingRow, "min" | "equilibrium" | "max" | "curveLow" | "curveHigh">> & {
  threshold?: number
  inverse?: boolean
}

/** An axis (or a toggle) as its cell shows it: its name, and how many things it drives. */
export type AxisCellInfo = {
  /** Its name: the author's, or one made from what it drives ("Grain size +1"); empty when it drives nothing. */
  name: string
  /** The name is made automatically (grey), not the author's (white). */
  auto: boolean
  /** How many things it drives. */
  count: number
  /** How many of them are heard (not muted): the badge reads "2/3" when it is fewer. */
  heard?: number
}

/** A switch a toggle flips, as its row in the toggle's list. */
export type ToggleSwitchRow = {
  id: string
  /** "Multimode Filter · LFO". */
  target: string
  /** The switch's own value on its panel: what it goes back to when the toggle is off. */
  panelOn: boolean
  /** Toggle on sets it off. */
  inverse: boolean
  /** The switch follows its toggle both ways (the transport's): it has no panel value to hand back. */
  follows?: boolean
  /**
   * A number a toggle sets (rather than a switch it flips): the value toggle on sets, the panel value it
   * hands back (as the panel shows it), and the parameter's own range for the field.
   */
  number?: {
    on: number
    panel: string
    range: { min: number; max: number; step?: number; precision?: number; format?: (value: number) => string }
  }
}

const LABELS = {
  map: "Map",
  mapping: "Mapping…",
  empty: "Map, then touch a control →",
  emptyToggle: "Map, then touch a switch →",
  target: "Target",
  min: "min",
  /** Short where room is tight; "eq" would read as the equalizer. */
  equilibrium: "equil",
  equilibriumFull: "equilibrium",
  max: "max",
  hint: "drag or type",
  remove: "Remove",
  mute: "Mute",
  unmute: "Unmute",
  muted: "muted",
  moveTo: "Move to {{axis}}",
  more: "Mute, move or remove",
  toggleOnSets: "Toggle on sets it",
  /** A switch's flip point on an axis: "flips at 50 %", on above it or below it. */
  flipsAt: "flips at",
  above: "above",
  below: "below",
  /** A number a toggle sets: the value it sets. */
  onValue: "On value",
  on: "On",
  off: "Off",
  panelValue: "panel value {{state}}",
  follows: "follows the toggle",
  inverse: "inverse",
  fold: "fold",
  low: "min → equil",
  high: "equil → max",
  lin: "Linear",
  exp: "Exponential",
  log: "Logarithmic",
}

export type AxesModuleLabels = typeof LABELS

const fill = (template: string, values: Record<string, string>) => template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? "")

export type AxesModuleProps = {
  className?: string
  /** The device's name: "Mappings". */
  name: string
  /** A second line under the name, e.g. what these mappings belong to ("EW:II"). */
  sub?: string
  /**
   * An instruction under the list shown (e.g. while mapping): never in the header, so arming a
   * mapping moves nothing.
   */
  hint?: string
  /** The header glyph: whose mappings these are (default: the axes mark). */
  icon?: React.ReactNode
  /** Folding to a column, as every module in the drawer (see ModulePanel). */
  fold?: ModulePanelFold
  /** The drawer's height, shared by every module in it (see ModulePanel). */
  drawerHeight?: number
  /** The accent, any CSS color (default: the module accent). */
  accent?: string
  /**
   * Map mode, the header's one Map: while it is on, the Orbiter's own knobs and toggles pick what is
   * mapped, and the chain's controls (or switches, for a toggle) offer themselves to it.
   */
  mapping?: boolean
  /** Map was pressed: switch map mode on or off. */
  onMappingChange?: (armed: boolean) => void
  /** Which list shows: the picked axis's mappings, or the picked toggle's switches. */
  kind?: "axis" | "toggle"
  /** Each axis's name and how much it drives. */
  axes: Readonly<Record<AxisKey, AxisCellInfo>>
  /** The picked axis: the list shows its mappings. */
  axis: AxisKey
  /** The picked axis's mappings, in the order they were made. */
  mappings: readonly AxisMappingRow[]
  /** The mapping open in the editor (default: the first). */
  selectedMapping?: string | null
  onSelectedMappingChange?: (id: string) => void
  /** A mapping was edited: `commit` is false while a handle is dragged, true when it lands. */
  onMappingEdit?: (id: string, edit: AxisMappingEdit, commit: boolean) => void
  onMappingRemove?: (id: string) => void
  /** Mute a mapping for a listen, or unmute it. */
  onMappingMute?: (id: string, muted: boolean) => void
  /** Move a mapping to another axis. */
  onMappingMove?: (id: string, axis: AxisKey) => void
  /** Each toggle's name and how many switches it flips; left out, the dimension has no toggles. */
  toggles?: Readonly<Record<AxisKey, AxisCellInfo>>
  /** Each toggle's switches, in the order they were mapped. */
  toggleRows?: Readonly<Record<AxisKey, readonly ToggleSwitchRow[]>>
  /** The picked toggle: the toggle list shows its switches. */
  toggleAxis?: AxisKey
  onSwitchInverse?: (id: string, inverse: boolean) => void
  /** The value toggle on sets a number to (null: its maximum again). */
  onSwitchOn?: (id: string, on: number | null) => void
  onSwitchRemove?: (id: string) => void
  /**
   * A switch beside the picked axis (the Visual step's "Auto visuals"): on, adding or mapping a sound
   * module also adds or maps the visual module it suggests. Left out, no switch.
   */
  follow?: { on: boolean; label: string; onChange: (on: boolean) => void }
  labels?: Partial<AxesModuleLabels>
} & ArrowGateProps &
  Omit<React.HTMLAttributes<HTMLDivElement>, "onChange" | "style">

/** The count badge: what an axis drives, or "heard/total" while some are muted. */
const countOf = (info: AxisCellInfo) =>
  info.heard !== undefined && info.heard < info.count ? `${info.heard}/${info.count}` : String(info.count)

/** "X · Cuts": the letter, then the name when there is one. */
export const axisLabel = (letter: string, name: string) => (name ? `${letter} · ${name}` : letter)

/**
 * Arrow keys in a radio group: move to the next or previous option (wrapping), pick it and focus it.
 * Only the picked option is in the tab order, like a native radio group.
 */
function radioKeys<T extends string>(options: readonly T[], current: T, pick: (option: T) => void) {
  return (event: React.KeyboardEvent<HTMLElement>) => {
    const delta = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0
    if (!delta) return
    event.preventDefault()
    const next = options[(options.indexOf(current) + delta + options.length) % options.length]
    pick(next)
    event.currentTarget.closest('[role="radiogroup"]')?.querySelector<HTMLElement>(`[data-radio="${next}"]`)?.focus()
  }
}

/** The badge after a letter: how many it drives. */
function CountBadge({ info, accent }: { info: AxisCellInfo; accent: string }) {
  if (info.count <= 0) return null
  return (
    <span
      data-slot="module-axes-count"
      className="border text-[8.5px]"
      style={{ padding: "0 3px", lineHeight: "11px", letterSpacing: "normal", borderColor: accent, color: accent, whiteSpace: "nowrap" }}
    >
      {countOf(info)}
    </span>
  )
}

/** The device's one Map, in its header: "Map", or while on "Mapping…". */
/** Its tooltip says "Map" and the key (the catalogue's Map action, this person's key for it). */
function MapButton({ armed, label, onPress, inert, accent, title }: { armed: boolean; label: string; onPress: () => void; inert: boolean; accent: string; title: string }) {
  return (
    <button
      type="button"
      data-slot="module-axes-map"
      data-tutorial="orbiter-map"
      aria-pressed={armed}
      disabled={inert}
      onClick={event => {
        event.stopPropagation()
        onPress()
      }}
      onPointerDown={event => event.stopPropagation()}
      title={title}
      data-shortcut="orbiters.studio.map"
      // The header's full height, as the panel's own header buttons are: the header stretches its actions.
      className="flex cursor-pointer items-center self-stretch px-3 text-[10px] font-bold whitespace-nowrap disabled:cursor-default"
      style={{ border: "none", ...(armed ? { background: accent, color: "var(--background)" } : { background: fg(10), color: fg(65) }) }}
    >
      {label}
    </button>
  )
}

/**
 * The Mappings device at the head of every chain: what the dimension's X, Y and Z axes and its tX,
 * tY and tZ toggles drive. The axes and toggles themselves are the Orbiter's, on the stage: with the
 * header's Map on, touching one there picks it (its list shows here), and touching controls in the
 * modules after it maps them — each lands in the list with its own min, equilibrium and max, and a
 * curve for each half of the axis's travel. A toggle is wired the same way to switches (an LFO, an
 * envelope, a band, a module's power).
 *
 * Built in the module frame, so it sits in a chain like any module. Pure and controlled: every value
 * comes in, every change goes out.
 */
export function AxesModule({
  className,
  name,
  sub,
  hint,
  fold,
  drawerHeight,
  icon,
  accent: accentProp,
  mapping = false,
  onMappingChange,
  kind = "axis",
  axes,
  axis,
  mappings,
  selectedMapping,
  onSelectedMappingChange,
  onMappingEdit,
  onMappingRemove,
  onMappingMute,
  onMappingMove,
  toggles,
  toggleRows,
  toggleAxis = "x",
  onSwitchInverse,
  onSwitchOn,
  onSwitchRemove,
  follow,
  labels: labelsProp,
  readOnly = false,
  disabled = false,
  locked = false,
  ...rest
}: AxesModuleProps) {
  const accent = accentProp ?? MODULE_ACCENT
  const labels = { ...LABELS, ...labelsProp }
  const gate = { readOnly, disabled, locked }
  const inert = readOnly || disabled || locked
  const [ownSelected, setOwnSelected] = React.useState<string | null>(null)
  const wanted = selectedMapping !== undefined ? selectedMapping : ownSelected
  const selected = mappings.find(m => m.id === wanted) ?? mappings[0] ?? null
  const select = (id: string) => {
    setOwnSelected(id)
    onSelectedMappingChange?.(id)
  }
  const list = kind === "toggle" && toggles ? "toggle" : "axis"
  const axisLabelOf = (a: AxisKey) => axisLabel(a.toUpperCase(), axes[a].name)
  const toggleLabelOf = (a: AxisKey) => axisLabel(`t${a.toUpperCase()}`, toggles?.[a].name ?? "")
  const pickedInfo = list === "toggle" ? toggles![toggleAxis] : axes[axis]

  return (
    <ModulePanel
      // One axes module per rack: its place in a selectable chain's selection.
      selectionId="axes"
      data-axes=""
      data-mapping={mapping || undefined}
      name={name}
      sub={sub}
      fold={fold}
      drawerHeight={drawerHeight}
      accent={accent}
      icon={(
        <span className="flex flex-none" style={{ color: accent }}>
          {icon ?? <Icon name="module-axes" className="flex-none" style={{ width: 12, height: 12, color: accent }} />}
        </span>
      )}
      actions={(
        <MapButton
          armed={mapping}
          label={mapping ? labels.mapping : labels.map}
          inert={inert || !onMappingChange}
          accent={MAP_ACCENT}
          onPress={() => onMappingChange?.(!mapping)}
          title={labels.map}
        />
      )}
      className={className}
      {...gate}
      {...rest}
    >
      <div className="flex min-h-0 flex-col">
        {/* What the list is for: the axis or toggle picked on the Orbiter, and how much it drives. */}
        <div
          data-slot="module-axes-picked"
          data-kind={list}
          className="flex flex-none items-center gap-1 px-2 text-[9.5px] font-bold"
          // Map mode's red while mapping, as the control picked on the stage wears it.
          style={{ paddingTop: 6, letterSpacing: "0.08em", color: mapping ? MAP_ACCENT : accent }}
        >
          <span className="truncate">{list === "toggle" ? toggleLabelOf(toggleAxis) : axisLabelOf(axis)}</span>
          <CountBadge info={pickedInfo} accent={mapping ? MAP_ACCENT : accent} />
          {follow && (
            <label style={{ marginLeft: "auto", display: "flex", flex: "none", alignItems: "center", gap: 6, fontWeight: 400, letterSpacing: 0, color: fg(60) }}>
              <span>{follow.label}</span>
              <Switch checked={follow.on} onCheckedChange={follow.onChange} disabled={inert} aria-label={follow.label} />
            </label>
          )}
        </div>
        {list === "axis" ? (
          <MappingList
            axis={axis}
            axisLabelOf={axisLabelOf}
            mappings={mappings}
            selected={selected}
            onSelect={select}
            onEdit={onMappingEdit}
            onRemove={onMappingRemove}
            onMute={onMappingMute}
            onMove={onMappingMove}
            accent={accent}
            labels={labels}
            inert={inert}
            gate={gate}
            hint={hint}
          />
        ) : (
          <ToggleList
            rows={toggleRows?.[toggleAxis] ?? []}
            onInverse={onSwitchInverse}
            onOn={onSwitchOn}
            onRemove={onSwitchRemove}
            labels={labels}
            inert={inert}
            hint={hint}
          />
        )}
      </div>
    </ModulePanel>
  )
}

type Gate = Required<ArrowGateProps>

// The list's columns: the target, then min, equilibrium and max, then its menu.
const GRID = "grid items-center"
const GRID_COLUMNS = { gridTemplateColumns: "minmax(0, 1fr) 52px 52px 52px 24px", columnGap: 4 }
// A row's own button spans the first four columns: its grid is those four, so its numbers sit under
// the header's.
const ROW_COLUMNS = { gridTemplateColumns: "minmax(0, 1fr) 52px 52px 52px", columnGap: 4 }
// Wide enough for the editor's two curve pickers ("equil → max") on one line.
const LIST_STYLE = { width: 348, paddingTop: 6, background: fg(4.5) }

/** A position in the axis travel as the list shows it: "50 %". */
const percent = (value: number) => `${Math.round(value * 100)} %`

function formatter(mapping: AxisMappingRow) {
  const { format, precision } = mapping.range
  return format ?? ((v: number) => v.toFixed(precision ?? 2))
}

/** One menu for a mapping, wherever it is opened: mute, move to another axis, remove. */
export function MappingMenuItems({
  axis,
  muted,
  axisLabelOf,
  onMute,
  onMove,
  onRemove,
  labels,
}: {
  axis: AxisKey
  muted: boolean
  axisLabelOf: (axis: AxisKey) => string
  onMute?: (muted: boolean) => void
  onMove?: (axis: AxisKey) => void
  onRemove?: () => void
  labels: Pick<AxesModuleLabels, "mute" | "unmute" | "moveTo" | "remove">
}) {
  return (
    <>
      {onMute && <DropdownMenuItem onSelect={() => onMute(!muted)}>{muted ? labels.unmute : labels.mute}</DropdownMenuItem>}
      {onMove && AXIS_KEYS.filter(a => a !== axis).map(a => (
        <DropdownMenuItem key={a} onSelect={() => onMove(a)}>{fill(labels.moveTo, { axis: axisLabelOf(a) })}</DropdownMenuItem>
      ))}
      {onRemove && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onRemove}>{labels.remove}</DropdownMenuItem>
        </>
      )}
    </>
  )
}

/**
 * A menu opened where the pointer is (a right-click): the library's dropdown, anchored to an
 * invisible point. Controlled by the host, which keeps where and for what.
 */
export function PointerMenu({ at, onClose, label, children }: { at: { x: number; y: number } | null; onClose: () => void; label?: string; children: React.ReactNode }) {
  return (
    <DropdownMenu open={!!at} onOpenChange={open => !open && onClose()} modal={false}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden="true" style={{ position: "fixed", left: at?.x ?? 0, top: at?.y ?? 0, width: 0, height: 0, pointerEvents: "none" }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="dark orb-studio__portal-surface" align="start" style={{ minWidth: 190 }}>
        {label && (
          <>
            <DropdownMenuLabel className="text-xs">{label}</DropdownMenuLabel>
            <DropdownMenuSeparator />
          </>
        )}
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function MappingList({
  axis,
  axisLabelOf,
  mappings,
  selected,
  onSelect,
  onEdit,
  onRemove,
  onMute,
  onMove,
  accent,
  labels,
  inert,
  gate,
  hint,
}: {
  axis: AxisKey
  axisLabelOf: (axis: AxisKey) => string
  mappings: readonly AxisMappingRow[]
  selected: AxisMappingRow | null
  onSelect: (id: string) => void
  onEdit?: AxesModuleProps["onMappingEdit"]
  onRemove?: AxesModuleProps["onMappingRemove"]
  onMute?: AxesModuleProps["onMappingMute"]
  onMove?: AxesModuleProps["onMappingMove"]
  accent: string
  labels: AxesModuleLabels
  inert: boolean
  gate: Gate
  hint?: string
}) {
  const [menu, setMenu] = React.useState<{ id: string; x: number; y: number } | null>(null)
  const menuRow = menu && mappings.find(m => m.id === menu.id)
  const itemsFor = (m: AxisMappingRow) => (
    <MappingMenuItems
      axis={axis}
      muted={!!m.muted}
      axisLabelOf={axisLabelOf}
      onMute={onMute && (muted => onMute(m.id, muted))}
      onMove={onMove && (to => onMove(m.id, to))}
      onRemove={onRemove && (() => onRemove(m.id))}
      labels={labels}
    />
  )
  return (
    <div
      data-slot="module-axes-list"
      data-tutorial="orbiter-mappings-list"
      tabIndex={-1}
      // Delete (or Backspace) removes the mapping open in the editor.
      onKeyDown={event => {
        if (inert || !selected || !onRemove) return
        if ((event.key === "Delete" || event.key === "Backspace") && !(event.target instanceof HTMLInputElement)) {
          event.preventDefault()
          onRemove(selected.id)
        }
      }}
      // Wide enough for the editor's two curve pickers side by side: it never scrolls sideways.
      // Its width is fixed inline (the app ships only the library's classes): the module never
      // changes width as mappings come and go. Taller than the drawer, it shrinks to it and scrolls.
      className="flex min-h-0 flex-col gap-1 overflow-x-hidden overflow-y-auto px-2 pb-2 outline-none"
      style={LIST_STYLE}
    >
      {mappings.length === 0 ? (
        <span className="px-2 text-[9.5px]" style={{ paddingBlock: 7, background: fg(5), color: fg(45) }}>{labels.empty}</span>
      ) : (
        <>
          <div className={cn(GRID, "border-b text-[9px]")} style={{ ...GRID_COLUMNS, paddingBottom: 2, borderColor: fg(12), color: fg(40) }}>
            <span className="truncate">{labels.target}</span>
            <span className="text-center">{labels.min}</span>
            <span className="text-center">{labels.equilibrium}</span>
            <span className="text-center">{labels.max}</span>
            <span />
          </div>
          {mappings.map(m => {
            const open = m.id === selected?.id
            const format = formatter(m)
            const dim = m.muted ? { opacity: 0.5 } : undefined
            return (
              <React.Fragment key={m.id}>
                <div
                  data-slot="module-axes-row"
                  data-muted={m.muted || undefined}
                  className={cn(GRID, "border-b")}
                  onContextMenu={inert ? undefined : event => {
                    event.preventDefault()
                    setMenu({ id: m.id, x: event.clientX, y: event.clientY })
                  }}
                  style={{
                    ...GRID_COLUMNS,
                    borderColor: fg(8),
                    background: open ? `color-mix(in oklch, ${accent} 22%, transparent)` : "transparent",
                  }}
                >
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => onSelect(m.id)}
                    className={cn(GRID, "cursor-pointer border-0 bg-transparent px-[7px] text-left")}
                    style={{ ...ROW_COLUMNS, gridColumn: "1 / 5", paddingBlock: 5, paddingRight: 0, color: "var(--foreground)" }}
                  >
                    <span className="flex min-w-0 flex-col leading-tight" style={dim}>
                      <span className="flex min-w-0 items-center gap-1">
                        <span className="truncate text-[11px] font-bold">{m.target}</span>
                        {m.muted && <span className="flex-none border text-[8.5px]" style={{ padding: "0 3px", borderColor: fg(40) }}>{labels.muted}</span>}
                      </span>
                      <span className="truncate text-[9px]" title={m.module} style={{ color: fg(45) }}>{m.module}</span>
                    </span>
                    {m.flip ? (
                      // A switch has one point, not a range: it spans the three columns.
                      <span className="text-center text-[10px] tabular-nums" style={{ ...dim, gridColumn: "span 3" }}>
                        {open ? "" : `${labels.flipsAt} ${percent(m.flip.threshold)} · ${m.flip.inverse ? labels.below : labels.above}`}
                      </span>
                    ) : (["min", "equilibrium", "max"] as const).map(key => (
                      <span key={key} className="text-center text-[10px] tabular-nums" style={dim}>{open ? "" : format(m[key])}</span>
                    ))}
                  </button>
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild disabled={inert}>
                      <button
                        type="button"
                        aria-label={`${m.target} · ${labels.more}`}
                        title={labels.more}
                        className="flex h-full w-full min-w-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0 disabled:cursor-default"
                        style={{ color: "var(--foreground)" }}
                      >
                        <Ellipsis aria-hidden="true" style={{ width: 14, height: 14 }} />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="dark orb-studio__portal-surface" align="end" style={{ minWidth: 190 }}>
                      <DropdownMenuLabel className="text-xs">{m.module} · {m.target}</DropdownMenuLabel>
                      <DropdownMenuSeparator />
                      {itemsFor(m)}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                {open && (
                  <MappingEditor mapping={m} onEdit={onEdit} accent={accent} labels={labels} inert={inert} gate={gate} />
                )}
              </React.Fragment>
            )
          })}
        </>
      )}
      {hint && (
        <span data-slot="module-axes-hint" className="px-2 text-[9.5px]" style={{ paddingBlock: 6, color: MAP_ACCENT }}>{hint}</span>
      )}
      <PointerMenu at={menu} onClose={() => setMenu(null)} label={menuRow ? `${menuRow.module} · ${menuRow.target}` : undefined}>
        {menuRow && itemsFor(menuRow)}
      </PointerMenu>
    </div>
  )
}

/** A two-option segmented choice from the library (On | Off, Screen | Range | Off). */
function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  inert,
}: {
  value: T
  options: readonly { value: T; label: string; disabled?: boolean }[]
  onChange?: (value: T) => void
  label: string
  inert: boolean
}) {
  return (
    <ToggleGroup
      type="single"
      variant="segmentedOutline"
      size="sm"
      aria-label={label}
      value={value}
      disabled={inert || !onChange}
      // A press on the option already on keeps it (a segmented choice always has one).
      onValueChange={(next: string) => next && next !== value && onChange?.(next as T)}
      className="flex-none"
    >
      {options.map(option => (
        <ToggleGroupItem key={option.value} value={option.value} disabled={option.disabled} className="text-[10px]" style={{ height: 20, paddingInline: 7 }}>
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

/**
 * The picked toggle's switches: each with what toggle on sets it to (On | Off) and its panel value,
 * which it goes back to when the toggle is off. While the toggle maps, the switches are picked on the
 * modules' panels, as an axis's controls are.
 */
function ToggleList({
  rows,
  onInverse,
  onOn,
  onRemove,
  labels,
  inert,
  hint,
}: {
  rows: readonly ToggleSwitchRow[]
  onInverse?: AxesModuleProps["onSwitchInverse"]
  onOn?: AxesModuleProps["onSwitchOn"]
  onRemove?: AxesModuleProps["onSwitchRemove"]
  labels: AxesModuleLabels
  inert: boolean
  hint?: string
}) {
  const columns = { gridTemplateColumns: "minmax(0, 1fr) auto 18px", columnGap: 8 }
  return (
    <div
      data-slot="module-axes-toggle-list"
      className="flex min-h-0 flex-none flex-col gap-1 overflow-x-hidden overflow-y-auto px-2 pb-2"
      style={LIST_STYLE}
    >
      {rows.length === 0 ? (
        <span className="px-2 text-[9.5px]" style={{ paddingBlock: 7, background: fg(5), color: fg(45) }}>{labels.emptyToggle}</span>
      ) : (
        <>
          <div className={cn(GRID, "border-b text-[9px]")} style={{ ...columns, paddingBottom: 2, borderColor: fg(12), color: fg(40) }}>
            <span />
            <span>{labels.toggleOnSets}</span>
            <span />
          </div>
          {rows.map(row => (
            <div key={row.id} data-slot="module-axes-switch" className={cn(GRID, "border-b")} style={{ ...columns, paddingBlock: 5, paddingLeft: 7, borderColor: fg(8) }}>
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="truncate text-[11px] font-bold">{row.target}</span>
                <span className="truncate text-[9px]" style={{ color: fg(45) }}>
                  {row.follows
                    ? `${row.inverse ? `${labels.inverse} · ` : ""}${labels.follows}`
                    : row.number
                    ? fill(labels.panelValue, { state: row.number.panel })
                    : `${row.inverse ? `${labels.inverse} · ` : ""}${fill(labels.panelValue, { state: row.panelOn ? labels.on.toLowerCase() : labels.off.toLowerCase() })}`}
                </span>
              </span>
              {row.number ? (
                // A number: toggle on sets the value in the field (its maximum until one is typed).
                <span className="flex min-w-0 items-center gap-1">
                  <span className="flex-none text-[9px]" style={{ color: fg(40) }}>{labels.onValue}</span>
                  <Param
                    variant="chip"
                    value={row.number.on}
                    min={row.number.range.min}
                    max={row.number.range.max}
                    step={row.number.range.step}
                    precision={row.number.range.precision}
                    format={row.number.range.format}
                    showLockIcon={false}
                    aria-label={`${row.target} · ${labels.onValue}`}
                    onValueCommit={v => onOn?.(row.id, v)}
                    className={cn(COMPACT_PARAM, "min-w-0")}
                    readOnly={inert || !onOn}
                  />
                </span>
              ) : (
                <Segmented<"on" | "off">
                  value={row.inverse ? "off" : "on"}
                  options={[{ value: "on", label: labels.on }, { value: "off", label: labels.off }]}
                  onChange={onInverse && (v => onInverse(row.id, v === "off"))}
                  label={`${row.target} · ${labels.toggleOnSets}`}
                  inert={inert}
                />
              )}
              <button
                type="button"
                aria-label={`${labels.remove} ${row.target}`}
                title={labels.remove}
                disabled={inert || !onRemove}
                onClick={() => onRemove?.(row.id)}
                className="cursor-pointer border-0 bg-transparent p-0 text-[12px] leading-none disabled:cursor-default"
                style={{ color: fg(60) }}
              >
                ×
              </button>
            </div>
          ))}
        </>
      )}
      {hint && (
        <span data-slot="module-axes-hint" className="px-2 text-[9.5px]" style={{ paddingBlock: 6, color: MAP_ACCENT }}>{hint}</span>
      )}
    </div>
  )
}

function MappingEditor({
  mapping,
  onEdit,
  accent,
  labels,
  inert,
  gate,
}: {
  mapping: AxisMappingRow
  onEdit?: AxesModuleProps["onMappingEdit"]
  accent: string
  labels: AxesModuleLabels
  inert: boolean
  gate: Gate
}) {
  const { min, equilibrium, max, range } = mapping
  if (mapping.flip) {
    return <FlipEditor mapping={mapping} flip={mapping.flip} onEdit={onEdit} labels={labels} inert={inert} gate={gate} />
  }
  const shape = min > max ? ` · ${labels.inverse}` : equilibrium < Math.min(min, max) || equilibrium > Math.max(min, max) ? ` · ${labels.fold}` : ""
  const edit = (patch: AxisMappingEdit, commit: boolean) => onEdit?.(mapping.id, patch, commit)
  const chip = (key: "min" | "equilibrium" | "max") => (
    <span className="flex min-w-0 flex-1 items-center gap-1">
      <span className="flex-none text-[9px]" style={{ color: fg(40) }}>{labels[key]}</span>
      <Param
        variant="chip"
        value={mapping[key]}
        min={range.min}
        max={range.max}
        step={range.step}
        precision={range.precision}
        format={range.format}
        showLockIcon={false}
        aria-label={`${mapping.target} ${key === "equilibrium" ? labels.equilibriumFull : labels[key]}`}
        onValueChange={v => edit({ [key]: v }, false)}
        onValueCommit={v => edit({ [key]: v }, true)}
        className={cn(COMPACT_PARAM, "min-w-0 flex-1")}
        {...gate}
      />
    </span>
  )
  return (
    <div data-slot="module-axes-editor" className="flex flex-col p-2" style={{ gap: 7, background: fg(4) }}>
      <div className="flex items-center justify-between text-[9.5px]" style={{ color: fg(45), gap: 10 }}>
        <span className="truncate">{mapping.target} · {labels.hint}{shape}</span>
      </div>
      <RangeTrack mapping={mapping} onEdit={edit} accent={accent} inert={inert || !onEdit} />
      <div className="flex gap-1.5">
        {chip("min")}
        {chip("equilibrium")}
        {chip("max")}
      </div>
      <div className="flex flex-wrap items-center justify-between" style={{ columnGap: 8, rowGap: 4 }}>
        <CurvePicker label={labels.low} value={mapping.curveLow} onChange={c => edit({ curveLow: c }, true)} accent={accent} labels={labels} inert={inert || !onEdit} />
        <CurvePicker label={labels.high} value={mapping.curveHigh} onChange={c => edit({ curveHigh: c }, true)} accent={accent} labels={labels} inert={inert || !onEdit} />
      </div>
    </div>
  )
}

/**
 * A switch's editor: the one point of the axis's travel where it flips, and which side is on. No range,
 * no curves: the axis moves nothing in between.
 */
function FlipEditor({
  mapping,
  flip,
  onEdit,
  labels,
  inert,
  gate,
}: {
  mapping: AxisMappingRow
  flip: NonNullable<AxisMappingRow["flip"]>
  onEdit?: AxesModuleProps["onMappingEdit"]
  labels: AxesModuleLabels
  inert: boolean
  gate: Gate
}) {
  const edit = (patch: AxisMappingEdit, commit: boolean) => onEdit?.(mapping.id, patch, commit)
  return (
    <div data-slot="module-axes-editor" data-flip="" className="flex flex-col p-2" style={{ gap: 7, background: fg(4) }}>
      <div className="flex items-center justify-between text-[9.5px]" style={{ color: fg(45), gap: 10 }}>
        <span className="truncate">{mapping.target} · {labels.hint}</span>
      </div>
      <div className="flex items-center" style={{ gap: 8 }}>
        <span className="flex min-w-0 flex-1 items-center gap-1">
          <span className="flex-none text-[9px]" style={{ color: fg(40) }}>{labels.flipsAt}</span>
          <Param
            variant="chip"
            value={flip.threshold}
            min={0}
            max={1}
            step={0.01}
            precision={2}
            format={percent}
            showLockIcon={false}
            aria-label={`${mapping.target} ${labels.flipsAt}`}
            onValueChange={v => edit({ threshold: v }, false)}
            onValueCommit={v => edit({ threshold: v }, true)}
            className={cn(COMPACT_PARAM, "min-w-0 flex-1")}
            {...gate}
          />
        </span>
        <Segmented<"above" | "below">
          value={flip.inverse ? "below" : "above"}
          options={[{ value: "above", label: labels.above }, { value: "below", label: labels.below }]}
          onChange={v => edit({ inverse: v === "below" }, true)}
          label={`${mapping.target} · ${labels.flipsAt}`}
          inert={inert || !onEdit}
        />
      </div>
    </div>
  )
}

/** Each curve's glyph, from the shared icon set. */
const CURVE_ICONS: Record<Curve, string> = {
  lin: "module-curve-lin",
  exp: "module-curve-exp",
  log: "module-curve-log",
}

function CurvePicker({
  label,
  value,
  onChange,
  accent,
  labels,
  inert,
}: {
  label: string
  value: Curve
  onChange: (curve: Curve) => void
  accent: string
  labels: AxesModuleLabels
  inert: boolean
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-1">
      <span className="text-[9px] whitespace-nowrap" style={{ color: fg(40) }}>{label}</span>
      {CURVES.map(curve => {
        const on = curve === value
        return (
          <button
            key={curve}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={`${label}: ${labels[curve]}`}
            data-radio={curve}
            tabIndex={on ? 0 : -1}
            onKeyDown={radioKeys(CURVES, value, onChange)}
            title={labels[curve]}
            disabled={inert}
            onClick={() => !on && onChange(curve)}
            className="flex h-[18px] w-6 cursor-pointer items-center justify-center border p-0 disabled:cursor-default"
            style={on
              ? { background: accent, borderColor: accent, color: "var(--background)" }
              : { background: "transparent", borderColor: fg(18), color: fg(55) }}
          >
            <Icon name={CURVE_ICONS[curve]} className="flex-none" style={{ width: 14, height: 10 }} />
          </button>
        )
      })}
    </div>
  )
}

/** The lib's range, and the mapping's three points in its terms. */
const toRange = (m: { min: number; equilibrium: number; max: number }): RangeValue => ({ min: m.min, eq: m.equilibrium, max: m.max })
const fromRange = (v: RangeValue) => ({ min: v.min, equilibrium: v.eq, max: v.max })

/**
 * The mapping's range on the parameter's own scale: the lib's ArrowRange, with the min and max
 * arrows, the equilibrium line and the two halves of the throw drawn from equilibrium outwards.
 */
function RangeTrack({
  mapping,
  onEdit,
  accent,
  inert,
}: {
  mapping: AxisMappingRow
  onEdit: (patch: AxisMappingEdit, commit: boolean) => void
  accent: string
  inert: boolean
}) {
  const { range, defaults } = mapping
  // A drag still open when the track goes away (the drawer folds, another mapping opens) commits
  // where it got to: ArrowRange drops an unfinished drag without a commit.
  const pending = React.useRef<(() => void) | null>(null)
  React.useEffect(() => () => {
    pending.current?.()
    pending.current = null
  }, [mapping.id])
  return (
    <ArrowRange
      key={mapping.id}
      value={toRange(mapping)}
      defaultValue={defaults && toRange(defaults)}
      min={range.min}
      max={range.max}
      step={range.step}
      orientation="horizontal"
      colors={`${accent};${fg(16)};var(--foreground)`}
      format={range.format}
      aria-label={mapping.target}
      readOnly={inert}
      onValueChange={v => {
        onEdit(fromRange(v), false)
        pending.current = () => onEdit(fromRange(v), true)
      }}
      onValueCommit={v => {
        pending.current = null
        onEdit(fromRange(v), true)
      }}
    />
  )
}
