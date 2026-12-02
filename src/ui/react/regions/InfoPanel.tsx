/**
 * @file src/ui/react/regions/InfoPanel.tsx
 * @description The React Info panel (Phase 2, react-ui-go-live-roadmap §Phase 2). Rebuilds the
 * legacy slide-down info grid (`#collapseInfoMenu`, `visibility:collapse` under `?ui=react`) as a
 * React-owned region so React owns the overlay — the prerequisite for T8b deleting the legacy grid.
 *
 * Style (Bruna's device feedback): NOT a box — transparent text integrated at the TOP-LEFT, below
 * the header icons, in two columns (label · value), like the legacy readout. A centered card covered
 * the scene; this sits in it.
 *
 * Four views, chosen from the header Information menu:
 *   - MONITOR — what the SELECTED dimension's axes (x/y/z) drive in its module chain. Nothing is
 *     drawn here for it: its screens and lines are columns over the knobs (see CrossMonitor).
 *   - TRACK / ENTANGLED-WORLD / ORBITER — static metadata rows (the `info` surface).
 *
 * Open/close + active view live in `infoPanelStore` (shared with the HeaderBar menu, its sibling).
 */
import { useEngineInfo } from '../engine/EngineContext';
import {
  useEngineSubscription,
  useEngineSnapshot,
} from '../engine/useEngineSubscription';
import { type InfoMode } from './infoPanelStore';
import { useInfoPanelStore } from './InfoPanelStoreContext';
import { getT } from '../../../i18n/index';

/** i18n key for each info view's display name (shared with the header Information menu). */
const MODE_LABEL_KEYS: Record<InfoMode, string> = {
  monitor: 'topBar.menu.engineMonitor',
  track: 'topBar.menu.track',
  'entangled-world': 'topBar.menu.entangledWorld',
  orbiter: 'topBar.menu.orbiter',
};

/** A label·value row shared by every view. */
interface Row {
  key: string;
  label: string;
  value: string;
}

/** Static metadata rows (Track / Entangled World / Orbiter). The orbiter view follows the active
 *  dimension, so the snapshot re-reads on dimension change (the `info` surface subscribes to it). */
function useTagRows(mode: InfoMode): Row[] {
  const info = useEngineInfo();
  const rows = useEngineSnapshot(info, () => info.getTags(mode), [mode]);
  return rows.map((r, i) => ({ key: `${r.label}-${i}`, label: r.label, value: r.value }));
}

function Rows({ rows, empty }: { rows: Row[]; empty: string }) {
  if (!rows.length) {
    return <p className="orbiters-react-ui__info-empty">{empty}</p>;
  }
  return (
    <dl className="orbiters-react-ui__info-rows">
      {rows.map((row) => (
        <div key={row.key} className="orbiters-react-ui__info-row">
          <dt className="orbiters-react-ui__info-row-label">{row.label}</dt>
          <dd className="orbiters-react-ui__info-row-value">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function InfoTagsView({ mode }: { mode: InfoMode }) {
  return <Rows rows={useTagRows(mode)} empty="No information available." />;
}

export function InfoPanel() {
  // Re-render when the header menu opens/switches/closes the panel. Per-voice store.
  const infoStore = useInfoPanelStore();
  useEngineSubscription(infoStore);
  const mode = infoStore.getMode();
  // The monitor's own view is over the knobs, not in this panel.
  if (!mode || mode === 'monitor') return null;

  return (
    <div
      className="orbiters-react-ui__info-panel"
      data-ui-interactive
      data-ui-react-region="info-panel"
      data-info-mode={mode}
      role="dialog"
      aria-label={`${getT()(MODE_LABEL_KEYS[mode])} information`}
    >
      <InfoTagsView mode={mode} />
    </div>
  );
}
