import { Constants } from '../config/Constants';
import { getT } from '../i18n/index';
import { getLoginPromptHiddenFromUrl } from '../utils/urlParams';
import { requestLoginPrompt, dismissLoginPrompt } from './react/loginPromptBridge';

/** The globals a host page may name the root site through. */
type RootBaseWindow = Window & { ROOT_BASE?: unknown; __ROOT_BASE__?: unknown };

/**
 * @file loginPrompt.ts
 * @description Login-nudge entry for the auth/settings/MIDI flows. Tier-1 migration: the prompt is now
 * the React `LoginPrompt` region (rendered in the HeaderBar). This file is just the imperative bridge —
 * it computes the href/label and forwards to the React sink. No DOM, no positioning, no listeners.
 */

function sanitizeBaseUrl(base: unknown): string {
  if (!base || typeof base !== 'string') return '';
  return base.replace(/\/+$/, '');
}

/**
 * A page of the root app (the main site), by its path.
 * @param path starting with `/`
 */
export function getRootHref(path: string): string {
  const candidates: unknown[] = [
    Constants?.ROOT_BASE,
    typeof window !== 'undefined' ? (window as RootBaseWindow).ROOT_BASE : undefined,
    typeof window !== 'undefined' ? (window as RootBaseWindow).__ROOT_BASE__ : undefined,
    typeof window !== 'undefined' ? window.location?.origin : undefined,
  ];

  const base = candidates.find((value) => typeof value === 'string' && value.trim().length) || '';
  return `${sanitizeBaseUrl(base)}${path}`;
}

/**
 * The root app's login page.
 *
 * `returnTo` is where the visitor should land once they are signed in, as an ABSOLUTE url. It rides
 * on `?redirectTo=`, which is the root app's own existing convention (its middleware and login form
 * both read that param) — the orbiter origin is allowlisted there by exact match, so a value from
 * anywhere else is simply dropped rather than followed. Callers that just want the login page pass
 * nothing and get exactly today's href.
 */
export function getLoginHref(customHref: string | null = null, { returnTo = null }: { returnTo?: string | null } = {}): string {
  if (typeof customHref === 'string' && customHref.trim().length) {
    return customHref.trim();
  }

  const href = getRootHref('/auth/login');
  if (typeof returnTo !== 'string' || !returnTo.trim().length) return href;
  return `${href}?redirectTo=${encodeURIComponent(returnTo.trim())}`;
}

/**
 * Show the login prompt. Left out, the text is the translated call to log in and the link is
 * the login page.
 */
export function ensureLoginPrompt({ text = null, href = null }: { text?: string | null; href?: string | null } = {}): null {
  if (getLoginPromptHiddenFromUrl()) {
    dismissLoginPrompt();
    return null;
  }

  const t = getT();
  const resolvedText =
    typeof text === 'string' && text.trim().length ? text : t('login.cta');

  // Buffered: if the auth flow fires before the React shell mounts, the request is replayed
  // when the LoginPrompt region registers its sink.
  requestLoginPrompt({
    text: resolvedText,
    href: getLoginHref(href),
    ariaLabel: t('login.ariaLabel'),
  });
  return null;
}

export function removeLoginPrompt(): void {
  dismissLoginPrompt();
}
