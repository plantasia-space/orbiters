/**
 * Two renders of one performance, compared the way an ear would: exact first, then how loud what is
 * left over (one minus the other) is against the reference, overall and per octave band, so a
 * difference that lives in a few bands can't hide under a broadband average.
 */

/** The octave bands checked, by centre frequency (Hz). */
export const BANDS = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

/** Below this, what is left over is inaudible against the reference (dB). */
export const NULL_LIMIT_DB = -90;

export interface BandDifference {
  hz: number;
  /** What is left over in this band, against the reference in it (dB; -Infinity when nothing is). */
  db: number;
}

export interface Comparison {
  exact: boolean;
  /** What is left over, against the reference, over the whole signal (dB). */
  nullDb: number;
  bands: BandDifference[];
  /** The bands above the limit, loudest first: what a failure names. */
  failing: BandDifference[];
}

const FRAME = 4096;
const db = (ratio: number) => (ratio > 0 ? 10 * Math.log10(ratio) : -Infinity);

/** In place, radix 2: `re` and `im` hold FRAME values. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const step = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < size / 2; k += 1) {
        const wr = Math.cos(step * k), wi = Math.sin(step * k);
        const a = start + k, b = a + size / 2;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
}

const HANN = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME));
const binBands = new Map<number, Int8Array>();
/** Each bin's band at `sampleRate` (-1 outside them all). */
function bandsOf(sampleRate: number): Int8Array {
  let bands = binBands.get(sampleRate);
  if (!bands) {
    bands = Int8Array.from({ length: FRAME / 2 }, (_, bin) => {
      const hz = (bin * sampleRate) / FRAME;
      return BANDS.findIndex((centre) => hz >= centre / Math.SQRT2 && hz < centre * Math.SQRT2);
    });
    binBands.set(sampleRate, bands);
  }
  return bands;
}

/** Power per band, summed over Hann-windowed frames (half overlap). */
function bandPower(signal: Float32Array, sampleRate: number): Float64Array {
  const power = new Float64Array(BANDS.length);
  const re = new Float64Array(FRAME), im = new Float64Array(FRAME);
  const bandOf = bandsOf(sampleRate);
  for (let at = 0; at + FRAME <= signal.length; at += FRAME / 2) {
    for (let i = 0; i < FRAME; i += 1) {
      re[i] = signal[at + i] * HANN[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let bin = 1; bin < FRAME / 2; bin += 1) {
      const band = bandOf[bin];
      if (band >= 0) power[band] += re[bin] * re[bin] + im[bin] * im[bin];
    }
  }
  return power;
}

/**
 * `candidate` against `reference`, channel by channel (the worst channel counts). A band where the
 * reference is near silent is measured against the reference's loudest band less 60 dB, so a band
 * nobody plays in can't fail on rounding, and a band the candidate adds sound to still can.
 */
export function compareRenders(reference: Float32Array[], candidate: Float32Array[], sampleRate: number, limitDb = NULL_LIMIT_DB): Comparison {
  if (reference.length !== candidate.length) throw new Error(`[parity] ${reference.length} channels against ${candidate.length}`);
  let exact = true;
  let nullDb = -Infinity;
  const worst = BANDS.map(() => -Infinity);
  reference.forEach((ref, c) => {
    const other = candidate[c];
    if (ref.length !== other.length) throw new Error(`[parity] channel ${c}: ${ref.length} samples against ${other.length}`);
    const left = new Float32Array(ref.length);
    let refSum = 0, leftSum = 0;
    for (let i = 0; i < ref.length; i += 1) {
      left[i] = other[i] - ref[i];
      if (left[i] !== 0) exact = false;
      refSum += ref[i] * ref[i];
      leftSum += left[i] * left[i];
    }
    nullDb = Math.max(nullDb, refSum > 0 ? db(leftSum / refSum) : leftSum > 0 ? Infinity : -Infinity);
    if (exact) return;
    const refBands = bandPower(ref, sampleRate);
    const leftBands = bandPower(left, sampleRate);
    const floor = Math.max(...refBands) * 1e-6;
    leftBands.forEach((power, band) => {
      const against = Math.max(refBands[band], floor);
      worst[band] = Math.max(worst[band], against > 0 ? db(power / against) : power > 0 ? Infinity : -Infinity);
    });
  });
  const bands: BandDifference[] = BANDS.map((hz, band) => ({ hz, db: worst[band] }));
  const failing = exact ? [] : bands.filter((band) => band.db > limitDb).sort((a, b) => b.db - a.db);
  if (!exact && nullDb > limitDb && !failing.length) failing.push({ hz: 0, db: nullDb });
  return { exact, nullDb, bands, failing };
}

/** One line a failure reads as: the bands that differ, loudest first. */
export const describeFailing = ({ failing }: Comparison): string => failing
  .map(({ hz, db: level }) => `${hz ? `${hz} Hz band` : 'broadband'} ${level.toFixed(1)} dB`).join(', ');
