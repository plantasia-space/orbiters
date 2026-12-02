// What this app keeps in the browser's Web Storage: three entries, one per kind, each a bag of the
// names it used to keep one by one (see `deviceBag`). The Privacy Policy lists these three names, so
// a new setting goes into the bag of its kind rather than into a new browser entry.
//
// A legacy prefix must be specific enough that it can never match another bag's name.
import { createDeviceBag } from './deviceBag';

/** This device's preferences: settings a person chose and what the app learned they have seen. */
export const prefsBag = createDeviceBag('local', 'orbiters.prefs', {
  legacy: [
    'performanceMode',
    'audioProfile',
    'audioOffsetMs',
    'audioOffsetBaseLatencyMs',
    'audioOffsetLatencyHint',
    'contextualHints',
    'orbiters:speed-lock-toast:v1',
    'orbiters.studioChromeTheme.v1',
    'orbiters.orchidea.model',
    'orbiters.orchidea.width',
    'orbiters.studio.dockSize',
    'orbiters.studio.views',
    'orbiters.studio.oneGroupSeen',
    'orbiters.studio.phoneNoteHidden',
    'orbiters:room-chat-open',
    'orbiters:midi-takeover',
    'orbiters:midi-autofocus',
    'orbiters:midi-autofocus-migrated',
    'orbiters:capture-aspect',
    'orbiters.suppressedToastKinds',
    'orbiters.midiActivationFailedNotified',
    'orbiters.star',
    'orbiters.offlineDownloads',
  ],
});

/** What the app needs to keep working on this device: its room seats and what it learned of the network. */
export const stateBag = createDeviceBag('local', 'orbiters.state', {
  legacy: ['orbiters:network-speed-hint:v1', 'orbitersRoomIdentities'],
  legacyPrefixes: ['orbiters:audio-proxy-unavailable:'],
});

/** This tab only: ids that must differ between two tabs, and what this tab already asked for. */
export const tabBag = createDeviceBag('session', 'orbiters.tab', {
  legacy: ['uniqueId', 'orbiters-sensor-instance', 'orbitersRoomClientId', 'orbitersRoomReclaimToken'],
  legacyPrefixes: ['orbiters:missing-track-user-settings:'],
});

/** A name the app no longer writes or reads: removed once so it does not stay in the browser. */
const RETIRED_LOCAL = ['orbitersDisplayName'];
if (typeof window !== 'undefined') {
  try {
    for (const key of RETIRED_LOCAL) window.localStorage.removeItem(key);
  } catch {
    /* blocked storage: nothing was written there either */
  }
}
