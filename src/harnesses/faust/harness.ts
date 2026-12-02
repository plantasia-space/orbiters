/**
 * The Faust host proof, on real nodes in the app's audio context: a compiled unit is
 * heard between native nodes, is released by disposal, and what three voices cost.
 *
 * Load is read from `AudioContext.renderCapacity` (Chrome): the audio thread's
 * own view of how much of each render quantum it spent. It is the right
 * instrument for both halves of this ticket — whether disposal actually frees
 * the processor, and what a compiled unit costs.
 */
import { getAudioContext } from '../../audio/audioContextBoot';
import { unlockAudio } from '../../audio/nativeAudio';
import GENERATED from '../../audio/modules/engines/faust/generated/faustTestGain.js';
import { registerFaustModules, createFaustNode, disposeFaustNode } from '../../audio/modules/engines/faust/faustHost';
import '../../ui/catalogFonts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loosely typed collaborators and wire payloads, each checked where read
type Loose = any;

const out = document.getElementById('log')!;
const line = (text: string, kind = '') => {
  const el = document.createElement('div');
  el.className = kind;
  el.textContent = text;
  out.appendChild(el);
  return el;
};
const pass = (name: string, detail = '') => line(`PASS  ${name}${detail ? `  — ${detail}` : ''}`, 'pass');
const fail = (name: string, detail = '') => line(`FAIL  ${name}${detail ? `  — ${detail}` : ''}`, 'fail');
const info = (text: string) => line(`      ${text}`, 'muted');
const check = (name: string, ok: Loose, detail = '') => (ok ? pass(name, detail) : fail(name, detail));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Peak absolute sample over a short window, via an analyser tapped off `node`. */
async function measurePeak(node: Loose, context: Loose, ms = 220) {
  // Web Audio only renders a subgraph that reaches a destination. An analyser
  // is a passive tap, so tapping a chain that ends nowhere reads silence no
  // matter what the chain contains — hence the explicit path to the speakers.
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  node.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  let peak = 0;
  const until = performance.now() + ms;
  while (performance.now() < until) {
    analyser.getFloatTimeDomainData(buf);
    for (let i = 0; i < buf.length; i += 1) {
      const v = Math.abs(buf[i]);
      if (v > peak) peak = v;
    }
    await sleep(16);
  }
  try { node.disconnect(analyser); } catch { /* already gone */ }
  return peak;
}

/** Average render load over a window, or null where the browser has no such API. */
function loadProbe(context: Loose) {
  const capacity = context?.renderCapacity ?? null;
  if (!capacity) return null;
  const samples: Loose[] = [];
  const onUpdate = (e: Loose) => samples.push(e.averageLoad);
  capacity.addEventListener('update', onUpdate);
  capacity.start({ updateInterval: 0.1 });
  return {
    async stop(ms = 1000) {
      await sleep(ms);
      capacity.stop();
      capacity.removeEventListener('update', onUpdate);
      if (!samples.length) return null;
      return samples.reduce((a, b) => a + b, 0) / samples.length;
    },
  };
}

async function run() {
  (document.getElementById('run') as HTMLButtonElement).disabled = true;
  out.innerHTML = '';

  // ---------------------------------------------------------------- boot
  const context: Loose = getAudioContext();
  await unlockAudio(context);
  info(`sampleRate ${context.sampleRate}  state ${context.state}`);
  info(`renderCapacity ${context.renderCapacity ? 'available' : 'UNAVAILABLE (not Chrome?)'}`);
  const startOsc = (frequency: Loose) => {
    const osc = new OscillatorNode(context, { type: 'sine', frequency });
    osc.start();
    return osc;
  };

  // Everything the harness builds terminates here, quietly, so the graph is
  // actually rendered. 0.05 keeps three concurrent voices from being unpleasant.
  const monitor = new GainNode(context, { gain: 0.05 });
  monitor.connect(context.destination);

  // Control case first: prove the measurement rig reads a signal at all, before
  // reading anything into a zero that involves Faust.
  {
    const osc = startOsc(330);
    const sink = context.createGain();
    sink.connect(monitor);
    osc.connect(sink);
    const peak = await measurePeak(sink, context);
    check('control: oscillator → gain is measurable', peak > 0.01,
      `peak ${peak.toFixed(4)}`);
    osc.stop();
    sink.disconnect();
  }

  const tRegister0 = performance.now();
  await registerFaustModules(context, [GENERATED]);
  const registerMs = performance.now() - tRegister0;
  check('module registers on the context', true, `addModule ${registerMs.toFixed(1)} ms`);

  // ------------------------------------------- 1. construct + hear it at all
  try {
    const t0 = performance.now();
    const probe = createFaustNode(context, GENERATED);
    const constructMs = performance.now() - t0;
    probe.onprocessorerror = (e) => fail('worklet processor',
      `${e?.message || e?.type || e} @ ${e?.filename || '?'}:${e?.lineno ?? '?'}`);
    const osc = startOsc(220);
    const sink = context.createGain();
    sink.connect(monitor);
    osc.connect(probe);
    probe.connect(sink);
    const peak = await measurePeak(sink, context);
    check('node → Faust worklet → node, directly', peak > 0.01,
      `peak ${peak.toFixed(4)}, construct ${constructMs.toFixed(2)} ms`);
    osc.stop();
    disposeFaustNode(probe);
    sink.disconnect();
  } catch (error) {
    fail('node → Faust worklet → node, directly', String(error));
  }

  // A voice: a source through a compiled unit into a quiet sink.
  const buildVoice = async (freq: Loose) => {
    const source = startOsc(freq);
    const sink = context.createGain();
    sink.connect(monitor);
    const node = createFaustNode(context, GENERATED);
    source.connect(node);
    node.connect(sink);
    await sleep(60);
    return { source, sink, dispose() { source.stop(); disposeFaustNode(node); sink.disconnect(); } };
  };

  // ------------------------------------------------- 2. disposal / no leak
  // A disconnected worklet keeps running: the audio thread only releases a node
  // whose process() returns false. `destroy` is what makes Faust's return false.
  //
  // Chrome's renderCapacity shows the leak as load that never comes back down
  // (section 3 reads it); here the mechanism is asserted directly: a destroyed processor stops producing output even while
  // still connected — which is exactly the condition under which the node is
  // released. A merely-disconnected node would keep computing.
  try {
    const osc = startOsc(220);
    const sink = context.createGain();
    sink.connect(monitor);
    const node = createFaustNode(context, GENERATED);
    osc.connect(node);
    node.connect(sink);

    const before = await measurePeak(sink, context);
    disposeFaustNode(node);
    await sleep(200);
    // Deliberately re-connected after disposal: if the processor were still
    // alive, the graph edge alone would make it audible again.
    try { node.connect(sink); } catch { /* node already released */ }
    const after = await measurePeak(sink, context);
    check('destroy stops the processor, not just the graph edge',
      before > 0.01 && after < 0.01,
      `peak ${before.toFixed(4)} → ${after.toFixed(4)} while still connected`);
    osc.stop();
    sink.disconnect();
  } catch (error) {
    fail('destroy stops the processor', String(error));
  }

  try {
    const N = 100;
    const t0 = performance.now();
    for (let i = 0; i < N; i += 1) {
      const n = createFaustNode(context, GENERATED);
      n.connect(context.destination);
      disposeFaustNode(n);
    }
    const cycleMs = (performance.now() - t0) / N;
    await sleep(600);

    // If those 100 cycles had leaked processors, the audio thread would now be
    // carrying 100 live DSPs. A fresh node still rendering correctly afterwards
    // is the observable consequence of them being gone.
    const osc = startOsc(220);
    const sink = context.createGain();
    sink.connect(monitor);
    const fresh = createFaustNode(context, GENERATED);
    osc.connect(fresh);
    fresh.connect(sink);
    const peak = await measurePeak(sink, context);
    check(`still healthy after ${N} create+dispose cycles`, peak > 0.5,
      `peak ${peak.toFixed(4)}, ${cycleMs.toFixed(3)} ms per cycle`);
    osc.stop();
    disposeFaustNode(fresh);
    sink.disconnect();
  } catch (error) {
    fail('survives repeated create+dispose', String(error));
  }

  // -------------------------------------------------- 3. three orbiters
  try {
    const idleProbe = loadProbe(context);
    const idle = idleProbe ? await idleProbe.stop(900) : null;

    const voices: Loose[] = [];
    for (const freq of [220, 277, 330]) voices.push(await buildVoice(freq));
    await sleep(300);
    const peaks: Loose[] = [];
    for (const v of voices) peaks.push(await measurePeak(v.sink, context, 160));
    check('survives 3 concurrent voices', peaks.every((p) => p > 0.01),
      `peaks ${peaks.map((p) => p.toFixed(3)).join(', ')}`);

    const busyProbe = loadProbe(context);
    const busy = busyProbe ? await busyProbe.stop(1200) : null;
    if (idle != null && busy != null) {
      info(`render load  idle ${(idle * 100).toFixed(2)}%  →  3 voices ${(busy * 100).toFixed(2)}%  `
        + `(${(((busy - idle) / 3) * 100).toFixed(3)} pt per voice)`);
    }
    voices.forEach((v) => v.dispose());
    await sleep(200);
    const settledProbe = loadProbe(context);
    const settled = settledProbe ? await settledProbe.stop(900) : null;
    if (idle != null && settled != null) {
      check('load returns to idle after teardown', settled - idle < 0.02,
        `${(settled * 100).toFixed(2)}% vs idle ${(idle * 100).toFixed(2)}%`);
    }
  } catch (error) {
    fail('survives 3 concurrent voices', String(error));
  }

  line('');
  const failures = out.querySelectorAll('.fail').length;
  line(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`,
    failures === 0 ? 'pass' : 'fail');
  (document.getElementById('run') as HTMLButtonElement).disabled = false;
}

const start = () => run().catch((error) => fail('harness', String(error?.stack || error)));

document.getElementById('run')!.addEventListener('click', start);

// `?autorun` lets an automated browser drive this without a click. Audio needs a
// user gesture, so the run still stalls at the unlock until the page has one —
// which a headed automation click supplies.
if (new URLSearchParams(location.search).has('autorun')) {
  setTimeout(start, 1200);
}
