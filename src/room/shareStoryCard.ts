/**
 * @file src/room/shareStoryCard.ts
 * @description The room, drawn as a picture you can put in a story.
 *
 * A link in a story is not a link — Instagram drops the text a share carries, and a URL painted
 * into an image cannot be tapped. What survives being posted is what the picture SAYS, so this card
 * carries the join code: a viewer reads it off the screen and types it into the playground. That is
 * why the code is the loudest thing on it and the only coloured text.
 *
 * Everything is drawn here rather than screenshotted from the DOM. A DOM-to-image pass would have
 * meant a new dependency, and those libraries inline computed styles into an SVG foreignObject —
 * which loses web fonts and CSS custom properties silently, so the failure mode is a card that
 * renders with fallback type and no colour and nobody notices until it is already posted.
 *
 * The ingredients are the app's own: the collection's cover and name, the diamond every collection
 * wears (`entity-frames.css` / `entity-mini-card`), the playground's `Satellite` mark, and the
 * collection accent. Nothing here invents a visual language.
 */

/** Story canvas. 9:16 at the size every platform wants for a full-bleed story. */
export const STORY_WIDTH = 1080;
export const STORY_HEIGHT = 1920;

/**
 * The collection accent, `--ps-entity-collection`, as sRGB.
 *
 * Read from the document when we can, so a theme that retunes the token retunes the card. The
 * literal is the fallback and is the token's own value converted out of oklch: canvas `fillStyle`
 * only gained CSS Color 4 recently, and an unparseable colour does not throw — it leaves the
 * previous fill in place, which would paint the code in whatever was drawn before it.
 */
const ACCENT_FALLBACK = '#c3a5f9';

/** Lato, as the card's only face. Weight is the only thing that changes across the composition. */
const FONT_FAMILY = 'Lato, system-ui, sans-serif';

/** The collection's signature shape, as unit coordinates of the cover's box. */
const DIAMOND = [
  [0.5, 0],
  [1, 0.5],
  [0.5, 1],
  [0, 0.5],
] as const;

/** `Satellite` from lucide — the playground's mark, the same glyph its pages wear. */
const SATELLITE_PATHS = [
  'm13.5 6.5-3.148-3.148a1.205 1.205 0 0 0-1.704 0L6.352 5.648a1.205 1.205 0 0 0 0 1.704L9.5 10.5',
  'M16.5 7.5 19 5',
  'm17.5 10.5 3.148 3.148a1.205 1.205 0 0 1 0 1.704l-2.296 2.296a1.205 1.205 0 0 1-1.704 0L13.5 14.5',
  'M9 21a6 6 0 0 0-6-6',
  'M9.352 10.648a1.205 1.205 0 0 0 0 1.704l2.296 2.296a1.205 1.205 0 0 0 1.704 0l4.296-4.296a1.205 1.205 0 0 0 0-1.704l-2.296-2.296a1.205 1.205 0 0 0-1.704 0z',
];

export interface StoryCardContent {
  /** The collection's cover. Null draws the card without it rather than leaving a hole. */
  coverUrl: string | null;
  collectionName: string | null;
  /** The room's spoken code. Null drops the code block — see the note on `codeLabel`. */
  joinCode: string | null;
  /** "let's play" — the invitation, and the largest thing on the card. */
  invite: string;
  /** "join with the code". Drawn only when there IS a code to label. */
  codeLabel: string;
  /** Where to go to use the code: the playground, absolute and origin-aware. */
  link: string;
}

function readAccent(): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') return ACCENT_FALLBACK;
  try {
    const value = getComputedStyle(document.documentElement)
      .getPropertyValue('--ps-entity-collection')
      .trim();
    // A token that resolves to nothing (stylesheet not loaded yet) or to a colour space this
    // canvas cannot parse both end the same way: use the literal we already know is right.
    if (!value) return ACCENT_FALLBACK;
    const probe = document.createElement('canvas').getContext('2d');
    if (!probe) return ACCENT_FALLBACK;
    probe.fillStyle = '#000000';
    probe.fillStyle = value;
    return probe.fillStyle === '#000000' ? ACCENT_FALLBACK : value;
  } catch {
    return ACCENT_FALLBACK;
  }
}

/**
 * The cover, ready to draw, or null.
 *
 * `crossOrigin` is the load-bearing line: without it the image still paints, but it TAINTS the
 * canvas and `toBlob` then throws a SecurityError — a card that looks perfect right up until the
 * moment it is exported. The asset host answers `access-control-allow-origin: *`, so the request
 * succeeds; a host that ever stopped doing so would fail here, visibly, instead of at export.
 */
function loadCover(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/**
 * Make sure Lato is actually available before measuring anything.
 *
 * Canvas does not wait for fonts and does not report that it fell back: it measures and draws in
 * whatever is loaded at that instant. Asking for the faces first is what stops the card being
 * composed around one font's metrics and painted in another's.
 */
async function ensureFonts(): Promise<void> {
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts?.load) return;
  try {
    await Promise.all([fonts.load(`700 100px ${FONT_FAMILY}`), fonts.load(`400 48px ${FONT_FAMILY}`)]);
  } catch {
    // Nothing to do about a refusal — the draw below falls back to the system sans, which is
    // legible. Better a card in the wrong face than no card.
  }
}

/** Break `text` into at most `maxLines` lines that fit `maxWidth`, ellipsing what does not. */
function wrap(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  // Whether words were LEFT OVER, which is a different thing from the last line being too wide.
  // Running out of lines drops the rest of the name silently, and a collection called something
  // three lines long would come out looking like a collection with a shorter name.
  let dropped = false;
  for (let index = 0; index < words.length; index += 1) {
    const candidate = line ? `${line} ${words[index]}` : words[index];
    if (ctx.measureText(candidate).width <= maxWidth || !line) {
      line = candidate;
      continue;
    }
    if (lines.length + 1 === maxLines) {
      // This is the last line we may draw and there is more text than fits on it.
      dropped = true;
      break;
    }
    lines.push(line);
    line = words[index];
  }
  if (line) lines.push(line);
  if (!lines.length) return lines;
  // Mark the cut, and pull characters off until the mark itself fits. Both causes end here: a line
  // that is simply too wide (one very long word), and a line that is standing in for more words.
  let last = lines[lines.length - 1];
  if (dropped || ctx.measureText(last).width > maxWidth) {
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
    lines[lines.length - 1] = `${last}…`;
  }
  return lines;
}

/**
 * The largest size at or below `size` at which `text` fits `maxWidth`, never below `min`.
 *
 * The join code is minted from a species name and its length is not ours to predict — the waiting
 * room's own code button carries a guard for exactly this, because codes "can outgrow this narrow
 * dialog". A canvas has no wrapping to fall back on: an oversized code would simply run past the
 * bracket frame and off the edge of the picture, on the one artefact that gets posted in public.
 */
function fitSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  weight: number,
  size: number,
  min: number,
  maxWidth: number
): number {
  let current = size;
  while (current > min) {
    ctx.font = `${weight} ${current}px ${FONT_FAMILY}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    current -= 2;
  }
  return Math.max(current, min);
}

/** One corner bracket of the brand frame: two arms meeting at (x, y), pointing inward. */
function bracket(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  arm: number,
  dx: 1 | -1,
  dy: 1 | -1
) {
  ctx.beginPath();
  ctx.moveTo(x + dx * arm, y);
  ctx.lineTo(x, y);
  ctx.lineTo(x, y + dy * arm);
  ctx.stroke();
}

/** The four brackets of a box, drawn at `weight` with arms of `arm`. */
function frame(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  right: number,
  bottom: number,
  arm: number,
  weight: number,
  color: string
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = weight;
  ctx.lineCap = 'butt';
  bracket(ctx, left, top, arm, 1, 1);
  bracket(ctx, right, top, arm, -1, 1);
  bracket(ctx, left, bottom, arm, 1, -1);
  bracket(ctx, right, bottom, arm, -1, -1);
  ctx.restore();
}

/**
 * Draw the card and hand back a PNG.
 *
 * The whole composition is measured before anything is painted, then centred as one block — so a
 * two-line collection name pushes the card open symmetrically instead of walking the invitation up
 * off the top of the frame.
 *
 * Returns null when this browser has no canvas to draw on or refuses the export, which is the
 * caller's signal to say nothing rather than offer a button that fails.
 */
export async function buildStoryCard(content: StoryCardContent): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = STORY_WIDTH;
  canvas.height = STORY_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  await ensureFonts();
  const accent = readAccent();
  const cover = content.coverUrl ? await loadCover(content.coverUrl) : null;

  // ---- measure -------------------------------------------------------------------------------
  const MARK = 84;
  const COVER = 470;
  const INVITE_SIZE = 100;
  const NAME_SIZE = 48;
  const NAME_LEADING = 60;
  const LABEL_SIZE = 32;
  const CODE_SIZE = 68;
  const LINK_SIZE = 34;
  const CODE_PAD_X = 58;
  const CODE_PAD_Y = 28;

  const hasCode = Boolean(content.joinCode);
  ctx.font = `400 ${NAME_SIZE}px ${FONT_FAMILY}`;
  const nameLines = content.collectionName ? wrap(ctx, content.collectionName, 760, 2) : [];

  // Settled before the stack is measured, since a shrunk code is a shorter block. The width left
  // for it is the canvas minus the bracket frame and the code box's own padding.
  const CODE_MAX_WIDTH = STORY_WIDTH - 2 * 64 - 2 * CODE_PAD_X - 2 * 24;
  const codeSize = hasCode
    ? fitSize(ctx, content.joinCode as string, 700, CODE_SIZE, 34, CODE_MAX_WIDTH)
    : CODE_SIZE;

  const blocks: number[] = [MARK, 34, INVITE_SIZE];
  if (cover) blocks.push(74, COVER);
  if (nameLines.length) blocks.push(60, nameLines.length * NAME_LEADING);
  if (hasCode) blocks.push(84, LABEL_SIZE, 22, codeSize + CODE_PAD_Y * 2);
  blocks.push(44, LINK_SIZE);
  const stackHeight = blocks.reduce((sum, value) => sum + value, 0);
  let y = (STORY_HEIGHT - stackHeight) / 2;
  const cx = STORY_WIDTH / 2;

  // ---- paint ---------------------------------------------------------------------------------
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, STORY_WIDTH, STORY_HEIGHT);

  // A soft accent bloom behind the cover, so the field is never flat black under the artwork.
  const glow = ctx.createRadialGradient(cx, STORY_HEIGHT * 0.46, 0, cx, STORY_HEIGHT * 0.46, 500);
  glow.addColorStop(0, accent);
  glow.addColorStop(1, 'transparent');
  ctx.save();
  ctx.globalAlpha = 0.2;
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, STORY_WIDTH, STORY_HEIGHT);
  ctx.restore();

  frame(ctx, 64, 64, STORY_WIDTH - 64, STORY_HEIGHT - 64, 80, 4, accent);

  // The playground's mark, scaled out of lucide's 24-unit box.
  ctx.save();
  ctx.translate(cx - MARK / 2, y);
  ctx.scale(MARK / 24, MARK / 24);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const d of SATELLITE_PATHS) ctx.stroke(new Path2D(d));
  ctx.restore();
  y += MARK + 34;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${INVITE_SIZE}px ${FONT_FAMILY}`;
  ctx.fillText(content.invite, cx, y);
  y += INVITE_SIZE;

  if (cover) {
    y += 74;
    // The diamond every collection wears, as a clip and nothing else — the same polygon
    // `entity-mini-card` applies, with no edge drawn over it. The artwork is the frame.
    const left = cx - COVER / 2;
    ctx.save();
    ctx.beginPath();
    DIAMOND.forEach(([px, py], index) => {
      const x = left + px * COVER;
      const py2 = y + py * COVER;
      if (index === 0) ctx.moveTo(x, py2);
      else ctx.lineTo(x, py2);
    });
    ctx.closePath();
    ctx.clip();
    // `cover`-style fit: fill the square, centre-cropping whichever axis is long.
    const scale = Math.max(COVER / cover.width, COVER / cover.height);
    const drawWidth = cover.width * scale;
    const drawHeight = cover.height * scale;
    ctx.drawImage(cover, cx - drawWidth / 2, y + COVER / 2 - drawHeight / 2, drawWidth, drawHeight);
    ctx.restore();
    y += COVER;
  }

  if (nameLines.length) {
    y += 60;
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.font = `400 ${NAME_SIZE}px ${FONT_FAMILY}`;
    for (const line of nameLines) {
      ctx.fillText(line, cx, y);
      y += NAME_LEADING;
    }
  }

  if (hasCode) {
    y += 84;
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.font = `400 ${LABEL_SIZE}px ${FONT_FAMILY}`;
    ctx.fillText(content.codeLabel, cx, y);
    y += LABEL_SIZE + 22;

    ctx.font = `700 ${codeSize}px ${FONT_FAMILY}`;
    const codeWidth = ctx.measureText(content.joinCode as string).width;
    const boxHalf = codeWidth / 2 + CODE_PAD_X;
    frame(ctx, cx - boxHalf, y, cx + boxHalf, y + codeSize + CODE_PAD_Y * 2, 34, 3, accent);
    ctx.fillStyle = accent;
    ctx.fillText(content.joinCode as string, cx, y + CODE_PAD_Y);
    y += codeSize + CODE_PAD_Y * 2;
  }

  y += 44;
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = `400 ${LINK_SIZE}px ${FONT_FAMILY}`;
  // Without the scheme. Nobody types `https://`, and on a card this is an address being READ off a
  // screen — the eight characters buy nothing and cost the line its shape.
  ctx.fillText(content.link.replace(/^https?:\/\//, ''), cx, y);

  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

/**
 * Can this browser hand a FILE to the OS share sheet?
 *
 * Phones can; desktop browsers, as of writing, cannot — `navigator.share` may exist there and still
 * refuse files, so the file itself has to be offered to `canShare` rather than trusting the method's
 * presence. The answer decides what the button says, so it is asked before the press, not during.
 */
export function canShareFile(file: File): boolean {
  return sharePayload(file, null) !== null;
}

/**
 * The exact object `share()` will be handed, or null if this browser takes none of them.
 *
 * Asking `canShare` about `{files}` and then calling `share` with `{files, url}` is not the same
 * question: iOS refuses several files-plus-url combinations, and it refuses them by REJECTING —
 * with something that is not `AbortError`, so the caller cannot tell a real refusal from a cancel
 * and quietly saves a file instead. So the payload is decided here, and the one that is validated
 * is the one that gets sent. The URL is dropped rather than the share, because the picture is the
 * thing being shared and the link is the bonus.
 */
function sharePayload(file: File, inviteUrl: string | null): ShareData | null {
  if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) return null;
  const candidates: ShareData[] = inviteUrl
    ? [{ files: [file], url: inviteUrl }, { files: [file] }]
    : [{ files: [file] }];
  for (const candidate of candidates) {
    try {
      if (navigator.canShare(candidate)) return candidate;
    } catch {
      // A throw is a no for this shape; try the next one.
    }
  }
  return null;
}

/**
 * SHOULD we hand this to the OS share sheet, rather than merely can we?
 *
 * Capability is not the question. Desktop Chrome answers `canShare` yes and then raises a macOS
 * menu holding AirDrop, Messages and Reminders — no Instagram, because there is no Instagram on a
 * Mac — anchored wherever the OS decides. That menu can never do the thing this feature is for.
 *
 * A coarse pointer is the honest proxy for "the sheet is worth opening": it means a phone or a
 * tablet, which is where the apps that take a story actually live. A desktop gets the download
 * instead and never sees a system popover.
 */
export function prefersOsShare(file: File): boolean {
  if (!canShareFile(file)) return false;
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

/**
 * Share the card, or save it.
 *
 * `file` must already exist when this is called. Building it here would put an `await` between the
 * press and the share sheet, and iOS refuses a share that is not raised in the same turn as the
 * gesture that asked for it — the card would be perfect and the sheet would never open.
 *
 * The invite URL rides along as the share's `url`, which is what makes the non-story destinations
 * work: WhatsApp and Messages show the picture AND a tappable link. Instagram drops it, which is
 * exactly why the code is painted on the image.
 */
export async function shareOrSaveStoryCard(file: File, inviteUrl: string | null): Promise<void> {
  const payload = prefersOsShare(file) ? sharePayload(file, inviteUrl) : null;
  if (payload) {
    try {
      await navigator.share(payload);
      return;
    } catch (error) {
      // A cancelled sheet is not a failure and must not fall through to a surprise download.
      if ((error as DOMException)?.name === 'AbortError') return;
    }
  }
  const href = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = file.name;
  anchor.click();
  // Revoked on the next turn: revoking synchronously can race the browser's read of the click.
  window.setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
