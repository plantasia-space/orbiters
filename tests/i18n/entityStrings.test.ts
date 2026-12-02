// Every entity kind names its own label and its own count through a key, and both languages have
// to answer both. A kind added without them would fall back to English silently, which is the
// failure this catches — it is a table, and a table is exactly what a test can check.
import { describe, it, expect } from 'vitest';
import en from '../../src/i18n/locales/en.json';
import es from '../../src/i18n/locales/es.json';
import { entityMeta } from '../../src/ui/react/studio/multiStage/entityMeta';

/** Every descriptor the resolver can return, by the type strings that reach it. */
const KINDS: (string | null)[] = ['track', 'orbiter', 'world', 'collection', 'entangled-world', null, 'something-else'];

type Bundle = { [key: string]: Bundle | string };

const at = (bundle: Bundle, key: string): string | undefined => {
  let node: Bundle | string | undefined = bundle;
  for (const part of key.split('.')) node = node == null || typeof node === 'string' ? undefined : node[part];
  return typeof node === 'string' ? node : undefined;
};

describe('the strings an entity kind needs', () => {
  it('has a label in both languages for every kind', () => {
    for (const kind of KINDS) {
      const { labelKey } = entityMeta(kind);
      expect(at(en, labelKey), `en is missing ${labelKey}`).toBeTruthy();
      expect(at(es, labelKey), `es is missing ${labelKey}`).toBeTruthy();
    }
  });

  // i18next resolves a plural by suffix, so the KEY itself is never present — `_one` and `_other`
  // are, and a bundle with only one of them silently answers the wrong number.
  it('has both plural forms of the count in both languages', () => {
    for (const kind of KINDS) {
      const { countKey } = entityMeta(kind);
      for (const [name, bundle] of [['en', en], ['es', es]] as const) {
        expect(at(bundle, `${countKey}_one`), `${name} is missing ${countKey}_one`).toBeTruthy();
        expect(at(bundle, `${countKey}_other`), `${name} is missing ${countKey}_other`).toBeTruthy();
      }
    }
  });

  // The count is a WHOLE phrase per kind, not a noun this app pluralises. Spanish agreeing with
  // English on "audios" and "mundos" is a coincidence, and "orbitadores" is where it stops.
  it('lets a language plural its own way', () => {
    expect(at(es, 'entity.count.orbiter_other')).toBe('{{count}} orbitadores');
    expect(at(es, 'entity.count.collection_other')).toBe('{{count}} colecciones');
    // "carta" as in a playing card — the thing the studio deals onto a stage. Not "tarjeta",
    // which is the bank-card sort and is not what this platform means by a card.
    expect(at(es, 'entity.count.item_other')).toBe('{{count}} cartas');
  });

  it('interpolates the count in every form it defines', () => {
    for (const kind of KINDS) {
      const { countKey } = entityMeta(kind);
      for (const bundle of [en, es]) {
        expect(at(bundle, `${countKey}_one`)).toContain('{{count}}');
        expect(at(bundle, `${countKey}_other`)).toContain('{{count}}');
      }
    }
  });

  // No shouting anywhere on the platform, and a badge is the easiest place for it to creep in.
  it('never puts a label in capitals', () => {
    for (const kind of KINDS) {
      const label = at(es, entityMeta(kind).labelKey);
      expect(label).not.toBe(label?.toUpperCase());
    }
  });
});

// The platform deals CARTAS. "Tarjeta" is the bank-card sort of card and is not what any surface
// here means — the dock, the stage hint, the filters and the counts all say the same word, and a
// translation added later should not be the one that reintroduces the other one.
describe('the Spanish word for a card', () => {
  it('is never "tarjeta", anywhere in the bundle', () => {
    const offenders: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (node && typeof node === 'object') {
        for (const [key, value] of Object.entries(node)) walk(value, path ? `${path}.${key}` : key);
      } else if (typeof node === 'string' && /\btarjetas?\b/i.test(node)) {
        offenders.push(`${path}: ${node}`);
      }
    };
    walk(es, '');
    expect(offenders).toEqual([]);
  });
});
