/**
 * @file src/ui/react/regions/InteractionMenu.tsx
 * @description The interaction-menu region (strategy §5, reuse-map "Interaction
 * menu") — the panel switcher (Sensors / Cosmic LFO / Playback / Jamming).
 *
 * Reproduces index.html's `.interaction-button` dropdown (`data-action` items →
 * PanelManager panels). Composed from the lib `ActionButtonGroup` (the orbiters
 * corner button-group), wired to the `panels` EngineContext surface:
 *   - `panels.list()`     → the menu options (id+action+label)
 *   - `panels.active()`   → the selected option
 *   - `panels.activate()` → PanelManager.activatePanel (runs the real onEnter/onExit
 *                            side effects: sensors/MIDI/cosmic). This region IS fully
 *                            wireable — no audio seam needed.
 *   - `panels.subscribe()`→ re-render on `orbiters:panel-change` so a switch from the
 *                            legacy chrome reflects here too.
 *
 * Renders nothing when no panel manager is wired (empty list) — safe in every mode.
 */
import { useContext } from 'react';
import { ActionButtonGroup, type ActionOption } from 'plantasia.space-design/react';
import { usePortalContainer } from '../PortalContainerProvider';
import { Icon, type IconName } from 'plantasia.space-design/icons';
import { KeyboardMusic } from 'lucide-react';
import { useEnginePanels } from '../engine/EngineContext';
import { useEngineSubscription } from '../engine/useEngineSubscription';
import { useTriggerGroup } from '../parameters';
import { useStageSize } from './stageSize';
import { CollapsedMidiAnchors } from './CollapsedMidiAnchors';
import { useInstrumentSurface } from './useInstrumentSurfaces';
import { MixerJammingContext, isPanelOffered, useActivePanel, usePanelsOffered } from './useActivePanel';
import { useMixerOpen } from './PlayFrame';
import { getT } from '../../../i18n/index';
import { shortcutLabelOf, useShortcutOverrides } from './shortcutsHelp';

/** The catalogue's action for a rail panel (its key: A, S, D, F from the bottom up). */
const panelShortcut = (action: string) =>
  `orbiters.play.panel.${action === 'cosmic-lfo' ? 'cosmicLfo' : action}`;

/** Each panel's icon, mirroring the legacy interaction-menu SVGs. */
const PANEL_ICONS: Record<string, IconName> = {
  sensors: 'motion-sensor',
  'cosmic-lfo': 'cosmic-lfo',
  playback: 'playback',
  jamming: 'jam',
};

export function InteractionMenu() {
  const panels = useEnginePanels();
  // The playback panel shows Keys or the step editor for a notes instrument: its icon follows.
  const surface = useInstrumentSurface();
  // Theme the collapsed menu (Sensors/Cosmic/Playback/Jamming) from the orbiter, not the host.
  const portalContainer = usePortalContainer();

  // Re-read the active panel whenever ANYTHING switches it (React or WAC chrome).
  useEngineSubscription(panels);
  // Under the open mixer the panel shows as Jamming: picking it again brings it back, so the mixer closes.
  const [, setMixer] = useMixerOpen();
  const underMixer = useContext(MixerJammingContext);
  const pick = (id: string) => {
    if (underMixer && id === panels.active()) setMixer(false);
    else panels.activate(id);
  };

  const list = panels.list();
  // MIDI-learn: one GLOBAL momentary trigger per panel, under the LEGACY action key (`sensors`
  // /`cosmic-lfo`/`playback`/`jamming`) so a learned CC inherits + clears the legacy menu-item
  // mapping. Fired via the per-option action-stack button (desktop). Called unconditionally
  // (rules of hooks) — empty list registers nothing.
  const getMidiProps = useTriggerGroup(
    list.map((p) => ({ componentId: p.action, onTrigger: () => pick(p.id), scope: 'GLOBAL' as const })),
  );

  // Collapsing the action stack is a VERTICAL decision: below a tall box the stack folds into ONE
  // drop-up button, so the mix rail above it keeps its fader (it must always be there, even shorter).
  // The box is this Orbiter's own (a tile, a stage), so a tall narrow tile keeps the expanded stack.
  const collapsed = useStageSize().h !== 'tall';
  // With a Moon or Star dimension picked the World-only panels are not offered, nor Playback in a
  // dimension without an instrument (`useActivePanel`).
  const offered = usePanelsOffered();
  const shown = list.filter((p) => isPanelOffered(p.action, offered));
  const showing = useActivePanel();
  // The collapsed rows say their keys: say them again when the person changes them.
  useShortcutOverrides();

  if (shown.length === 0) {
    return null;
  }

  const options: ActionOption[] = shown.map((p) => ({
    value: p.id,
    label: p.label,
    kind: 'select',
    icon: p.action === 'playback' && surface !== 'waveform'
      ? <KeyboardMusic size={16} aria-hidden />
      : PANEL_ICONS[p.action] ? <Icon name={PANEL_ICONS[p.action]} /> : undefined,
    // EXPANDED: the always-rendered action-stack button is the per-panel MIDI-learn target (it owns
    // the id). COLLAPSED: the menu rows are transient (Radix mounts them only while open), so the id
    // must NOT live here — the always-present `CollapsedMidiAnchors` below own it instead. Exactly
    // one element per id, or the learn overlay's getElementById would shadow (CollapsedMidiAnchors §).
    domProps: collapsed ? undefined : { ...getMidiProps(p.action), 'data-shortcut': panelShortcut(p.action) },
    // Collapsed, a menu row says its key at its end (expanded, the button's tooltip does).
    shortcut: shortcutLabelOf(panelShortcut(p.action)) ?? undefined,
  }));
  // What the screen shows: a World-only panel left open on a Moon or Star shows as Jamming.
  const active = showing?.id ?? options[0]?.value;

  return (
    <div
      className="orbiters-react-ui__interaction-menu"
      data-ui-interactive
      data-ui-react-region="interaction-menu"
      // Where Sensors and the Cosmic LFO open: a guided tutorial points here first.
      data-tutorial="orbiter-panels"
    >
      {/* Desktop+tall → expanded vertical icon stack (each a stable MIDI target). Compressed/mobile
          → one drop-up trigger + menu, with the anchors below preserving per-panel MIDI. */}
      <ActionButtonGroup
        container={portalContainer}
        options={options}
        value={active}
        onChange={pick}
        expandable
        collapsed={collapsed}
        orientation="vertical"
        placement="top"
        align="end"
        aria-label={getT()('interaction.menuLabel')}
      />
      {/* Collapsed-only: persistent per-panel MIDI-learn anchors (the menu rows are transient). */}
      {collapsed && (
        <CollapsedMidiAnchors
          items={list.map((p) => ({ componentId: p.action, label: p.label, midiProps: getMidiProps(p.action) }))}
        />
      )}
    </div>
  );
}
