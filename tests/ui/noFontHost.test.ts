// @vitest-environment node
/**
 * Fonts come only from the design library's bundled woff2. Loading a stylesheet from a font host
 * would send every visitor's IP address to that host before they agree to anything, so no source
 * file may name one.
 */
import { describe, expect, it } from 'vitest';

const FONT_HOST = /fonts\.(googleapis|gstatic)\.com/;

const sources = import.meta.glob<string>(
  ['/src/**/*.{ts,tsx,css,html}', '/index.html', '!/src/**/*.test.*'],
  { query: '?raw', import: 'default', eager: true },
);

describe('font hosts', () => {
  it('reads the source files', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50);
  });

  it('no source file names a font host', () => {
    const offenders = Object.entries(sources)
      .filter(([, text]) => FONT_HOST.test(text))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });
});
