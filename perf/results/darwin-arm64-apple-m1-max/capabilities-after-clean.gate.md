# Perf — b93ace67 · gate

2026-09-26T16:20:15.536Z · darwin-arm64-apple-m1-max · Chrome/153.0.8010.53 · 390×844 @3x · 5 windows × 4s after a warm-up · https://local.plantasia.space:5184

Audio: {"state":"running","sampleRate":44100,"baseLatencyMs":10,"outputLatencyMs":16,"renderCapacity":false,"underrunEvents":0,"underrunMs":0,"playedMs":4036.7,"averageLatencyMs":20,"maximumLatencyMs":23.3}

| scenario | cpu | frame p95 ms | frame max ms | fps | dropped % | long tasks ms/s | LoAF blocking ms/s | input→frame p95 ms | slow inputs /s | PM writes /s | PM notifies /s | module setParam /s | swap p95 ms | underruns (worst window) | audio load p95 | heap MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| edit.sweep.mappings-9 | 1× | 16.7 | 16.8 | 59.78 | 0 | 0 | 0 | – | 0 | 300.14 | 1560.73 | 441.25 | – | 0 | – | 80 |
| edit.sweep.mappings-9 | 4× | 33.4 | 50.1 | 32.4 | 81.1 | 0 | 0 | – | 0 | 162.54 | 845.23 | 250.29 | – | 0 | – | 82 |
| edit.sweep.mappings-9.dock-closed | 1× | 16.7 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 300.03 | 1380.19 | 441.72 | – | 0 | – | 70 |
| edit.sweep.mappings-9.dock-closed | 4× | 16.8 | 16.8 | 59.78 | 0 | 0 | 0 | – | 0 | 300.16 | 1380.74 | 439.41 | – | 0 | – | 93 |
| edit.knob-drag.modules-3 | 1× | 16.7 | 16.8 | 59.89 | 0 | 0 | 0 | 13.7 | 12.34 | 0 | 0 | 29.04 | – | 0 | – | 76 |
| edit.knob-drag.modules-3 | 4× | 16.8 | 33.4 | 59.88 | 0 | 0 | 0 | 9.3 | 12.23 | 0 | 0 | 28.79 | – | 0 | – | 77 |
| play.stopped | 1× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | – | 0 | – | 58 |
| play.stopped | 4× | 16.8 | 16.8 | 59.81 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | – | 0 | – | 67 |
| play.playing | 1× | 16.8 | 16.8 | 59.73 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | – | 0 | – | 58 |
| play.playing | 4× | 16.7 | 16.8 | 59.72 | 0 | 0 | 0 | – | 0 | 0 | 0 | 0 | – | 0 | – | 58 |
| play.playing.sweep | 1× | 16.7 | 16.8 | 59.76 | 0 | 0 | 0 | – | 0 | 300.04 | 1020.14 | 0 | – | 0 | – | 70 |
| play.playing.sweep | 4× | 16.7 | 16.8 | 59.79 | 0 | 0 | 0 | – | 0 | 299.95 | 1019.88 | 0 | – | 0 | – | 68 |
| play.playing.lfo | 1× | 16.8 | 16.8 | 59.73 | 0 | 0 | 0 | – | 0 | 299.87 | 1019.57 | 0 | – | 0 | – | 82 |
| play.playing.lfo | 4× | 16.7 | 16.8 | 59.71 | 0 | 0 | 0 | – | 0 | 299.58 | 1018.57 | 0 | – | 0 | – | 82 |
