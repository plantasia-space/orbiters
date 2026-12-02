// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { findHorizontalOverflow, watchHorizontalOverflow } from '../../src/utils/overflowWatch';

/** jsdom has no layout: give each element a fixed box by id. */
function boxes(map: Record<string, { left: number; width: number }>) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const b = map[this.id] ?? { left: 0, width: 100 };
    return { left: b.left, right: b.left + b.width, width: b.width, height: 20, top: 0, bottom: 20, x: b.left, y: 0, toJSON() {} } as DOMRect;
  });
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 375 });
}

describe('findHorizontalOverflow', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('finds the outermost element past the right edge, widest first', () => {
    document.body.innerHTML =
      '<div id="ok"></div><div id="row"><span id="badge"></span></div><div id="small"></div>';
    boxes({ ok: { left: 0, width: 375 }, row: { left: 0, width: 520 }, badge: { left: 300, width: 220 }, small: { left: 0, width: 400 } });
    const found = findHorizontalOverflow();
    expect(found.map((f) => f.element.id)).toEqual(['row', 'small']);
    expect(found[0].overshoot).toBe(145);
  });

  it('ignores content a container clips or scrolls, but looks through the app-root guard', () => {
    document.body.innerHTML =
      '<div id="scroller" style="overflow-x:auto;width:375px"><div id="track"></div></div>' +
      '<div data-overflow-guard style="overflow-x:clip"><div id="leak"></div></div>';
    boxes({ scroller: { left: 0, width: 375 }, track: { left: 0, width: 900 }, leak: { left: 0, width: 500 } });
    expect(findHorizontalOverflow().map((f) => f.element.id)).toEqual(['leak']);
  });

  it('skips intentional bleeds marked data-overflow-ok', () => {
    document.body.innerHTML = '<div id="bleed" data-overflow-ok></div>';
    boxes({ bleed: { left: -20, width: 420 } });
    expect(findHorizontalOverflow()).toEqual([]);
  });
});

describe('watchHorizontalOverflow', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('warns once per offender and window width', () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    document.body.innerHTML = '<div id="wide"></div>';
    boxes({ wide: { left: 0, width: 600 } });
    const stop = watchHorizontalOverflow({ intervalMs: 10 });
    vi.advanceTimersByTime(20);
    window.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(20);
    stop();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('div#wide');
  });
});
