# Perf — cc838d04 · gate

2026-09-25T16:46:50.623Z · darwin-arm64-apple-m1-max · Chrome/153.0.8010.53 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":24,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":4039.6,"averageLatencyMs":26.8,"maximumLatencyMs":30.1}

| scenario | cpu | frame p95 ms | frame max ms | fps | dropped % | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | underruns (worst window) | audio load p95 | heap MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.dock-closed | 1× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 59 |
| edit.dock-closed | 4× | 16.8 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| edit.dock-open.modules-0 | 1× | 16.8 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 68 |
| edit.dock-open.modules-0 | 4× | 16.8 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 69 |
| edit.dock-open.modules-1 | 1× | 16.7 | 16.8 | 59.73 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.dock-open.modules-1 | 4× | 16.8 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 69 |
| edit.dock-open.modules-3 | 1× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 67 |
| edit.dock-open.modules-3 | 4× | 16.8 | 16.8 | 59.71 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| edit.sweep.mappings-0 | 1× | 16.8 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 300.06 | 1380.3 | 0 | 0 | – | 71 |
| edit.sweep.mappings-0 | 4× | 16.8 | 33.4 | 59.76 | 0 | 0 | 0 | – | 0 | 299.11 | 1375.91 | 0 | 0 | – | 76 |
| edit.sweep.mappings-3 | 1× | 16.7 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 300.02 | 1560.11 | 79.49 | 0 | – | 76 |
| edit.sweep.mappings-3 | 4× | 33.4 | 33.4 | 44.5 | 33.7 | 0 | 0 | – | 0 | 223.74 | 1163.45 | 59.5 | 0 | – | 83 |
| edit.sweep.mappings-9 | 1× | 16.7 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 300.06 | 1560.3 | 278.07 | 0 | – | 66 |
| edit.sweep.mappings-9 | 4× | 33.4 | 50 | 36.99 | 60.7 | 0 | 0 | – | 0 | 185.35 | 963.84 | 176.21 | 0 | – | 84 |
| edit.sweep.mappings-9.dock-closed | 1× | 16.8 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 300.06 | 1380.3 | 278.03 | 0 | – | 70 |
| edit.sweep.mappings-9.dock-closed | 4× | 16.7 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 300.09 | 1380.44 | 277.8 | 0 | – | 79 |
| edit.knob-drag.modules-3 | 1× | 16.7 | 16.8 | 59.88 | 0 | 0 | 0 | 14.2 | 12.67 | 0 | 0 | 29.82 | 0 | – | 69 |
| edit.knob-drag.modules-3 | 4× | 16.8 | 16.8 | 59.88 | 0 | 0 | 0 | 10.6 | 12.58 | 0 | 0 | 29.61 | 0 | – | 83 |
| edit.dock-resize.modules-3 | 1× | 16.8 | 16.8 | 59.89 | 0 | 0 | 0 | 15.2 | 1.48 | 0 | 0 | 0 | 0 | – | 80 |
| edit.dock-resize.modules-3 | 4× | 66.8 | 149.9 | 28.99 | 37.4 | 685.48 | 84.37 | 18.5 | 1 | 0 | 0 | 0 | 0 | – | 73 |
| edit.playing.sweep.mappings-9 | 1× | 16.7 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 300.06 | 1560.34 | 278.14 | 0 | – | 68 |
| edit.playing.sweep.mappings-9 | 4× | 33.4 | 50.1 | 36.86 | 59.6 | 0 | 0 | – | 0 | 185.5 | 964.62 | 175.68 | 0 | – | 82 |
| play.stopped | 1× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| play.stopped | 4× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| play.playing | 1× | 16.8 | 16.8 | 59.73 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 57 |
| play.playing | 4× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | 0 | – | 58 |
| play.playing.sweep | 1× | 16.7 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 300.1 | 1020.35 | 0 | 0 | – | 64 |
| play.playing.sweep | 4× | 16.7 | 16.8 | 59.77 | 0 | 0 | 0 | – | 0 | 299.86 | 1019.53 | 0 | 0 | – | 65 |
| play.playing.lfo | 1× | 16.7 | 16.8 | 59.71 | 0 | 0 | 0 | – | 0 | 299.8 | 1019.31 | 0 | 0 | – | 88 |
| play.playing.lfo | 4× | 16.8 | 16.8 | 59.73 | 0 | 0 | 0 | – | 0 | 299.77 | 1019.21 | 0 | 0 | – | 80 |
