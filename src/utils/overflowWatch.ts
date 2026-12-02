/**
 * Dev-only check: warns when something is wider than the window, and names the widest offender.
 *
 * The page must never grow wider than the screen. A child that changes size (a badge appears, a
 * name is long) pushes its parents wider; the app root clips sideways overflow as a safety net, so
 * the page no longer scrolls sideways and the bug goes quiet — part of the UI is simply off-screen.
 * This check looks past that net: it finds elements that reach beyond the window's right edge and
 * are not inside a container that clips or scrolls them.
 *
 * Opt an element out (an intentional bleed) with `data-overflow-ok`. Containers that are the
 * app-root safety net carry `data-overflow-guard`, so they don't hide what is inside them.
 *
 * The same file lives in plantasia.space-root, orbiters and entangled-worlds (one per app, no shared
 * package reaches all three). Keep them in step.
 */

export type OverflowReport = {
  /** How far past the right edge, in CSS pixels. */
  overshoot: number
  /** The overflowing element itself. */
  element: Element
  /** A short selector path, for the console. */
  path: string
}

const TOLERANCE = 1

function describe(el: Element): string {
  const parts: string[] = []
  let node: Element | null = el
  while (node && node !== document.body && parts.length < 5) {
    const slot = node.getAttribute('data-slot')
    const id = node.id ? `#${node.id}` : ''
    const cls =
      typeof node.className === 'string' && node.className.trim()
        ? `.${node.className.trim().split(/\s+/).slice(0, 2).join('.')}`
        : ''
    parts.unshift(`${node.tagName.toLowerCase()}${id}${slot ? `[data-slot=${slot}]` : cls}`)
    node = node.parentElement
  }
  return parts.join(' > ')
}

/** True when an ancestor (short of the app-root guard) clips or scrolls `el` sideways. */
function clippedByAncestor(el: Element): boolean {
  let node = el.parentElement
  while (node && node !== document.body && node !== document.documentElement) {
    if (node.hasAttribute('data-overflow-guard')) return false
    const ox = getComputedStyle(node).overflowX
    if (ox !== 'visible') return true
    node = node.parentElement
  }
  return false
}

/**
 * Every element reaching past the window's right edge, widest overshoot first. Only the outermost
 * offender of each nested chain is kept: its descendants are usually the same overflow.
 */
export function findHorizontalOverflow(root: ParentNode = document.body): OverflowReport[] {
  const width = document.documentElement.clientWidth || window.innerWidth
  const found: OverflowReport[] = []
  const seen = new Set<Element>()
  for (const el of Array.from(root.querySelectorAll('*'))) {
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) continue
    const overshoot = rect.right - width
    if (overshoot <= TOLERANCE) continue
    if (el.closest('[data-overflow-ok]')) continue
    if (clippedByAncestor(el)) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'contents') continue
    let parent = el.parentElement
    let nested = false
    while (parent) {
      if (seen.has(parent)) {
        nested = true
        break
      }
      parent = parent.parentElement
    }
    seen.add(el)
    if (nested) continue
    found.push({ overshoot: Math.round(overshoot), element: el, path: describe(el) })
  }
  return found.sort((a, b) => b.overshoot - a.overshoot)
}

/**
 * Starts watching: checks on load, on resize and after DOM changes (throttled), and warns once per
 * distinct offender. Returns a stop function.
 */
export function watchHorizontalOverflow(options: { intervalMs?: number } = {}): () => void {
  const intervalMs = options.intervalMs ?? 2000
  const warned = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = 0

  const check = () => {
    timer = undefined
    last = Date.now()
    const page = document.documentElement
    const pageOverflow = page.scrollWidth - page.clientWidth
    const offenders = findHorizontalOverflow()
    if (pageOverflow <= TOLERANCE && offenders.length === 0) return
    const widest = offenders[0]
    const key = `${window.innerWidth}:${widest?.path ?? 'page'}`
    if (warned.has(key)) return
    warned.add(key)
    console.warn(
      `[overflow] UI is wider than the ${window.innerWidth}px window` +
        (widest ? ` — widest: ${widest.path} (+${widest.overshoot}px)` : ` (page +${pageOverflow}px)`) +
        '. Give the row min-w-0, or the label fit="truncate". Opt out with data-overflow-ok.',
      widest?.element ?? page,
      offenders.slice(1, 5).map((o) => o.element),
    )
  }

  const schedule = () => {
    if (timer) return
    timer = setTimeout(check, Math.max(0, intervalMs - (Date.now() - last)))
  }

  const observer = new MutationObserver(schedule)
  // Structure and text only: watching attributes would re-scan the whole page every interval in
  // views whose meters and playheads restyle themselves constantly.
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  window.addEventListener('resize', schedule)
  schedule()

  return () => {
    observer.disconnect()
    window.removeEventListener('resize', schedule)
    if (timer) clearTimeout(timer)
  }
}
