// Reverb: an algorithmic room-to-hall reverb, our fork of zita-rev1's 8-line FDN (ps_reverb.lib),
// with input cuts, a pre-delay, a separate low decay (Bass), Freeze and the tail's width.
// Spec: ps-fe/planning/audio-modules/audio-effects/reverb/SPEC.md
//
// Neutral: Dry/wet 0 % (the default) at Trim 0 dB is the input, bit-exact: the module loads as a
// bypass. Low cut at 20 Hz and High cut at 20 kHz are crossfaded out, so the wet is then exactly
// the filters removed. Smoothing lives here, never in the host (MDS §4). No transcendental call per
// sample: every coefficient is computed per block and smoothed after (ps_reverb.lib).
declare name "reverb";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psrv = library("ps_reverb.lib");

decay    = hslider("decay", 2.5, 0.2, 20, 0.01);
preDelay = hslider("preDelay", 10, 0, 200, 0.5);
bass     = hslider("bass", 1, 0.5, 2, 0.01);
// Freeze is live: its own coefficient path, the input fading out over 5 ms (MDS §6.1).
freeze   = hslider("freeze", 0, 0, 1, 1);               // 0 Off · 1 On
damping  = hslider("damping", 6000, 1000, 20000, 10);
lowCutHz = hslider("lowCut", 20, 20, 1000, 1);
highCutHz = hslider("highCut", 20000, 2000, 20000, 10);
width    = psmb.smooth(0.001, hslider("width", 100, 0, 100, 1) / 100);
mix      = psmb.smooth(0.001, hslider("mix", 0, 0, 100, 0.01) / 100);
trim     = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

// Each cut is crossfaded out at its Off end (5 ms, snapped): a Butterworth at 20 Hz is not a bypass.
lowCutOn  = psmb.glide(lowCutHz > 20);
highCutOn = psmb.glide(highCutHz < 19990);   // Off from 19 990 Hz, as the panel reads it (steps of 10)
// What goes in fades out while frozen; the tail holds.
feed      = 1 - psmb.glide(freeze);

wet = par(i, 2, *(feed))
  : psrv.core(preDelay, decay * bass, decay, damping, freeze, width, lowCutHz, lowCutOn, highCutHz, highCutOn);

// x·(1 − mix) + wet·mix: exactly x at 0 %, and exactly the wet at 100 % (on a Moon no rounding of the
// dry leaks through, so a frozen tail lets nothing in). The clock rides on the left channel.
process = _, _ <: (_, _), wet : ro.interleave(2, 2) : par(i, 2, \(x, w).((x * (1 - mix) + w * mix) * trim))
  : \(l, r).(attach(l, psrv.clock), r);
