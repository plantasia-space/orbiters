# Perf — what the app costs, measured

One measurement system for the whole app: main thread, React, observers, parameters, audio, 3D and
memory, all counted into one registry (`src/perf/`) and read as one snapshot. It sits next to the
offline DSP benchmark (`bench/`), which answers a different question: what a DSP kernel costs,
outside the app.

## In the page: `?perf=`

Built into the dev server and into a perf build (`npm run perf:build`). An ordinary production
build drops every probe and counter (checked: no perf strings in `dist/`); only `PerfProfiler`
stays, as a pass-through around a few UI areas.

- `?perf=gate` (or `?perf=1`): the cheap probes. Frame times and dropped frames, long tasks and long
  animation frames (with the scripts behind them), input-to-paint, parameter writes and
  notifications, module parameter writes, a chain swap's build-to-rewire time, the audio output's
  underruns and latency, the 3D frame stats, the heap. This is the mode baselines are recorded in.
- `?perf=diag`: all of that, plus React Profiler commits and render time per area (UI root, Studio
  header, stage, dock, axes module, each module panel) and ResizeObserver / MutationObserver
  callbacks. These perturb what they measure, so a `diag` run is for explaining a number, never for
  comparing against a `gate` one. Build it with `npm run perf:build:profiling` (React's profiling
  build; production React does not time renders).

From the console: `__orbitersPerf.reset()`, then do the thing, then `__orbitersPerf.snapshot()`.
On a phone, the same: open the page with `?perf=gate` and read the snapshot from remote devtools.
Desktop CPU throttling emulates a slower CPU only, not a phone's GPU, heat or audio hardware.

## The runner

```bash
npm run perf:build                 # or perf:build:profiling for --mode diag
npm run perf:serve                 # https://local.plantasia.space:5184
npm run perf -- --url https://local.plantasia.space:5184 --mode gate --label <name>
npm run perf:compare -- perf/results/<machine>/<before>.gate.json perf/results/<machine>/<after>.gate.json
```

It opens its own Chrome (phone viewport, 390 × 844 @3x), and for every scenario (`perf/scenarios.ts`)
at 1× and 4× CPU: loads the page, puts it in the scenario's state, runs one warm-up window and five
measured ones of 4 s. Pointer gestures go through the browser's real input path; the axis sweep is
scripted in the page (every frame, all three axes of the active dimension) so it is the same on
every run.

Results land in `perf/results/<machine>/<label>.<mode>.json` (every window kept) and `.md` (the
review table). A file is never overwritten. Compare runs of the same mode, machine and build only.

## Scenarios

| Scenario | What it answers |
| --- | --- |
| `edit.dock-closed`, `edit.dock-open.modules-0/1/3` | What the Studio costs at rest, per module in the drawer |
| `edit.sweep.mappings-0/3/9` | The axes moving with 0 / 3 / 9 parameters mapped |
| `edit.sweep.mappings-9.dock-closed` | Whether mappings still drive with the drawer shut |
| `edit.knob-drag.modules-3` | A hand on a module knob (and its screen) |
| `edit.dock-resize.modules-3` | Every module re-fitting its height while the drawer is sized |
| `edit.playing.sweep.mappings-9` | The same while the voice plays through the chain |
| `edit.playing.swap.modules-3` | A module taken out of the playing chain and put back: build to rewire per swap (`modules.setChain.ms`) |
| `play.stopped`, `play.playing`, `play.playing.sweep`, `play.playing.lfo` | The app as a listener meets it |
| `edit.playing.filters`, `edit.playing.sweep.filters` | The three spectrum screens (Filters, Parametric EQ, Multimode Filter) in the drawer while the voice plays, at rest and with the axes moving them |
| `play.monitor.playing.lfo`, `.sweep`, `.axis-drag` | The play monitor open over the scene on the same three modules (one mapped per axis): moved by the LFO, by a script, and by a hand on the X knob |

## What it does not measure (yet)

- The audio render thread's load: `AudioContext.renderCapacity` is not in stable Chrome; the probe
  reads it where it exists. Underruns come from `AudioContext.playbackStats`.
- Real phones: run the page with `?perf=gate` on the device and read the snapshot by hand.
- Whether a driven parameter ended at the right value: counts and timings only.
