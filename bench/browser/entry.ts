/**
 * @file bench/browser/entry.ts
 * @description Assembles the cases, runs them, and POSTs the result back to the
 *              runner. Bundled into a headless Chrome page by `bench/run.ts`.
 *
 *              Cases come in two shapes, because the code under test does:
 *
 *              GRAPH cases build a real Web Audio graph in an OfflineAudioContext
 *              and time `render()`. Offline rendering runs the same processors the
 *              audio thread runs, as fast as the CPU allows, so wall-clock time to
 *              render N seconds of audio is a direct measure of DSP cost. It is
 *              the only way to reach a processor whose work happens inside a
 *              worklet the page cannot call into — which is true of the compiled
 *              modules.
 *
 *              KERNEL cases call a plain-JavaScript DSP function directly, one
 *              render quantum at a time. No graph, no scheduler, just the
 *              per-sample cost of that code.
 *
 *              Both report the same number: CPU seconds spent per second of audio
 *              produced. 0.10 is a tenth of one core; 1.0 is the underrun edge.
 *
 *              Every case carries a SUBJECT and an IMPLEMENTATION. That pairing is
 *              what lets the report put two implementations of the same subject
 *              side by side, and it is why adding FAUST means adding one file
 *              rather than editing this one.
 *
 *              What offline rendering does not capture, and why these are a floor:
 *              - the OS audio callback and its deadline pressure;
 *              - main-thread work feeding the graph (parameter writes from sensors
 *                and knobs, grain scheduling on the native granular path, React
 *                and canvas competing for the same core);
 *              - memory pressure from a real track rather than a synthetic one.
 *              Parameter automation IS captured: it is scheduled onto the audio
 *              thread ahead of the render.
 */
import {
  AXES, AXIS_SUBJECTS, DIMENSIONS, buildVoice, makeTrack, stereo,
} from './voiceChain';
import { nativeImplementation } from './implementations/native';
import { createLimiter } from '../../src/audio/nativeNodes';
import { appJsImplementation } from './implementations/appJs';
import { faustImplementation } from './implementations/faust';
import { faustVoiceImplementation } from './implementations/faustVoice';
import { noteHeadCases } from './noteHeads';
import { MAIN_BUS_SETUPS } from './mainBusCases';
import { LFO_BANK_SETUPS } from './lfoBankCases';

/** Defined by bench/run.ts when it bundles this page: the --only pattern, or ''. */
declare const BENCH_ONLY: string | undefined;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

/**
 * Everything measured, in the order it is reported. Adding an implementation here
 * is the whole cost of adding it to the comparison.
 */
const IMPLEMENTATIONS: Loose[] = [nativeImplementation, appJsImplementation, faustImplementation, faustVoiceImplementation];

// ---------------------------------------------------------------------------
// Fixed conditions. Every one is reported, because a number without them is not a
// benchmark. Changing any of these makes every earlier result incomparable.
// ---------------------------------------------------------------------------

/** Web Audio's render quantum. Fixed by the platform, stated so the record is complete. */
const RENDER_QUANTUM = 128;
/** The engine's own default. Matches what a phone gets. */
const SAMPLE_RATE = 44100;
/** Seconds of audio produced per measured pass. Long enough to swamp start-up noise. */
const RENDER_SECONDS = 10;
/** Length of the synthetic track the sources read from. */
const TRACK_SECONDS = 30;
/** Measured passes per case, plus one discarded warm-up (worklet modules compile there). */
const PASSES = 5;
/**
 * Parameter writes per second per automated effect. The engine's own feedback
 * cadence is 20 Hz on the low preset, 30 Hz on mid, 60 Hz on high
 * (`config/audioPerformance.ts`); mid is the honest middle to measure at.
 */
const AUTOMATION_HZ = 30;
/**
 * A working point is applied through the effect's own value path, which writes it
 * as a short GLIDE. In an offline context that ramp starts at time 0, so at time 0
 * the parameter still reads its construction default — reading it there would
 * sweep around the wrong number and silently discard the declared working point.
 * Wait past the glide.
 */
const RAMP_SETTLE_SEC = 0.1;

// ---------------------------------------------------------------------------
// Measurement
// ---------------------------------------------------------------------------

/**
 * Schedules parameter writes onto the audio thread for every effect that offers a
 * schedulable target, sweeping it across the render.
 *
 * @returns how many parameters were actually automated.
 */
function scheduleAutomation(effects: Loose, seconds: number): number {
  let automated = 0;
  const writes = Math.round((seconds - RAMP_SETTLE_SEC) * AUTOMATION_HZ);
  for (const { instance } of effects) {
    const param = instance.automationTarget?.();
    if (!param || typeof param.setValueAtTime !== 'function') continue;
    // The value the working-point glide is heading for, not the one it started from.
    const base = typeof param.getValueAtTime === 'function'
      ? Number(param.getValueAtTime(RAMP_SETTLE_SEC))
      : Number(param.value);
    if (!Number.isFinite(base) || base === 0) continue;
    for (let i = 0; i < writes; i += 1) {
      // A triangle sweep over ±20% of the working point: real movement, never a
      // value the parameter would reject.
      const phase = (i / writes) * 2;
      const swing = 1 + 0.2 * (phase < 1 ? phase * 2 - 1 : 3 - phase * 2);
      param.setValueAtTime(base * swing, RAMP_SETTLE_SEC + i / AUTOMATION_HZ);
    }
    automated += 1;
  }
  return automated;
}

/**
 * A graph case: build the voice chain from one implementation, render, time it.
 * The context is rebuilt per pass so no case inherits another's warm state.
 */
function graphCase({ id, subject, implementation, what, dimensions, axes, voices = 1, automate = true, bus = null }: Loose) {
  return {
    id,
    kind: 'graph',
    subject,
    // A graph effect has one configuration, so nothing distinguishes it from
    // itself. Kernels come in variants, and those must not read as rivals.
    variant: null,
    implementation: implementation.id,
    what,
    async run(track: Loose) {
      // This pass's list: a node reports into the list current when it was built
      // (watchProcessorErrors), so a late error from an earlier pass can't land here.
      const processorErrors: Loose[] = [];
      (globalThis as Loose).__benchProcessorErrors = processorErrors;
      const context = new OfflineAudioContext({
        numberOfChannels: 2, length: Math.round(RENDER_SECONDS * SAMPLE_RATE), sampleRate: SAMPLE_RATE,
      });
      // A compiled implementation may need its worklet registered before any node
      // exists. Awaited once per context, before the graph is built.
      await implementation.prepare?.(context);

      const effects: Loose[] = [];
      const graphs: Loose[] = [];
      let mixBus: Loose = null;
      if (voices > 1) {
        mixBus = stereo(context.createGain());
        const limiter = createLimiter(context, -1);
        mixBus.connect(limiter);
        limiter.connect(context.destination);
      }
      for (let voice = 0; voice < voices; voice += 1) {
        const built = buildVoice(track, { implementation, dimensions, axes, mixBus, context, bus });
        effects.push(...built.effects);
        if (voice === 0) graphs.push(built.nodes);
      }
      const automated = automate ? scheduleAutomation(effects, RENDER_SECONDS) : 0;

      const started = performance.now();
      const rendered = await context.startRendering();
      const elapsedMs = performance.now() - started;

      // Read the output so the render can never be optimised away, and so a silent
      // graph — a mis-wire — shows up in the record rather than as a fast number.
      const channel = rendered.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < channel.length; i += 1) sum += channel[i] * channel[i];
      const rms = Math.sqrt(sum / channel.length);
      // A worklet that failed does no work, and a graph missing work renders fast: fail the
      // case rather than record a flattering number. Silence is the same failure, unexplained
      // (a mis-wire). One failed voice among three is still a failure, silent or not.
      if (processorErrors.length) throw new Error(`worklet errors: ${processorErrors.join(' | ')}`);
      if (!(rms > 1e-6)) throw new Error(`silent output (rms ${rms})`);

      // Let each context go as soon as its audio has been read, so a smaller
      // machine is not measuring under pressure from every context before it.
      for (const { instance } of effects) {
        try { instance.dispose?.(); } catch (_) { /* already gone */ }
      }

      return {
        elapsedMs,
        audioSeconds: RENDER_SECONDS,
        rms,
        detail: {
          voices,
          effectsPerVoice: effects.length / voices,
          effectsTotal: effects.length,
          automatedParams: automated,
          automationHz: automate ? AUTOMATION_HZ : 0,
          workingPoints: effects.slice(0, axes.length).map(({ axis, effect, instance }) => ({
            axis,
            subject: effect.subject,
            effect: effect.label,
            costClass: effect.costClass,
            ...instance.workingPoint,
          })),
          graph: graphs[0],
        },
      };
    },
  };
}

/**
 * A kernel case: call the DSP function directly at the render quantum, with the
 * dry signal already in the output buffer, as its host worklet would.
 */
function kernelCase({ id, kernel, implementation }: Loose) {
  return {
    id,
    kind: 'kernel',
    subject: kernel.subject,
    variant: kernel.variant ?? null,
    implementation: implementation.id,
    what: kernel.what,
    async run(track: Loose) {
      const left = track.getChannelData(0);
      const right = track.getChannelData(1);
      // The buffered path uploads one full-track chunk — the shape the renderer
      // reads fastest, and the shape a phone actually gets.
      const audioBuffers = [[left, right]];
      const instance = kernel.build({ sampleRate: SAMPLE_RATE, renderQuantum: RENDER_QUANTUM });

      const output = [new Float32Array(RENDER_QUANTUM), new Float32Array(RENDER_QUANTUM)];
      const blocks = Math.round((SAMPLE_RATE * RENDER_SECONDS) / RENDER_QUANTUM);
      let playheadSec = 0;
      let sink = 0;

      const started = performance.now();
      for (let block = 0; block < blocks; block += 1) {
        const offset = (block * RENDER_QUANTUM) % (left.length - RENDER_QUANTUM);
        for (let i = 0; i < RENDER_QUANTUM; i += 1) {
          output[0][i] = left[offset + i];
          output[1][i] = right[offset + i];
        }
        instance.process(output, audioBuffers, playheadSec);
        sink += output[0][0];
        playheadSec += RENDER_QUANTUM / SAMPLE_RATE;
        if (playheadSec > TRACK_SECONDS - 1) playheadSec = 0;
      }
      const elapsedMs = performance.now() - started;

      return {
        elapsedMs,
        audioSeconds: RENDER_SECONDS,
        rms: Math.abs(sink) > 0 ? 1 : 0,
        detail: { blocks, ...instance.detail },
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Case assembly
// ---------------------------------------------------------------------------

/**
 * Builds the case list from whichever implementations can run. An implementation
 * that cannot yet is reported as skipped, with its reason, so an empty column
 * reads as "not built" rather than as a suspiciously good result.
 */
function assembleCases() {
  const cases: Loose[] = [];
  const skipped: Loose[] = [];

  for (const implementation of IMPLEMENTATIONS) {
    if (implementation.unavailable) {
      skipped.push({
        implementation: implementation.id,
        label: implementation.label,
        reason: implementation.unavailable,
      });
      continue;
    }

    const subjects = Object.keys(implementation.effects);

    // One case per effect, alone in the chain, so its own cost is separable from
    // the floor and from every other effect.
    for (const subject of subjects) {
      const axis = AXES.find((candidate) => AXIS_SUBJECTS[candidate] === subject);
      if (!axis) {
        // The chain has one slot per axis and no home for a subject outside that
        // map. Say so: dropping it silently would make a ported module vanish
        // from the report with no trace, which is the exact thing `skipped` exists
        // to prevent.
        skipped.push({
          implementation: implementation.id,
          label: `${implementation.label} — ${subject}`,
          reason: `no axis is mapped to the subject "${subject}"; add one to AXIS_SUBJECTS `
            + 'in voiceChain.ts for it to be measured',
        });
        continue;
      }
      const effect = implementation.effects[subject];
      cases.push(graphCase({
        id: `${implementation.id}.${subject}`,
        subject,
        implementation,
        what: `One voice with a single ${effect.label} — ${effect.costClass}.`,
        dimensions: [DIMENSIONS[0]],
        axes: [axis],
      }));
    }

    // The chain-level cases: what a real orbiter costs with this implementation in it.
    //
    // These only run when the implementation fills EVERY axis. A half-ported
    // implementation would otherwise produce a `stage` built from one effect and
    // have it compared, subject against subject, with a `stage` built from three —
    // reported as a threefold win that is really a threefold difference in what
    // was measured. The same partial build would also make the "most one voice can
    // carry" claim false. Better to have no chain number than a flattering one.
    const full = AXES.filter((axis) => implementation.effects[AXIS_SUBJECTS[axis]]);
    if (full.length && full.length < AXES.length) {
      skipped.push({
        implementation: implementation.id,
        label: `${implementation.label} — chain cases`,
        reason: `only ${full.length} of ${AXES.length} axes are provided, so stage, worst and `
          + 'orbiters3 are not comparable with a fully populated chain and were not run',
      });
    }
    if (full.length === AXES.length) {
      cases.push(graphCase({
        id: `${implementation.id}.stage`,
        subject: 'stage',
        implementation,
        what: `One dimension stage fully populated: ${full.length} effects in series.`,
        dimensions: [DIMENSIONS[0]],
        axes: full,
      }));
      cases.push(graphCase({
        id: `${implementation.id}.worst`,
        subject: 'worst',
        implementation,
        what: `All ${DIMENSIONS.length} dimension stages audible and full — `
          + `${DIMENSIONS.length * full.length} effects in series, the most one voice can carry.`,
        dimensions: DIMENSIONS,
        axes: full,
      }));
      cases.push(graphCase({
        id: `${implementation.id}.orbiters3`,
        subject: 'orbiters3',
        implementation,
        what: 'Three orbiters, each with a full dimension stage, summed into one bus '
          + 'and one shared limiter.',
        dimensions: [DIMENSIONS[0]],
        axes: full,
        voices: 3,
      }));
    }

    for (const [id, kernel] of Object.entries(implementation.kernels)) {
      cases.push(kernelCase({ id: `${implementation.id}.${id}`, kernel, implementation }));
    }
  }

  cases.push(...noteHeadCases({ renderSeconds: RENDER_SECONDS, sampleRate: SAMPLE_RATE }));

  // The main bus's own cost, with no module in it: compare each with the floor.
  for (const setup of MAIN_BUS_SETUPS) {
    cases.push(graphCase({
      id: `mainBus.${setup.id}`,
      subject: 'mainBus',
      implementation: { id: 'none', effects: {} },
      what: setup.what,
      dimensions: [], axes: [], automate: false,
      bus: setup.build,
    }));
  }

  // The LFO bank computed in the audio: the probes (a row against `probe0` is its LFOs alone) and the
  // effects that read the bank, on a fast LFO.
  for (const setup of LFO_BANK_SETUPS) {
    cases.push(graphCase({
      id: `lfoBank.${setup.id}`,
      subject: 'lfoBank',
      implementation: setup.implementation,
      what: setup.what,
      dimensions: [], axes: [], automate: false,
      bus: setup.bus,
    }));
  }

  return { cases, skipped };
}

/**
 * The floor: a voice with no effects at all. Belongs to no implementation — it is
 * what every implementation's numbers are measured against, so it is built once
 * from the chain alone.
 */
const FLOOR_CASE = graphCase({
  id: 'floor',
  subject: 'floor',
  implementation: { id: 'none', effects: {} },
  what: 'One voice, no effects, no dimension stages. The cost of playback itself, '
    + 'and the baseline every effect cost is measured against.',
  dimensions: [], axes: [], automate: false,
});

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function summarise(samples: Loose) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    median: sorted[Math.floor(sorted.length / 2)],
    min: sorted[0],
    max: sorted[sorted.length - 1],
    samples: sorted,
  };
}

/**
 * One case per page load. An offline context stops once rendered, so its worklets never run the
 * `destroy` that frees their wasm memory; across one long page they pile up until new worklets fail
 * to construct (and render silence). A navigation drops the document and everything it built, so
 * each case starts clean. `run.ts` collects the cases and merges them in order.
 */
const CASE_INDEX = Number(new URLSearchParams(location.search).get('case') ?? 0);

async function runCase(testCase: Loose, track: Loose) {
  let detail: Loose = null;
  let rms = 0;
  const costs: Loose[] = [];
  let failure: Loose = null;

  // The whole case — warm-up plus every measured pass — is guarded. A case that
  // throws must cost us that case and nothing else; letting it reject `main()`
  // would throw away every case already measured.
  try {
    // Warm-up: worklet modules compile, the JIT settles. Discarded.
    await testCase.run(track);
    for (let pass = 0; pass < PASSES; pass += 1) {
      const result = await testCase.run(track);
      costs.push(result.elapsedMs / (result.audioSeconds * 1000));
      detail = result.detail;
      rms = result.rms;
    }
  } catch (error) {
    failure = String((error as Error | null)?.stack || error);
  }

  const shared = {
    id: testCase.id,
    kind: testCase.kind,
    subject: testCase.subject,
    variant: testCase.variant ?? null,
    implementation: testCase.implementation,
    what: testCase.what,
  };
  if (failure || costs.length === 0) {
    return { ...shared, error: failure ?? 'the case produced no measured passes' };
  }
  return {
    ...shared,
    // CPU seconds per second of audio. 1.0 = one full core, i.e. underrun.
    cpuPerAudioSecond: summarise(costs),
    outputRms: rms,
    detail,
  };
}

async function main() {
  const { cases: assembled, skipped } = assembleCases();
  // `--only <regex>` (bench/run.ts): the matching cases, after the floor.
  // eslint-disable-next-line no-undef
  const only = typeof BENCH_ONLY === 'string' && BENCH_ONLY ? new RegExp(BENCH_ONLY) : null;
  const all = [FLOOR_CASE, ...assembled.filter((testCase) => !only || only.test(testCase.id))];
  if (CASE_INDEX < all.length) {
    const result = await runCase(all[CASE_INDEX], makeTrack(SAMPLE_RATE, TRACK_SECONDS));
    await fetch('case', { method: 'POST', body: JSON.stringify({ index: CASE_INDEX, result }) });
    location.replace(`?case=${CASE_INDEX + 1}`);
    return null;
  }

  return {
    conditions: {
      sampleRate: SAMPLE_RATE,
      renderQuantum: RENDER_QUANTUM,
      renderSecondsPerPass: RENDER_SECONDS,
      passesPerCase: PASSES,
      trackSeconds: TRACK_SECONDS,
      bufferingMode: 'buffered — one full-track chunk, as the mobile path uploads it',
      automationHz: AUTOMATION_HZ,
      dimensionStages: DIMENSIONS,
      axesPerStage: AXES,
      axisSubjects: AXIS_SUBJECTS,
      maxModulesPerAxis: 1,
      worstCaseSimultaneousEffects: DIMENSIONS.length * AXES.length,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemory: (navigator as Loose).deviceMemory ?? null,
      userAgent: navigator.userAgent,
    },
    implementations: IMPLEMENTATIONS.map((implementation) => ({
      id: implementation.id,
      label: implementation.label,
      note: implementation.note,
      unavailable: implementation.unavailable ?? null,
    })),
    skipped,
  };
}

main()
  .then((report) => report && ({ ok: true, ...report }))
  .catch((error) => ({ ok: false, error: String(error?.stack || error) }))
  .then((payload) => payload && fetch('result', { method: 'POST', body: JSON.stringify(payload) }));
