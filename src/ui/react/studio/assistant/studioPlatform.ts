/**
 * @file src/ui/react/studio/assistant/studioPlatform.ts
 * @description Orchidea's platform set in the Orbiter Studio: what is not tied to this Orbiter (the
 * help pages, the plans, search across Plantasia Space, the person's library, stars, collections,
 * archive, notifications, plan and credits), written once in Orchidea and called here straight to
 * the API with the viewer's auth (`platformRequest`). A registry of its own beside the Studio's:
 * the Studio's buttons never call it, and its writes are undone by their reverses, which
 * `combineHistories` joins to the Studio's snapshots so one request stays one undo. The studio light
 * (`light.*`) rides along: it is the person's own setting, not this Orbiter's, and its changes are
 * undone the same way.
 */
import {
  combineHistories,
  createUndoGroups,
  itemPagePath,
  keepReused,
  platformCapabilities,
  type AssistantHistory,
  type PlatformHost,
  type UndoReport,
} from 'plantasia.space-orchidea/assistant';
import { createCapabilityRegistry } from 'plantasia.space-orchidea/capabilities';
import i18next from '../../../../i18n/index';
import { siteUrl } from '../../../../config/siteUrl';
import { platformRequest } from '../session/orbiterApi';
import { undoableLight } from '../../../../light/lightCapabilities';

/** An item's page on plantasia.space, in the reader's language; none without the site's origin or a page. */
export function platformLink(kind: string, id: string): string | undefined {
  const path = itemPagePath(kind, id);
  return (path && siteUrl(i18next.language, path)) || undefined;
}

interface StudioPlatformOptions {
  /** The API path's caller; the viewer's own by default. */
  request?: PlatformHost['request'];
  /** The reader's language, for the help pages and the plans. */
  locale?: () => string;
  /** The item open in this Studio: it is never archived from here, under the Studio editing it. */
  isOpen?: PlatformHost['isOpen'];
  /** What each undo could not put back (changed since). */
  onUndone?: (report: UndoReport) => void;
}

export function createStudioPlatform({ request = keepReused(platformRequest), locale, isOpen, onUndone }: StudioPlatformOptions = {}) {
  const undo = createUndoGroups({ onUndone });
  const { help, reads, writes } = platformCapabilities({ request, link: platformLink, app: 'orbiters', locale, isOpen }, undo);
  return {
    /** The platform tools, beside the Studio's in `createAssistant({ registries })`. */
    registry: createCapabilityRegistry().registerAll([...help, ...reads, ...writes.descriptors]),
    /** The studio light's actions, its changes undone with the request. */
    light: undoableLight(undo),
    /** The Studio's history and the platform writes' reverses, as one undo per request. */
    history: (studio: AssistantHistory) => combineHistories(studio, undo),
  };
}
