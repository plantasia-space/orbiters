// A throwaway proof of musical time on the audio thread: a tremolo that follows the transport's
// beat, and a click on every step of it. Both read ps_time.lib; neither holds a clock of its own.
// It stays out of every catalogue: the harness and the tests reach it directly.
declare name "faustTestTime";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
tm = library("ps_time.lib");

// The cycle, as n / d beats: 0 → 1 bar of 4/4 … 4 → a sixteenth.
rate  = hslider("rate", 2, 0, 4, 1);
n     = ba.selectn(5, rate, 4, 2, 1, 1, 1);
d     = ba.selectn(5, rate, 1, 1, 1, 2, 4);
depth = hslider("depth", 100, 0, 100, 1) / 100 : si.smoo;
click = hslider("click", -12, -60, 0, 0.1) : ba.db2linear : si.smoo;

// Loudest on each step, quietest halfway: 0.5 + 0.5 cos(2π phase).
lfo = 0.5 + 0.5 * cos(2 * ma.PI * tm.phase(n, d));
gain = 1 - depth * (1 - lfo);

// A 1 kHz blip, 20 ms, from the step's own sample.
blip = os.osc(1000) * en.ar(0, 0.02, tm.step(n, d)) * click;

process = par(i, 2, *(gain) + blip);
