/**
 * Orchidea in the Orbiter Studio: the flower in the header opens the assistant's panel on the stage's
 * right edge. Everything the panel is lives in Orchidea (`OrchideaAssistant`); this file is the
 * Studio's wiring: the Studio's own registry (the one the server's catalog was exported from), its
 * history (one request = one undo step), the platform route through the app's API client, and the
 * Studio's words.
 *
 * The button shows only to someone the route lets use the assistant here (its plan), and never in
 * the editor demo, which saves nothing.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Button, Drawer, DrawerContent, DrawerTitle, Orchidea, SideDock } from 'plantasia.space-design/react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  createAssistant,
  createConfirmQueue,
  createEventStream,
  createRouteTransport,
  type AssistantHistory,
  type EventStream,
  type RouteRequest,
  type RouteTransport,
} from 'plantasia.space-orchidea/assistant';
import {
  createOrchideaSession,
  DEFAULT_LABELS,
  ES_LABELS,
  OrchideaAssistant,
  useHandoff,
  type OrchideaLabels,
  type OrchideaSession,
} from 'plantasia.space-orchidea/assistant/react';

import { siteUrl } from '../../../../config/siteUrl';
import i18next, { getT } from '../../../../i18n/index';
import { isDemoReadOnly } from '../../../../offline/offlineMode';
import { studioChromeRef } from '../../../studioChromeTheme';
import { apiJson, ApiError } from '../session/orbiterApi';
import { resolveApiBase } from '../../../../api/httpClient';
import { resolveViewerAuth } from '../../../../auth/viewerAuth';
import { STUDIO_SUGGESTIONS } from './orchidea-suggestions';
import { studioAssistantRegistry } from './assistantCapabilities';
import { createStudioPlatform } from './studioPlatform';
import type { StudioEars } from './assistantSenses';
import { DIMENSIONS } from '../rack/stageRack';
import { BUS_BODIES, busDimensionId, type BusBody } from '../../../../audio/mainBus';
import { useEngineDeck, useEngineDims, useEngineModules, useEngineScene, useEngineTransport } from '../../engine/EngineContext';
import { useLanguage } from '../session/useLanguage';
import { prefsBag } from '../../../../config/deviceStorage';

const tr = (key: string, defaultValue: string, vars?: Record<string, unknown>) =>
  getT()(`studio.orchidea.${key}`, { defaultValue, ...vars }) as string;

// The person's last model pick (a sku from the services catalog), remembered on this device.
const MODEL_KEY = 'orbiters.orchidea.model';

// Private mode: the default model next time.
const readModel = (): string | null => prefsBag.getItem(MODEL_KEY);
const writeModel = (sku: string) => prefsBag.setItem(MODEL_KEY, sku);

// The panel's width, as the person last left it, remembered on this device.
const WIDTH_KEY = 'orbiters.orchidea.width';
/** The panel's narrowest and widest (px); past half the Studio's width the stage keeps the rest. */
export const PANEL_MIN = 320;
export const PANEL_MAX = 640;
const PANEL_DEFAULT = 380;

function readPanelWidth(): number {
  const stored = Number(prefsBag.getItem(WIDTH_KEY));
  return stored >= PANEL_MIN && stored <= PANEL_MAX ? stored : PANEL_DEFAULT;
}

// Private mode: the default width next time.
const writePanelWidth = (width: number) => prefsBag.setItem(WIDTH_KEY, String(width));

/** The app's API client, with the route's error `code` on what it throws. */
const request: RouteRequest = async (path, init) => {
  try {
    // The route names its paths from the API root (`/v1/orchidea/…`); the app's client already
    // stands on `/v1`.
    return await apiJson(path.replace(/^\/v1(?=\/)/, ''), init);
  } catch (err) {
    if (err instanceof ApiError) {
      const body = (err.body ?? {}) as { code?: string };
      throw Object.assign(err, { code: body.code ?? `HTTP_${err.status ?? 'ERROR'}` });
    }
    throw err;
  }
};

let studioEvents: EventStream | null = null;
/** The person's event stream, with the viewer's bearer: a step is answered there, never in one long call. */
function events(): EventStream {
  studioEvents ??= createEventStream({
    url: `${resolveApiBase()}/events`,
    headers: async (): Promise<Record<string, string>> => {
      const { authToken } = await resolveViewerAuth();
      return authToken ? { Authorization: authToken.startsWith('Bearer ') ? authToken : `Bearer ${authToken}` } : {};
    },
  });
  return studioEvents;
}

/** A number as the reader writes it (1.000 in Spanish). Credits come whole from the backend: nothing is rounded here. */
const formatCredits = (n: number) => new Intl.NumberFormat(i18next.language || undefined).format(n);

function labels(): Partial<OrchideaLabels> {
  return {
    placeholder: tr('placeholder', 'Ask Orchidea…'),
    inputLabel: tr('inputLabel', 'Message to Orchidea'),
    undoUnavailable: tr('undoUnavailable', 'This request can no longer be undone here.'),
    send: tr('send', 'Send'),
    stop: tr('stop', 'Stop'),
    close: tr('close', 'Close'),
    newConversation: tr('newConversation', 'New conversation'),
    model: tr('model', 'Model'),
    // A model's price is the backend's plan (what a request usually comes to and what it holds).
    modelPrice: {
      credits: (n) => tr('modelPriceCredits', '{{n}} credits', { count: n, n: formatCredits(n) }),
      upTo: (n) => tr('modelPriceUpTo', 'up to {{n}}', { n: formatCredits(n) }),
    },
    modelCostUnit: tr('modelCostUnit', 'per request'),
    costDetails: tr('costDetails', 'Show cost details'),
    titlePlaceholder: tr('titlePlaceholder', 'New conversation'),
    creditsLeft: (n) => tr('creditsLeft', '{{n}} credits left', { count: n, n: formatCredits(n) }),
    getCredits: tr('getCredits', 'Get credits'),
    costLine: (model, steps, credits) =>
      [
        model,
        steps == null ? null : tr('costSteps', '{{n}} steps', { count: steps, n: steps }),
        tr('costCredits', '{{n}} credits', { count: credits, n: formatCredits(credits) }),
      ]
        .filter(Boolean)
        .join(' · '),
    costHeld: (held, back) => tr('costHeld', 'held {{held}}, {{back}} back', { held: formatCredits(held), back: formatCredits(back) }),
    insufficientCredits: (model, cap, balance) =>
      tr('insufficientCredits', 'A {{model}} request needs up to {{cap}} credits held while it runs. You have {{balance}}.', {
        count: cap,
        model,
        cap: formatCredits(cap),
        balance: formatCredits(balance),
      }),
    useModel: (model, typical) => tr('useModel', 'Use {{model}} (~{{typical}})', { model, typical: formatCredits(typical) }),
    // The credits' drop-up and details keep Orchidea's own words, with the platform's name for them.
    credits: {
      ...(i18next.language.split('-')[0] === 'es' ? ES_LABELS : DEFAULT_LABELS).credits,
      title: tr('creditsTitle', 'Credits'),
      info: tr('creditsInfo', 'About your credits'),
      detailsTitle: tr('creditsDetailsTitle', 'Your credits'),
    },
    buyCredits: tr('buyCredits', 'Get credits'),
    creditsSpent: (n) => tr('creditsSpent', '{{n}} credits spent', { count: n, n: formatCredits(n) }),
    undo: tr('undo', 'Undo this request'),
    undone: tr('undone', 'Undone'),
    thinking: tr('thinking', 'Thinking'),
    done: tr('done', 'Done'),
    loadingConversations: tr('loadingConversations', 'Loading conversations'),
    needsOk: tr('needsOk', 'Needs your OK'),
    allow: tr('allow', 'Allow'),
    skip: tr('skip', 'Skip'),
    hello: (name) => tr('hello', 'Hi **{{name}}**!', { name }),
    helloNoName: tr('helloNoName', 'Hi!'),
    intro: tr('intro', 'What shall we change in this Orbiter?'),
    suggestionsLabel: tr('suggestionsLabel', 'Suggestions'),
    unavailable: tr('unavailable', 'Orchidea is not available on your plan.'),
    ratingThanks: tr('ratingThanks', 'Thanks for telling us.'),
    answerActions: tr('answerActions', 'Answer actions'),
    copy: tr('copy', 'Copy'),
    copied: tr('copied', 'Copied'),
    minimize: tr('minimize', 'Minimise'),
    menu: tr('menu', 'Conversations menu'),
    conversations: tr('conversations', 'Your conversations'),
    keepConversations: tr('keepConversations', 'Keep my conversations'),
    back: tr('back', 'Back'),
    noConversations: tr('noConversations', 'No saved conversations here yet.'),
    untitled: tr('untitled', 'Untitled'),
    conversationsCap: (n) => tr('conversationsCap', 'Only the latest {{n}} conversations are kept.', { n: formatCredits(n) }),
    deleteConversation: tr('deleteConversation', 'Delete conversation'),
    renameHint: tr('renameHint', 'Double-click to rename'),
    renameLabel: tr('renameLabel', 'Conversation name'),
    showMore: tr('showMore', 'Show older conversations'),
    deleteTitle: tr('deleteTitle', 'Delete this conversation?'),
    deleteBody: tr('deleteBody', 'It is deleted for good, with everything in it.'),
    delete: tr('delete', 'Delete'),
    cancel: tr('cancel', 'Cancel'),
    remembersFrom: tr('remembersFrom', 'Orchidea remembers from here'),
    sendConversation: tr('sendConversation', 'Send this conversation'),
    rating: tr('rating', 'Rate this conversation'),
    ratingUp: tr('ratingUp', 'Good answer'),
    ratingDown: tr('ratingDown', 'Not a good answer'),
    noteLabel: tr('noteLabel', 'A note for the team'),
    notePlaceholder: tr('notePlaceholder', 'What went right or wrong (optional)'),
    sent: tr('sent', 'Sent. Thank you for helping improve Orchidea.'),
    working: (n) => (n ? tr('workingCount', 'Working · {{n}}', { n: formatCredits(n) }) : tr('working', 'Working')),
    changes: (n) => tr('changes', '{{n}} changes', { count: n, n: formatCredits(n) }),
    noChanges: tr('noChanges', 'No changes'),
    undoFailed: (message) => tr('undoFailed', 'Could not undo: {{message}}', { message }),
    loadFailed: tr('loadFailed', 'Orchidea could not load.'),
    retry: tr('retry', 'Try again'),
    status: {
      asleep: tr('status.asleep', 'resting'),
      idle: tr('status.idle', 'here'),
      listening: tr('status.listening', 'listening'),
      thinking: tr('status.thinking', 'thinking'),
      acting: tr('status.acting', 'changing'),
      asking: tr('status.asking', 'needs your OK'),
      done: tr('status.done', 'done'),
    },
    error: (code, message) => {
      const own = tr(`errors.${code}`, '');
      if (own) return own;
      // A code new to the Studio keeps Orchidea's own (English) words; one Orchidea has none for
      // either says what went wrong in the server's message, in the reader's language.
      const lib = DEFAULT_LABELS.error(code, message);
      return lib !== DEFAULT_LABELS.error('', message)
        ? lib
        : tr('errorUnknown', 'Something went wrong: {{message}}', { message });
    },
    outcome: {
      cancelled: tr('outcome.cancelled', 'Stopped.'),
      refused: tr('outcome.refused', 'The model declined this request.'),
      max_tokens: tr('outcome.max_tokens', 'The answer ran too long and was cut short.'),
      step_limit: tr('outcome.step_limit', 'Stopped at the limit for one request; what it did stays. Ask again to go on.'),
    },
  };
}

interface StudioForAssistant {
  capabilities: Parameters<typeof studioAssistantRegistry>[0];
  assistantHistory: AssistantHistory;
  view: { getSnapshot: () => { step: string } };
  docGeneration: () => number;
  setEars: (ears: StudioEars) => () => void;
}

/**
 * Hand the session the voice's probes while the Studio is open: the meters' level taps, a module
 * screen's spectrum tap and the scene's frame clock. Nothing is opened here; a reading opens its own.
 */
function useAssistantEars(session: StudioForAssistant) {
  const modules = useEngineModules();
  const dims = useEngineDims();
  const scene = useEngineScene();
  const deck = useEngineDeck();
  const transport = useEngineTransport();
  useEffect(() => session.setEars({
    // The World's dimension is the voice's own, at the same place; the Moon's and the Star's are `moon:I`.
    dimensionId: (body, dimension) => ((BUS_BODIES as readonly string[]).includes(body)
      ? busDimensionId(body as BusBody, dimension)
      : dims.list()[DIMENSIONS.indexOf(dimension)]?.id ?? null),
    level: (dimensionId, slotId) => modules.level(dimensionId, slotId),
    dimensionLevel: (dimensionId) => modules.dimensionLevel(dimensionId),
    bodyLevel: (body) => modules.bodyLevel(body),
    spectrum: (dimensionId, slotId, frequencies) => modules.spectrum(dimensionId, slotId, frequencies),
    scene,
    lead: () => {
      const { audioTonality, audioTempo } = deck.read();
      return { audioTonality, audioTempo };
    },
    playing: () => transport.isPlaying(),
  }), [session, modules, dims, scene, deck, transport]);
}

export interface StudioAssistantWiring {
  chat: OrchideaSession;
  route: RouteTransport;
  allowed: () => boolean;
}

/**
 * The Studio's assistant, for as long as this Orbiter is open: the assistant, its route and the
 * session the panel reads. No subscriptions here, so assistant events never re-render the shell;
 * the button and the panel below read what they need.
 */
export function useStudioAssistant({ session, orbiterId }: { session: StudioForAssistant; orbiterId: string | null }): StudioAssistantWiring {
  useAssistantEars(session);
  const demo = isDemoReadOnly();
  const wiring = useMemo(() => {
    const confirms = createConfirmQueue();
    const route = createRouteTransport({
      app: 'orbiters',
      request,
      entity: () => ({ type: 'orbiter', id: orbiterId ?? '' }),
      events: events(),
    });
    // The Studio's own registry (the one the server's catalog was exported from), closed to a
    // request that outlives its document: once another Orbiter is loaded, its tools are refused.
    const registry = studioAssistantRegistry(session.capabilities);
    const generation = session.docGeneration();
    const guarded = {
      ...registry,
      invoke: (name: string, args?: Record<string, unknown>, opts?: Parameters<typeof registry.invoke>[2]) => {
        if (session.docGeneration() !== generation) {
          return Promise.reject(Object.assign(new Error('Another Orbiter is open now.'), { code: 'DOCUMENT_CHANGED' }));
        }
        return registry.invoke(name, args, opts);
      },
    };
    // What isn't tied to this Orbiter (search, the library, stars, collections, help pages, plans):
    // Orchidea's platform set, its writes undone with the request's Studio edits.
    const platform = createStudioPlatform({
      locale: () => i18next.language,
      isOpen: (kind, id) => kind === 'orbiter' && id === orbiterId?.toLowerCase(),
    });
    const assistant = createAssistant({
      app: 'orbiters',
      registries: [guarded, platform.registry, platform.light],
      transport: route,
      history: platform.history(session.assistantHistory),
      confirm: confirms.confirm,
      context: () => ({ step: session.view.getSnapshot().step }),
    });
    const chat = createOrchideaSession({ assistant, route, confirms, sku: readModel() });
    return { assistant, chat, route };
  }, [session, orbiterId]);

  // Listening for as long as the Studio shows this Orbiter (the panel may be closed). Letting go
  // stops a running request; the session still ends its turn before it stops listening.
  useEffect(() => {
    const disconnect = wiring.chat.connect();
    if (!demo && orbiterId) void wiring.chat.load(i18next.language);
    return () => {
      wiring.assistant.cancel();
      disconnect();
    };
  }, [wiring, demo, orbiterId]);

  return useMemo(
    () => ({
      chat: wiring.chat,
      route: wiring.route,
      allowed: () => {
        const snap = wiring.chat.getSnapshot();
        const config = snap.config.status === 'ready' ? snap.config.config : null;
        return Boolean(config?.enabled && config.planAllowed) && !demo && Boolean(orbiterId);
      },
    }),
    [wiring, demo, orbiterId],
  );
}

/**
 * A request asked on the site, waiting for this Orbiter: Orchidea's pick-up (claimed as soon as the
 * Orbiter is known, put in the input box unsent, the panel opens on it once allowed).
 */
export function useStudioHandoff(wiring: StudioAssistantWiring, orbiterId: string | null, open: () => void) {
  useHandoff(useMemo(
    () => ({ session: wiring.chat, handoffs: wiring.route.handoffs, type: 'orbiter', id: orbiterId, allowed: wiring.allowed, open }),
    [wiring, orbiterId, open],
  ));
}

/** Whether this person may use Orchidea here; re-renders only when the route's answer changes it. */
export function useOrchideaAllowed(wiring: StudioAssistantWiring): boolean {
  return useSyncExternalStore(wiring.chat.subscribe, () => wiring.allowed());
}

/** The flower in the header: shows only to someone the route lets use the assistant here. */
export function StudioAssistantButton({ wiring, open, onToggle }: { wiring: StudioAssistantWiring; open: boolean; onToggle: () => void }) {
  if (!useOrchideaAllowed(wiring)) return null;
  const label = tr('open', 'Ask Orchidea');
  return (
    <Button
      variant="ghostToggle"
      size="icon"
      className="orb-studio__icon-button"
      aria-label={label}
      title={label}
      aria-pressed={open}
      onClick={onToggle}
    >
      {/* A plain orchid: what Orchidea is doing shows only in its panel (the Thinking line), as on the site. */}
      <Orchidea mood="still" size={20} />
    </Button>
  );
}

/**
 * The panel on the Studio's right edge, beside the stage and the dock (the shell gives them its
 * width back as a margin), or over a full-page step. The person sizes it between its min and max.
 */
export function StudioAssistantPanel({ wiring, onClose, onReserve, sheet = false }: {
  wiring: StudioAssistantWiring;
  onClose: () => void;
  /** The room the shell keeps for the panel (px; 0 once it closes). None on a phone: it lies in a sheet. */
  onReserve?: (px: number) => void;
  /** Phones: a bottom sheet over the lower half, the stage still playable above it. */
  sheet?: boolean;
}) {
  useSyncExternalStore(wiring.chat.subscribe, wiring.chat.getSnapshot);
  // The person's width, kept here so a drag re-renders the panel alone. The room reserved is what the
  // dock shows (clamped to the room there is), reported by the dock before it paints.
  const [width, setWidth] = useState(readPanelWidth);
  const allowed = wiring.allowed();
  useEffect(() => () => onReserve?.(0), [onReserve]);
  // Follow a language switch even while the conversation is idle.
  useLanguage();
  const language = i18next.language;
  // The Studio's words, once per language.
  const words = useMemo(() => labels(), [language]);
  const [full, setFull] = useState(false);
  if (!allowed) return null;
  const assistant = (
    <OrchideaAssistant
      session={wiring.chat}
      layout="panel"
      onModelChange={writeModel}
      surface="orbiter-studio"
      place="orbiter"
      locale={language}
      labels={words}
      suggestions={STUDIO_SUGGESTIONS[language.split('-')[0] === 'es' ? 'es' : 'en']}
      creditsHref={siteUrl(language, '/settings?tab=plan') ?? undefined}
      onGetCredits={(need) => {
        // Inside the site its Plan & credits sheet answers; on its own the Studio opens Plan & credits.
        const asked = new CustomEvent('plantasia:get-credits', { detail: need ?? {}, cancelable: true });
        if (window.dispatchEvent(asked)) {
          const href = siteUrl(language, '/settings?tab=plan');
          if (href) window.location.assign(href);
        }
      }}
      onClose={onClose}
      portalClassName="dark orb-studio__portal-surface"
    />
  );
  if (sheet) {
    // Non-modal: the stage above stays playable while Orchidea works on it. Drag down to close; the
    // chevron gives it the whole height and back.
    const sizeLabel = full ? tr('collapse', 'Show the stage') : tr('expand', 'Full height');
    return (
      <Drawer open modal={false} onOpenChange={(open) => { if (!open) onClose(); }}>
        <DrawerContent
          ref={studioChromeRef}
          overlay={false}
          aria-describedby={undefined}
          className="orb-studio__orchidea-sheet dark"
          data-full={full ? '' : undefined}
        >
          <DrawerTitle className="sr-only">Orchidea</DrawerTitle>
          <Button
            variant="ghost"
            size="icon"
            className="orb-studio__orchidea-sheet-size"
            aria-label={sizeLabel}
            title={sizeLabel}
            onClick={() => setFull(!full)}
          >
            {full ? <ChevronDown /> : <ChevronUp />}
          </Button>
          <div className="orb-studio__orchidea-sheet-body">{assistant}</div>
        </DrawerContent>
      </Drawer>
    );
  }
  return (
    <SideDock
      ref={studioChromeRef}
      className="orb-studio__orchidea dark"
      surface="clear"
      size={width}
      onSizeChange={setWidth}
      onShownSizeChange={onReserve}
      onResizeEnd={writePanelWidth}
      minSize={PANEL_MIN}
      maxSize={PANEL_MAX}
      resizeLabel={tr('resize', 'Resize the Orchidea panel')}
    >
      {assistant}
    </SideDock>
  );
}
