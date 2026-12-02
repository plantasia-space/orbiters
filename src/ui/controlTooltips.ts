import { ControlHint } from 'plantasia.space-design/react';
import { fetchUserSettings, saveUserSettings } from '../api/settingsApi';
import { configurationEpoch, isConfigurationEpochCurrent } from '../config/configurationMirror';
import { prefsBag } from '../config/deviceStorage';
import { getT } from '../i18n/index';
import { shortcutLabelOf, subscribeShortcutOverrides } from '../input/shortcutSettings';

const ROLE_CONFIG = {
  button: { translationKey: 'tooltips.controls.buttons', placement: 'top' },
  knob: { translationKey: 'tooltips.controls.knobs', placement: 'bottom' },
} as const;
type Role = keyof typeof ROLE_CONFIG;
type Placement = 'top' | 'bottom' | 'auto';
type Entry = { role: Role; messageKey: string | null; title: string | null; hint: ControlHint };
const tooltipRegistry = new Map<HTMLElement, Entry>();
const STORAGE_KEY = 'contextualHints';
let revision = 0;
let hostControlled = typeof document !== 'undefined' && document.documentElement.hasAttribute('data-contextual-hints');
/** The stored value last read, so a `storage` event for another preference changes nothing. */
let lastStored: string | null = null;
function storedPreference(): boolean {
  lastStored = prefsBag.getItem(STORAGE_KEY);
  return lastStored !== 'false';
}
let tooltipsEnabled = hostControlled
  ? document.documentElement.dataset.contextualHints !== 'false'
  : storedPreference();

/**
 * What a control says, with its keyboard shortcut after it when it has one: a control that does what
 * an action of the catalogue does names it (`data-shortcut="orbiters.play.panel.jamming"`), and its
 * tooltip reads "Jamming — A" with whatever key this person has for it.
 */
function resolveTooltipTitle(element: HTMLElement, entry: Entry): string {
  const text = resolveTooltipText(element, entry);
  const actionId = element.getAttribute('data-shortcut');
  const key = actionId ? shortcutLabelOf(actionId) : null;
  return text && key ? `${text} — ${key}` : text;
}

function resolveTooltipText(element: HTMLElement, entry: Entry): string {
  const t = getT();
  const explicitKey = element.getAttribute('data-tooltip-key') || entry.messageKey;
  if (explicitKey) {
    const explicit = t(explicitKey, { defaultValue: '' });
    if (explicit) {
      return explicit;
    }
  }
  const role = entry?.role;
  // Element-specific fallback — show the control's own aria-label/title (e.g. "Play",
  // "Sensors", "x rotation") when no explicit i18n key is set. This lets React controls registered
  // generically (no messageKey) still "tell you what it is" on hover, rather than the generic role
  // copy. Legacy controls pass a messageKey (resolved above), so they are unaffected.
  // A control's `data-hint` (a longer what-it-does, e.g. the Drum Sequencer's) wins over its name.
  const ariaLabel = element?.getAttribute?.('data-hint') || element?.getAttribute?.('aria-label') || entry.title;
  if (ariaLabel) {
    return ariaLabel;
  }
  const fallbackKey = role ? ROLE_CONFIG[role]?.translationKey : null;
  if (fallbackKey) {
    const fallback = t(fallbackKey, { defaultValue: '' });
    if (fallback) {
      return fallback;
    }
  }
  return '';
}


export function attachControlTooltip(element: HTMLElement | null, role: Role = 'button', options: { messageKey?: string; placement?: Placement } = {}): Entry | null {
  if (!element || !ROLE_CONFIG[role]) return null;
  const existing = tooltipRegistry.get(element);
  if (existing) return existing;
  const entry = { role, messageKey: options.messageKey ?? element.getAttribute('data-tooltip-key'), title: element.getAttribute('title') } as Entry;
  const placement = options.placement ?? element.getAttribute('data-tooltip-placement') ?? ROLE_CONFIG[role].placement;
  entry.hint = new ControlHint(element, {
    enabled: tooltipsEnabled,
    getText: () => resolveTooltipTitle(element, entry),
    placement: placement as Placement,
    // Fullscreen portals must be inside the fullscreen element, and inherit the control's theme.
    getContainer: () => hintContainer(element),
    className: 'dark',
  });
  element.setAttribute('data-tooltip-role', role);
  if (entry.messageKey) element.setAttribute('data-tooltip-key', entry.messageKey);
  tooltipRegistry.set(element, entry);
  return entry;
}

export function detachControlTooltip(element: HTMLElement) {
  const entry = tooltipRegistry.get(element);
  if (!entry) return;
  entry.hint.dispose();
  tooltipRegistry.delete(element);
  element.removeAttribute('data-tooltip-role');
}

export function activateMarkedControlTooltips(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>('[data-tooltip-role]').forEach(element => {
    const role = element.getAttribute('data-tooltip-role') as Role;
    if (ROLE_CONFIG[role]) attachControlTooltip(element, role);
  });
}

export function refreshControlTooltip(element: HTMLElement) {
  const entry = tooltipRegistry.get(element);
  if (!entry) return;
  const title = element.getAttribute('title');
  if (title !== null) entry.title = title;
  entry.hint.refresh();
}

// A key changed in the settings: every tooltip that names one says the new key.
subscribeShortcutOverrides(() => refreshControlTooltips());

export function refreshControlTooltips() {
  tooltipRegistry.forEach((_entry, element) => {
    if (!element.isConnected) detachControlTooltip(element);
    else refreshControlTooltip(element);
  });
}

function applyEnabled(enabled: boolean) {
  tooltipsEnabled = Boolean(enabled);
  tooltipRegistry.forEach((entry, element) => {
    if (!element.isConnected) detachControlTooltip(element);
    else entry.hint.setEnabled(tooltipsEnabled);
  });
  document.documentElement.classList.toggle('orbiters-tooltips-on', tooltipsEnabled);
  window.dispatchEvent(new CustomEvent('orbiters:tooltips-changed', { detail: { enabled: tooltipsEnabled } }));
  return tooltipsEnabled;
}

export function areControlTooltipsHostControlled() { return hostControlled; }

export function isControlTooltipsEnabled() { return tooltipsEnabled; }


function hintContainer(element: HTMLElement): HTMLElement {
  const host = element.closest<HTMLElement>('[id^="orbiters-react-ui-root"]');
  const voiceId = host?.id.replace(/^orbiters-react-ui-root-?/, '');
  const scope = Array.from(document.querySelectorAll<HTMLElement>('.orbiters-portal-scope'))
    .find(node => (node.dataset.voiceId ?? '') === (voiceId ?? ''));
  return scope ?? (document.fullscreenElement as HTMLElement | null) ?? document.body;
}

/** A user choice, persisted locally and merge-saved for the signed-in account. */
export function setControlTooltipsEnabled(enabled: boolean) {
  revision++;
  const value = applyEnabled(enabled);
  if (!hostControlled) {
    // Session-only in storage-blocked profiles.
    prefsBag.setItem(STORAGE_KEY, String(value));
    lastStored = String(value);
  }
  if (hostControlled) {
    window.dispatchEvent(new CustomEvent('plantasia:contextual-hints-requested', { detail: { enabled: value } }));
  } else {
    void saveUserSettings({ general: { tooltipsEnabled: value } });
  }
  return value;
}

/** Account values override the device default unless a host or newer user choice already answered. */
export async function hydrateControlTooltips() {
  if (hostControlled) return;
  const askedAt = revision;
  const epoch = configurationEpoch();
  const settings = await fetchUserSettings() as { general?: { tooltipsEnabled?: boolean } } | null;
  if (hostControlled || askedAt !== revision || !isConfigurationEpochCurrent(epoch) || !settings) return;
  const value = settings.general?.tooltipsEnabled;
  applyEnabled(typeof value === 'boolean' ? value : true);
}

export function resetControlTooltipsForIdentityChange() {
  revision++;
  if (!hostControlled) applyEnabled(storedPreference());
}

if (typeof window !== 'undefined') {
  window.addEventListener('languageChanged', refreshControlTooltips);
  window.addEventListener('plantasia:contextual-hints-changed', (event) => {
    hostControlled = true;
    revision++;
    applyEnabled((event as CustomEvent<{ enabled: boolean }>).detail.enabled);
  });
  // Another tab changed its preferences: the event names the whole bag, so act only when this one
  // preference really changed.
  window.addEventListener('storage', (event) => {
    if (hostControlled || event.key !== prefsBag.name) return;
    if (prefsBag.getItem(STORAGE_KEY) === lastStored) return;
    revision++;
    applyEnabled(storedPreference());
  });
}

