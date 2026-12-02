/**
 * @file src/ui/react/OrbitersUI.tsx
 * @description The single React root for the orbiters UI shell (strategy §5) — the
 * sole UI now (the legacy `.ui-overlay`/WAC chrome has been removed). Renders the
 * React-owned regions inside the EngineProvider, over the Three.js canvas.
 *
 * The root element itself is pointer-transparent; each region opts pointer events
 * back in via `data-ui-interactive`, so clicks pass through to the canvas elsewhere.
 *
 * The dimension selector is a standalone bottom-left region — a
 * column of I/II/III buttons above the transport — not inside the header.
 */
import { lazy, Suspense } from 'react';
import { TooltipConfigProvider, TooltipProvider } from 'plantasia.space-design/react';
import { IconProvider } from 'plantasia.space-design/icons';
import { EngineProvider } from './engine/EngineContext';
import type { EngineContextValue } from './engine/engineTypes';
import { getHerbariumBase } from '../../utils/cdnAssets';
import { NumericKeyboardProvider } from './numeric-keyboard/NumericKeyboardProvider';
import { PortalContainerProvider } from './PortalContainerProvider';
import { RegionErrorBoundary } from './RegionErrorBoundary';
import { GridOverlay } from './regions/GridOverlay';
import { HeaderBar } from './regions/HeaderBar';
import { MidiLearnHeader } from './regions/MidiLearnHeader';
import { DimensionSelector } from './regions/DimensionSelector';
import { GainRail } from './regions/GainRail';
import { XYZControls } from './regions/XYZControls';
import { InteractionMenu } from './regions/InteractionMenu';
import { PlayFrame } from './regions/PlayFrame';
import { PlaybackPanel } from './regions/PlaybackPanel';
import { PatternLaunches } from './regions/PatternLaunches';
import { ClipLaunches } from './regions/ClipLaunches';
import { InfoPanel } from './regions/InfoPanel';
import { InfoPanelStoreProvider } from './regions/InfoPanelStoreContext';
import { RoomPanelSync } from './regions/RoomPanelSync';
import { MultiOrbiterFocusFrame } from './regions/MultiOrbiterFocusFrame';
import { DeckHolders } from './regions/DeckHolders';
import { AttributionSweep } from './regions/AttributionSweep';
import { SensorPairingDialog } from './regions/SensorPairingDialog';
import { CaptureDialog } from './regions/CaptureDialog';
import { LoadMappingsDialog } from './regions/LoadMappingsDialog';
import { ToasterHost } from './ToasterHost';
import { useTooltipsEnabled } from './regions/useControlTooltips';
import { isStudioEnabled } from './studio/session/studioMode';
import { BodySwitcher } from './regions/BodySwitcher';
import { StageDimensions } from './regions/stageSlots';
import { BusDimensionTargets } from './regions/BusDimensionTargets';
import { PlayStageSlots } from './regions/PlayStageSlots';
import { PlayOrbiterTutorial } from './tutorial/PlayOrbiterTutorial';

// The Studio loads on demand, so the play build does not carry it.
const StudioShell = lazy(() =>
  import('./studio/shell/StudioShell').then((m) => ({ default: m.StudioShell })),
);

export interface OrbitersUIProps {
  engine: EngineContextValue;
}

export function OrbitersUI({ engine }: OrbitersUIProps) {
  // Icon bytes are fetched live from the Herbarium CDN by the design-lib `<Icon>`.
  // The lib's baked `ICON_BASE_URL` points at PRODUCTION herbarium, so in development
  // it serves the stale prod icons instead of the dev ones. Respect the orbiters
  // env var (`VITE_PUBLIC_HERBARIUM_BASE` → dev-herbarium in dev, herbarium in prod —
  // the same source the legacy `cdnAssets` util reads) by overriding the lib base via
  // `IconProvider`. Empty/unset → undefined → the lib's own default (production), so
  // there's no regression when the env var is absent.
  const herbariumBase = getHerbariumBase() || undefined;
  // Each region is isolated: a runtime crash falls back to the legacy chrome
  // mounted underneath (RegionErrorBoundary), so one broken region can't blank
  // the shell or take down its siblings — important while `?ui=react` is still
  // being verified region-by-region.
  // In Studio mode the play UI is wrapped by the Studio's shell. It's still ONE root under the same
  // providers — the Studio inherits EngineProvider / Icon / theme / NumericKeyboard.
  // Play mode renders the play shell full-screen.
  const studio = isStudioEnabled();
  const playShell = (
    // Play's own stage slots when no Studio wraps it: a Moon or Star pick shows and drives that body's
    // dimensions. Above the frame, so the frame sees the same panels the regions do.
    <PlayStageSlots>
    {/* The root measures its own box (the tile, the Studio stage or the window) and lays the regions
        out in it: every size decision below reads that box, never the window. */}
    <PlayFrame>
          {/* Focused-tile marker in the multi-orbiter view — the design-kit corner brackets on the
              focused tile only (renders nothing in single-orbiter). Pointer-transparent overlay.
              Boundaried like the real regions: a lib render throw drops only the marker, not the tile. */}
          <RegionErrorBoundary region="MultiOrbiterFocusFrame">
            <MultiOrbiterFocusFrame />
          </RegionErrorBoundary>
          {/* Who the score currently lets play THIS deck, as a small stack of faces under the top
              row. A grant, not a lease — the badge on a knob says who has their hand on it right
              now; this says who may drive the deck at all. Renders nothing in single-orbiter (no
              tiles, no voice) and nothing on a deck nobody holds. */}
          <RegionErrorBoundary region="DeckHolders">
            <DeckHolders />
          </RegionErrorBoundary>
          {/* Debug-only: a visible tint of the named grid areas (`?grid=1`). Direct grid
              children so they line up with the regions. Off by default, pointer-transparent. */}
          <GridOverlay />
          <RegionErrorBoundary region="HeaderBar">
            <HeaderBar />
          </RegionErrorBoundary>
          {/* The MIDI-learn controls, in their own reserved row under the header — the header row
              cannot hold them once learn mode also adds a CH/CC badge to every mappable control and
              an anchor chip to every collapsed menu. The row exists only while learning, and
              RESERVES its strip: what is below shifts down instead of being covered. */}
          <RegionErrorBoundary region="MidiLearnHeader">
            <MidiLearnHeader />
          </RegionErrorBoundary>
          {/* XYZControls renders the per-axis cosmic stack inline, mirroring the legacy
              `.xyz-column` — so there is no separate Cosmic region to mount. What it shows
              is decided by `usePanelLayers`, not by the active panel alone. */}
          <RegionErrorBoundary region="XYZControls">
            <XYZControls />
          </RegionErrorBoundary>
          {/* The bottom-LEFT button column, answering the panel stack in the bottom right: what
              you are looking AT (the dimensions, and which body the camera orbits) against what
              you are playing WITH. One grid of identical cells — which is why the dimensions no
              longer size themselves to their own numerals ("I" is not "III"). The dimensions sit on
              top, I to III downwards; the bodies (Star, Moon, World) under them, the same control in
              play and in the Studio. */}
          <div className="orbiters-react-ui__view-rail" data-ui-react-region="view-rail">
            <RegionErrorBoundary region="DimensionSelector">
              {/* A Studio stage draws its own, for the body it edits (stageSlots.ts). */}
              <StageDimensions>
                <DimensionSelector />
              </StageDimensions>
              {/* The Moon's and the Star's dimensions as MIDI targets, whichever body shows. */}
              <BusDimensionTargets />
            </RegionErrorBoundary>
            <RegionErrorBoundary region="BodySwitcher">
              <BodySwitcher />
            </RegionErrorBoundary>
          </div>
          {/* Playback owns distinct bottom-area DOM (the waveform + zoom strip), so it
              is its OWN region — gated internally to the `playback` panel. */}
          <RegionErrorBoundary region="PlaybackPanel">
            <PlaybackPanel />
          </RegionErrorBoundary>
          {/* A step sequencer's pattern waiting for the launch grid switches whichever surface is open. */}
          <RegionErrorBoundary region="PatternLaunches">
            <PatternLaunches />
          </RegionErrorBoundary>
          {/* So does a dimension's clip waiting for it. */}
          <RegionErrorBoundary region="ClipLaunches">
            <ClipLaunches />
          </RegionErrorBoundary>
          {/* Right rail: the gain rail (grows to fill) stacked above the interaction
              menu (pinned to the bottom), as ONE column spanning the middle+bottom grid rows. This
              decouples the right column from the CENTER column's height — when the Cosmic LFO stack
              makes the center tall, the rail uses the right column's freed vertical space instead of
              being squeezed by the shared middle row (Bruna). */}
          <div className="orbiters-react-ui__right-rail" data-ui-react-region="right-rail">
            <RegionErrorBoundary region="GainRail">
              <GainRail />
            </RegionErrorBoundary>
            <RegionErrorBoundary region="InteractionMenu">
              <InteractionMenu />
            </RegionErrorBoundary>
          </div>
          {/* Phase 2: the Info panel (Engine Monitor / Track / World / Orbiter) — a top slide-down
              overlay opened from the header Information menu, replacing the legacy info grid. */}
          <RegionErrorBoundary region="InfoPanel">
            <InfoPanel />
          </RegionErrorBoundary>
          {/* In the capture window, auto-sweep the credits (Track/World/Orbiter) into the
              recorded video when capture starts, then return to the engine view. No-op elsewhere. */}
          <AttributionSweep />
    </PlayFrame>
    </PlayStageSlots>
  );

  const hintsEnabled = useTooltipsEnabled();

  return (
    <TooltipConfigProvider enabled={hintsEnabled}>
      <TooltipProvider>
        <EngineProvider value={engine}>
          <IconProvider baseUrl={herbariumBase}>
            {/* The per-voice, orbiter-themed portal container. Every orbiter chrome portal
                (keypad, menus, tooltips, dialogs) renders into it so it carries the ORBITER's theme,
                not the host page's (the feed realm's root/user theme). Inside EngineProvider so it can
                read `voiceId`; wraps the keypad + dialogs so they can consume it. */}
            <PortalContainerProvider>
            <NumericKeyboardProvider>
              {/* Per-voice Info-panel (Engine Monitor / "Monitor Control") open-state. Scoped to
                  THIS OrbitersUI root so each multi-orbiter tile toggles its monitor independently. The
                  producer (HeaderBar menu) + consumers (InfoPanel, AttributionSweep) all read this one
                  store. Wraps the whole shell incl. the portal'd dialogs (harmless — they don't use it). */}
              <InfoPanelStoreProvider>
                {/* Per-deck panel mirror wiring (room mode): mirrors this deck's panel + info-panel to
                    every client. Inert outside a room / for single-orbiter. Renders nothing. */}
                <RoomPanelSync />
                {studio ? (
                  // The Studio. No fallback: the play UI mounts once, inside the shell, when the chunk
                  // arrives (a fallback copy would mount it twice).
                  <Suspense fallback={null}>
                    <StudioShell>{playShell}</StudioShell>
                  </Suspense>
                ) : (
                  playShell
                )}
                {/* App-wide pairing dialog (Tier-1 migration): a portal'd Dialog driven by the
                    `connection.pairing` surface. Outside the per-region boundaries since it isn't a
                    grid region — it overlays the whole shell when the manager opens it. */}
                <SensorPairingDialog />
                {/* "Play an Orbiter", when the address asks for it: on the play page of one Orbiter
                    (not the Studio, not an Orbiter a host page plays among others). */}
                {!studio && engine.voiceId == null && (
                  <RegionErrorBoundary region="PlayOrbiterTutorial">
                    <PlayOrbiterTutorial />
                  </RegionErrorBoundary>
                )}
                {/* App-wide capture-format dialog (RECORD flow): a portal'd Dialog opened by the Transport
                    RECORD button via `captureDialogStore`; picks the aspect, then opens the capture window. */}
                <CaptureDialog />
                {/* App-wide load-saved-MIDI-mappings dialog: a portal'd Dialog opened by the
                    MIDI-mode header "Open" button via `loadMappingsDialogStore`. */}
                <LoadMappingsDialog />
                {/* App-wide toaster (Tier-1 migration): mounts sonner + registers the sink that
                    `AppNotifications.showToast` forwards to when the shell is up. */}
                <ToasterHost />
              </InfoPanelStoreProvider>
            </NumericKeyboardProvider>
            </PortalContainerProvider>
          </IconProvider>
        </EngineProvider>
      </TooltipProvider>
    </TooltipConfigProvider>
  );
}
