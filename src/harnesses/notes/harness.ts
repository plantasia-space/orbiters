/**
 * Notes in a real AudioWorklet: the test instrument, built by the edit runtime's host, played through
 * its unit. The Node tests prove each note lands on its sample; this proves the same runtime, in a
 * browser, sounds chords and leaves nothing stuck after steals, a rebuild and bypass.
 *
 * The test instrument reaches the app only through this page.
 *
 * The last check plays a MIDI chain the way the edit runtime does: the test transpose and the test
 * instrument compiled in the browser as one note head (`noteHead.ts`), with the browser compiler
 * `predev` emits into public/faust/.
 */
import { getAudioContext } from '../../audio/audioContextBoot';
import { unlockAudio } from '../../audio/nativeAudio';
import noteTest from '../../audio/modules/engines/faust/generated/noteTest.js';
import { registerFaustModule } from '../../audio/modules/engines/faust/faustHost';
import { createFaustNotesUnit, rebuildNotesUnit, type FaustNotesUnit } from '../../audio/modules/engines/faust/notesUnit';
import { compileNoteHead } from '../../audio/modules/engines/faust/noteHead';
import '../../ui/catalogFonts';

const out = document.getElementById('log')!;
const line = (text: string, kind = '') => {
  const el = document.createElement('div');
  el.className = kind;
  el.textContent = text;
  out.appendChild(el);
};
const results: Array<{ name: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: boolean, detail = '') => {
  results.push({ name, ok, detail });
  line(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`, ok ? 'pass' : 'fail');
};
const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

const RELEASE_MS = 60;
const SILENT = 1e-5;

type Context = BaseAudioContext;

/** The loudest sample a tap on `node` sees over `ms` (each read spans `window` samples back). */
async function peak(node: AudioNode, context: Context, ms = 200, window = 2048): Promise<number> {
  const analyser = context.createAnalyser();
  analyser.fftSize = window;
  node.connect(analyser);
  const buffer = new Float32Array(analyser.fftSize);
  let loudest = 0;
  const until = performance.now() + ms;
  while (performance.now() < until) {
    analyser.getFloatTimeDomainData(buffer);
    for (const sample of buffer) loudest = Math.max(loudest, Math.abs(sample));
    await sleep(16);
  }
  node.disconnect(analyser);
  return loudest;
}

/** The strongest frequency bin a tap on `node` sees: its fundamental, for a saw. */
async function loudestBin(node: AudioNode, context: Context): Promise<number> {
  const analyser = context.createAnalyser();
  analyser.fftSize = 8192;
  node.connect(analyser);
  await sleep(200);
  const spectrum = new Float32Array(analyser.frequencyBinCount);
  analyser.getFloatFrequencyData(spectrum);
  node.disconnect(analyser);
  return spectrum.reduce((best, db, i) => (db > spectrum[best] ? i : best), 0);
}

async function run(): Promise<void> {
  const context = getAudioContext()!;
  await unlockAudio(context);
  await registerFaustModule(context, noteTest);
  // Quiet, but it has to reach a destination or the graph never renders.
  const monitor = context.createGain();
  monitor.gain.value = 0.05;
  monitor.connect(context.destination);

  const build = (): FaustNotesUnit => {
    const unit = createFaustNotesUnit({ context, artifact: noteTest, dimension: 'I', values: { release: RELEASE_MS } });
    unit.output.connect(monitor);
    return unit;
  };
  const now = () => context.currentTime;
  const note = (id: string, pitch: number, at = now()) => ({ id, pitch, velocity: 0.9, time: at, source: 'harness' });
  const settle = () => sleep(RELEASE_MS + 150);

  // 1. A chord, scheduled slightly ahead, sounds.
  const unit = build();
  const at = now() + 0.1;
  ['c', 'e', 'g'].forEach((id, i) => unit.noteOn(note(id, [60, 64, 67][i], at)));
  await sleep(150);
  const chord = await peak(unit.output, context);
  check('a chord sounds', chord > 0.05, `peak ${chord.toFixed(3)}`);

  // 2. Its offs end it: nothing sounds after the release.
  ['c', 'e', 'g'].forEach((id) => unit.noteOff({ id, time: now() }));
  await settle();
  const after = await peak(unit.output, context);
  check('the chord ends on its offs', after < SILENT, `peak ${after.toExponential(1)}`);

  // 3. Past the polyphony (8), then all-notes-off: nothing stuck.
  for (let i = 0; i < 12; i += 1) unit.noteOn(note(`s${i}`, 48 + i));
  await sleep(100);
  const stealing = await peak(unit.output, context, 100);
  unit.allNotesOff();
  await settle();
  const stuck = await peak(unit.output, context);
  check('twelve notes on eight voices steal, and all-notes-off leaves nothing', stealing > 0.05 && stuck < SILENT,
    `while held ${stealing.toFixed(3)}, after ${stuck.toExponential(1)}`);

  // 4. A rebuild mid-chord: the held keys sound in the new program, then end on their offs.
  unit.noteOn(note('r1', 57));
  unit.noteOn(note('r2', 64));
  await sleep(100);
  const next = rebuildNotesUnit(unit, build(), RELEASE_MS / 1000);
  // The old program is read after its release and before it is disposed (release + 50 ms): a short
  // window (512 samples, ~11 ms), so the read reaches back past neither edge.
  await sleep(RELEASE_MS + 20);
  const oldTail = await peak(unit.output, context, 1, 512);
  await sleep(40);
  const restruck = await peak(next.output, context, 150);
  next.noteOff({ id: 'r1', time: now() });
  next.noteOff({ id: 'r2', time: now() });
  await settle();
  const newTail = await peak(next.output, context, 100);
  check('a rebuild re-strikes the held keys, and nothing is left sounding', restruck > 0.05 && newTail < SILENT && oldTail < SILENT,
    `re-struck ${restruck.toFixed(3)}, after ${newTail.toExponential(1)} / old ${oldTail.toExponential(1)}`);

  // 5. Bypass releases every note; back from bypass, nothing comes back.
  next.noteOn(note('b1', 60));
  await sleep(100);
  next.setBypass(1);
  await settle();
  next.setBypass(0);
  await sleep(100);
  const back = await peak(next.output, context);
  check('bypass releases every note, and nothing sounds on after it', back < SILENT, `peak ${back.toExponential(1)}`);

  next.dispose();

  // 6. A MIDI chain in the edit runtime: transpose +12 on key 57 sounds where the plain instrument's
  // key 69 does, not where its key 57 does.
  const head = await compileNoteHead([
    { dspFileName: 'noteTestTranspose.dsp', notes: { kind: 'midi', lanesPerLane: 1 } },
    { dspFileName: 'noteTest.dsp', notes: { kind: 'instrument', polyphony: 8 } },
  ]).catch((error: unknown) => {
    // Without the browser compiler built, this check fails on its own; the others stand.
    check('a MIDI chain composed in the browser plays', false, `no compiler (npm run faust:build -- --compiler-only): ${String(error)}`);
    return null;
  });
  if (head) await chainCheck(head);
  line(`${results.filter((r) => r.ok).length}/${results.length} passed`, 'muted');
  (window as unknown as { __notesHarness?: unknown }).__notesHarness = results;

  async function chainCheck(artifact: NonNullable<typeof head>): Promise<void> {
  await registerFaustModule(context, artifact);
  const chain = createFaustNotesUnit({ context, artifact, dimension: 'I', values: { release: RELEASE_MS }, instrumentSlot: 1 });
  chain.output.connect(monitor);
  chain.setSlotParam(0, 'semitones', 12);
  const pitchOf = async (played: FaustNotesUnit, key: number) => {
    played.noteOn(note('p', key));
    await sleep(150);
    const bin = await loudestBin(played.output, context);
    played.noteOff({ id: 'p', time: now() });
    await settle();
    return bin;
  };
  const moved = await pitchOf(chain, 57);
  const plain = build();
  const up = await pitchOf(plain, 69);
  const down = await pitchOf(plain, 57);
  check('a MIDI chain composed in the browser plays: transpose +12 on 57 sounds as 69', moved === up && moved !== down,
    `bins: chain ${moved}, plain 69 ${up}, plain 57 ${down}`);
  chain.dispose();
  plain.dispose();
  }
}

const button = document.getElementById('run') as HTMLButtonElement;
button.addEventListener('click', () => {
  button.disabled = true;
  run().catch((error) => { line(`ERROR  ${String(error?.stack ?? error)}`, 'fail'); });
});
