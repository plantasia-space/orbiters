# Audio benchmark

Ground truth for the audio engine, so a change to it can be shown to have helped.

```bash
npm run bench:audio
```

That writes two things, both committed and both keyed by machine:

- `bench/results/<machine>.json` — the full record.
- `bench/results/<machine>.md` — the same run, readable.

Run it before a change and after. The number that matters is the difference.

If any case fails, nothing is written at all and the command exits 1. That is
deliberate: a degraded record must never overwrite the baseline a later run is
going to be compared against.

## What it measures

`cost` is **CPU seconds spent per second of audio produced**. 1.00 is one full
core, which is the underrun edge. It is the same number for every case, so cases
can be compared directly against each other and across machines.

Two kinds of case, because the code under test comes in two shapes:

- **graph** — a real Web Audio graph rendered in an `OfflineAudioContext`. Offline
  rendering runs the same processors the audio thread runs, as fast as the CPU
  allows, so wall-clock time to render *N* seconds is a direct measure of DSP
  cost. It is the only way to reach a processor whose work happens inside an
  AudioWorklet the page cannot call into — true of most of the effects measured
  here, and of compiled ones later.
- **kernel** — a plain-JavaScript DSP function called directly, one render quantum
  at a time. The granular renderer is measured this way because that is exactly
  how it runs in production: plain JS inside the stretch worklet.

Every run records the conditions, because a number without them is not a
benchmark: browser and version, machine, sample rate, render quantum, track
length and buffering mode, the exact module graph per case, the working point of
every effect in it, the automation rate, and the worst-case simultaneous effect
count.

## What it does not measure

Treat every number as a **floor**. Offline rendering leaves out:

- the OS audio callback and its deadline — a graph at cost 0.8 here can still
  underrun in the field;
- main-thread work feeding the graph: sensor and knob writes on their way to a
  parameter, React, the canvas, the renderer, all competing for the same core;
- the native granular path. Its cost is main-thread grain scheduling and
  buffer-source churn rather than a render loop, and an offline context has no
  wall clock for its timers to run against. Only the worklet granular renderer —
  the one a buffered voice actually uses — is measured.

That is enough for what this is for: comparing a port against the thing it
replaced, under identical conditions.

## How big a difference is real

Run-to-run drift is a property of the machine, not of the harness, so measure it
rather than assuming a number: run the benchmark twice without changing anything
and compare. On an idle laptop it is typically a few percent, and more on the
heaviest cases.

Until you have done that, read the `min` and `max` printed beside every median —
they are there so a single run carries its own spread. A difference smaller than
that spread is noise.

The bypassed granular case sits near the timer's resolution. It is there to show
that a bypassed engine costs essentially nothing, not to be tracked for small
changes.

## Results are per machine, and that matters

Both result files are named after the machine that produced them, so a run on
different hardware **adds records rather than replacing any**. Ratios between
cases travel between machines reasonably well; absolute costs do not travel at
all. A baseline taken on a fast laptop says nothing about whether the slowest
supported machine underruns.

## How it runs

`bench/run.ts` bundles `bench/browser/entry.ts` with esbuild, serves it over
loopback, opens it in headless Chrome, and waits for the page to POST its numbers
back. Nothing is installed for this — esbuild is already a dev dependency and
Chrome is already on the machine.

The page runs **one case per load**, posts it, and navigates to the next. An
offline context stops once it has rendered, so its worklets never run the
`destroy` that frees their wasm memory; in one long page they pile up until new
worklets fail to construct and render silence — fast, and wrong. A navigation
drops everything the case built.

A case **fails** if any worklet reports an error or the output is silent. A
broken graph renders quickly; it must never be recorded as a good number.

Before bundling, `run.ts` compiles the composed FAUST stages (below) in Node,
through the app's own `compileVoiceArtifact`, and serves them to the page:
libfaust does not load inside the headless page.

| flag | effect |
| --- | --- |
| `--label <name>` | name the result file yourself |
| `--headful` | show the browser, for when a case misbehaves |
| `--keep-bundle` | leave the built bundle in place to inspect |
| `--only <regex>` | run only the cases whose id matches (the floor always runs), written as `<machine>-only` (gitignored) so a partial run never replaces the record |
| `--js-flags <flags>` | V8 flags for Chrome, for a diagnosis: `--no-liftoff` measures optimised wasm from the first block |

Set `CHROME_PATH` if the browser is not in one of the usual places.

## Comparing implementations

This exists to answer one question: **did the port make it faster?** So an
*implementation* is the axis the benchmark is built around.

```
bench/
  run.ts                          the command
  browser/entry.ts                assembles and runs the cases
  browser/voiceChain.ts           the engine's graph — the app's, not any library's
  browser/implementations/
    native.ts                     the browser's own nodes, as the reference
    appJs.ts                      DSP this app wrote by hand (the granular renderer)
    faust.ts                      the compiled modules, one AudioWorklet each (the edit runtime)
    faustVoice.ts                 the same modules, each stage composed into one program
                                  and one AudioWorklet (the play runtime)
  browser/noteHeads.ts            note heads: a notes instrument alone and a MIDI module
                                  ahead of it (8 and 16 lanes), each with its compile time
```

`faust` and `faust-voice` differ only in packaging, so the pair shows what
composing a stage buys over one unit per module.

Every case carries a **subject** (`bitcrusher`, `reverb`, `filter`, `granular`)
and an **implementation**. When two implementations provide the same subject, the
report pairs them and gives the ratio — same track, same chain, same automation,
in the same run on the same machine. That last part is the whole point: a "before"
measured last month on a warm laptop and an "after" measured today are not a
comparison.

The voice chain lives outside the implementations because it belongs to the app.
Only the effects hanging off it change; the graph they hang in must not, or the
two columns are not measuring the same thing.

### Adding an implementation

Fill in an implementation like `browser/implementations/faust.ts` — it documents its own contract — and
add it to `IMPLEMENTATIONS` in `entry.ts` if it is not there already. Key each
effect by the same subject the native implementation uses, and put it at the same
fraction of range, or the comparison measures two different settings and says
nothing.

While an implementation's `unavailable` is a string, its cases are skipped and the
reason is printed in the results, so an empty column reads as "not built yet"
rather than as a suspiciously good score.

Porting one effect at a time is expected, and per-effect cases appear as soon as
each lands. The chain-level cases (`stage`, `worst`, `orbiters3`) wait until every
axis is filled: a chain built from one ported effect compared against a chain
built from three would report a threefold difference in *what was measured* as a
threefold win. Anything held back for that reason is listed under "Not measured"
with the count, so a partial port is visible rather than silently flattering.

### Comparing across methods

A kernel call and a rendered graph are not the same measurement. Where a subject is
measured both ways, the report prints both costs and **refuses to divide them** —
a ratio between two methods would be a lie dressed as a number. The `method` column
says which is which.

### The fixed conditions

Keep the constants at the top of `entry.ts` stable. Changing `RENDER_SECONDS` or
`AUTOMATION_HZ` makes every earlier result incomparable, which is the one thing a
benchmark must not do quietly.
