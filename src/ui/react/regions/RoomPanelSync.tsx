/**
 * @file src/ui/react/regions/RoomPanelSync.tsx
 * @description Wires THIS voice's per-deck PANEL state — the interaction panel (Jamming / Sensors /
 * Cosmic / Playback / MIDI) and the Info-panel open/close — into the room panel bridge, so a slot
 * holder's panel switch mirrors on that deck for everyone (players AND spectators).
 *
 * Inert outside a room (the bridge's publishers stay null until a room client arms them) and for
 * single-orbiter (no voiceId → no per-deck identity to mirror). Renders nothing — it's pure wiring,
 * mounted once per OrbitersUI root inside the EngineProvider + InfoPanelStoreProvider.
 */
import { useEffect } from 'react';
import { useEngineVoiceId, useEnginePanels } from '../engine/EngineContext';
import { useInfoPanelStore } from './InfoPanelStoreContext';
import { isInfoMode, type InfoMode } from './infoPanelStore';
import {
  registerVoicePanelSurface,
  unregisterVoicePanelSurface,
  notifyLocalPanel,
  notifyLocalInfo,
} from '../../../room/roomPanelBridge';

export function RoomPanelSync(): null {
  const voiceId = useEngineVoiceId();
  const panels = useEnginePanels();
  const infoStore = useInfoPanelStore();

  useEffect(() => {
    if (!voiceId) return undefined; // single-orbiter has no per-deck identity to mirror
    registerVoicePanelSurface(voiceId, {
      activate: (panelId: string) => panels.activate(panelId),
      // A wire value is untrusted — only apply a KNOWN info mode (or close on null); ignore junk.
      setInfoMode: (mode) =>
        infoStore.setMode(mode == null ? null : isInfoMode(mode) ? (mode as InfoMode) : infoStore.getMode()),
      panelId: panels.active(),
      infoMode: infoStore.getMode(),
    });
    // A local panel / info change publishes through the bridge (owner-gated in the room client; a
    // remote apply is echo-guarded in the bridge, so this never bounces a mirror back onto the wire).
    const offPanel = panels.subscribe(() => notifyLocalPanel(voiceId, panels.active()));
    const offInfo = infoStore.subscribe(() => notifyLocalInfo(voiceId, infoStore.getMode()));
    return () => {
      offPanel?.();
      offInfo?.();
      unregisterVoicePanelSurface(voiceId);
    };
  }, [voiceId, panels, infoStore]);

  return null;
}
