/**
 * The Wavetable Synth's built-in tables, as additive recipes: for each table and frame, an amplitude
 * and a phase per harmonic (h = 1 … 256). `build.ts` renders them; the rendered floats are committed
 * (`wavetables.f32`), never rendered on a device: every room peer must play the same floats.
 *
 * Eight frames a table, t = k / 7 for frame k. Frame 0 is always the table's tamest wave, frame 7
 * its wildest, so Position 0 → 100 opens a table up.
 *
 * The list is versioned by its keys: it only grows at the end, and a recipe never changes under a key
 * (a changed sound is a new key). A test pins each rendered table's hash.
 */

/** Harmonics a recipe may set: 1 … H_MAX. */
export const H_MAX = 256;
/** Frames a table holds (its Position runs across them). */
export const FRAMES = 8;

/** One frame: amplitude and phase (radians, of a sine) per harmonic, index h (0 unused). */
export interface Frame { amp: Float64Array; phase: Float64Array }

export type TableCategory = 'Basic' | 'Spectral' | 'Vocal' | 'Keys';

export interface TableRecipe {
  key: string;
  caption: string;
  category: TableCategory;
  /** What it sounds like, for the menu's tooltip. */
  sound: string;
  /** Frame t (0 … 1) as harmonics. */
  frame(t: number): Frame;
}

const frame = (): Frame => ({ amp: new Float64Array(H_MAX + 1), phase: new Float64Array(H_MAX + 1) });
const gauss = (x: number, centre: number, sigma: number) => Math.exp(-((x - centre) ** 2) / (2 * sigma * sigma));
/** A fixed hash of an integer to 0 … 1 (the same everywhere: integer maths only). */
const hash = (n: number) => {
  let x = (n * 2654435761) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 2246822507) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 3266489909) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};
const each = (f: Frame, fn: (h: number) => number) => {
  for (let h = 1; h <= H_MAX; h += 1) f.amp[h] = fn(h);
  return f;
};

/** The vowels' first two formants (Hz): A, E, I, O, U, as the Analog Synth's Vowel filter. */
const F1 = [800, 400, 270, 450, 325];
const F2 = [1150, 1600, 2300, 800, 700];
/** A vowel's formant at v (0 … 4, A … U), in harmonics of a 110 Hz fundamental. */
const formant = (table: number[], v: number) => {
  const i = Math.min(3, Math.floor(v));
  const u = v - i;
  return (table[i] + (table[i + 1] - table[i]) * u) / 110;
};

/** Drawbar harmonics, and eight registrations (0 … 8 per bar), tamest first. */
const DRAWBARS = [1, 2, 3, 4, 6, 8, 10, 12, 16];
const REGISTRATIONS = [
  '800000000', '808000000', '868000000', '888000000', '888400000', '888600030', '888800048', '888866688',
];

export const WAVETABLES: readonly TableRecipe[] = Object.freeze([
  {
    key: 'sineSaw', caption: 'Sine → Saw', category: 'Basic', sound: 'a sine opening into a saw',
    frame: (t) => {
      const top = 2 ** Math.round(t * 7);
      return each(frame(), (h) => (h <= top ? 1 / h : 0));
    },
  },
  {
    key: 'sawSquare', caption: 'Saw → Square', category: 'Basic', sound: 'a saw hollowing out',
    frame: (t) => each(frame(), (h) => (h % 2 === 0 ? (1 - t) / h : 1 / h)),
  },
  {
    key: 'pulse', caption: 'Pulse', category: 'Basic', sound: 'a square narrowing to a needle (the PW sweep)',
    frame: (t) => {
      const d = 0.5 - 0.45 * t;
      const f = each(frame(), (h) => (2 / (Math.PI * h)) * Math.sin(Math.PI * h * d));
      // A pulse is a cosine series centred on its high part: as sines, a quarter turn less its shift.
      for (let h = 1; h <= H_MAX; h += 1) f.phase[h] = Math.PI / 2 - Math.PI * h * d;
      return f;
    },
  },
  {
    key: 'triSaw', caption: 'Triangle → Saw', category: 'Basic', sound: 'soft to bright',
    frame: (t) => each(frame(), (h) => {
      const tri = h % 2 === 1 ? ((h - 1) / 2 % 2 === 0 ? 1 : -1) / (h * h) : 0;
      return (1 - t) * tri + t / h;
    }),
  },
  {
    key: 'resonant', caption: 'Resonant', category: 'Spectral', sound: 'the classic formant sweep',
    frame: (t) => {
      const peak = 2 ** (5 * t);
      return each(frame(), (h) => 1 / h + 0.8 * gauss(h, peak, 2));
    },
  },
  {
    key: 'comb', caption: 'Comb', category: 'Spectral', sound: 'every k-th harmonic: nasal to hollow',
    frame: (t) => {
      const k = Math.round(t * 7) + 1;
      return each(frame(), (h) => (h === 1 || h % k === 0 ? 1 / h : 0));
    },
  },
  {
    key: 'metal', caption: 'Metal', category: 'Spectral', sound: 'glassy, bell-like',
    frame: (t) => {
      const set = [1, 7, 11, 13, 17, 19, 23, 29];
      const k = Math.round(t * 7);
      const f = frame();
      set.forEach((h, j) => {
        f.amp[h] = 1 / Math.sqrt(h);
        f.phase[h] = (j * k * 2 * Math.PI) / 8;
      });
      return f;
    },
  },
  {
    key: 'phase', caption: 'Phase', category: 'Spectral', sound: 'one spectrum, a shape that moves: a digital edge',
    frame: (t) => {
      const f = each(frame(), (h) => 1 / h);
      for (let h = 1; h <= H_MAX; h += 1) f.phase[h] = t * 2 * Math.PI * hash(h);
      return f;
    },
  },
  {
    key: 'vowels', caption: 'Vowels', category: 'Vocal', sound: 'ah → oo',
    frame: (t) => {
      const v = t * 4;
      const a = formant(F1, v);
      const b = formant(F2, v);
      return each(frame(), (h) => 0.25 / h + gauss(h, a, 1.5) + 0.6 * gauss(h, b, 1.5));
    },
  },
  {
    key: 'choir', caption: 'Choir', category: 'Vocal', sound: 'a breathy ensemble',
    frame: (t) => {
      const v = t * 4;
      const a = formant(F1, v);
      const b = formant(F2, v);
      return each(frame(), (h) => (1 / h) * (0.3 + 3 * gauss(h, a, 4) + 2 * gauss(h, b, 4)));
    },
  },
  {
    key: 'throat', caption: 'Throat', category: 'Vocal', sound: 'a vocal sweep',
    frame: (t) => {
      const notch = 1 + 3 * t;
      return each(frame(), (h) => (1 / h) * (1 - 0.95 * gauss(Math.log2(h), notch, 0.25)));
    },
  },
  {
    key: 'whistle', caption: 'Whistle', category: 'Vocal', sound: 'a thin overtone whistle',
    frame: (t) => {
      const peak = 2 ** (2 + 2 * t);
      return each(frame(), (h) => (h === 1 ? 1 : 0) + 0.3 * gauss(h, peak, 0.7));
    },
  },
  {
    key: 'drawbars', caption: 'Drawbars', category: 'Keys', sound: 'organ registrations',
    frame: (t) => {
      const registration = REGISTRATIONS[Math.round(t * 7)];
      const f = frame();
      DRAWBARS.forEach((h, j) => {
        const n = Number(registration[j]);
        // A drawbar step is 3 dB; 0 is out.
        f.amp[h] = n ? 10 ** (((n - 8) * 3) / 20) : 0;
      });
      return f;
    },
  },
  {
    key: 'epiano', caption: 'E-piano', category: 'Keys', sound: 'mellow tine to bark',
    frame: (t) => each(frame(), (h) => {
      const body = h === 1 ? 1 : h === 2 ? 0.3 : h === 3 ? 0.15 : 0;
      const tine = 0.5 * t * (gauss(h, 7.5, 0.6));
      const bark = t * t * (h > 3 ? 0.25 / h : 0);
      return body + tine + bark;
    }),
  },
  {
    key: 'clav', caption: 'Clav', category: 'Keys', sound: 'plucky, pinched',
    frame: (t) => each(frame(), (h) => {
      const notch = h % 4 === 0 ? 0 : h % 2 === 0 ? 1 - t : 1;
      return notch / h ** 1.1;
    }),
  },
  {
    key: 'glass', caption: 'Glass', category: 'Keys', sound: 'mallet to bright',
    frame: (t) => {
      const f = each(frame(), (h) => (h % 2 === 1 ? 1 : t) / h ** 1.5);
      for (let h = 1; h <= H_MAX; h += 1) f.phase[h] = h % 4 === 3 ? Math.PI : 0;
      return f;
    },
  },
]);

export const WAVETABLE_KEYS = Object.freeze(WAVETABLES.map((table) => table.key));
