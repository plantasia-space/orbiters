// Saturator: analog-style saturation, three smooth curves (Soft · Warm · Tube) with level
// compensation, 2× oversampled, and a Tone low-pass on the saturated signal.
// Spec: ps-fe/planning/audio-modules/audio-effects/saturator/SPEC.md
//
// Neutral: Drive 0 dB (the default) or Dry/wet 0 %, at trim 0 dB, is the input, bit-exact, whatever
// the rest says: the module loads as a bypass. Smoothing lives here, never in the host
// (MDS §4). No transcendental call per sample (ps_mixbus.lib).
declare name "saturator";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");

// Character is live: all three curves run and a 5 ms glide picks one (MDS §6.1; a three-option
// switch, so never mapped, as the Bitcrusher's mode).
character  = hslider("character", 1, 0, 2, 1);            // 0 Soft · 1 Warm · 2 Tube
wSoft      = psmb.glide(character == 0);
wWarm      = psmb.glide(character == 1);
wTube      = psmb.glide(character == 2);

// dB values are smoothed in dB and turned into gains per sample by psmb.db2lin (no call). psmb's
// smoothers start at their target, so a fresh unit starts at its values instead of fading in.
driveDb    = hslider("drive", 0, 0, 40, 0.5);
drive      = driveDb : psmb.smoo : psmb.db2lin;
// Drive 0 dB is off: the saturated signal glides out (5 ms, snapped), and the wet is the input, bit
// for bit, whatever Character and Tone say (as the Bitcrusher's stage turns off at neutral).
engaged    = psmb.glide(driveDb > 0);
// Level compensation per curve, dB at Drive 0, 5, … 40 dB: the wet's RMS held at the dry's on pink
// noise at −18 dBFS RMS (a 1 kHz sine at −12 dBFS then stays within 2.5 dB). Measured offline
// (spec §4); tests/audio/modules/saturator.test.ts holds the sweep to it.
COMP_SOFT  = (0.22, -4.49, -8.57, -11.31, -12.74, -13.42, -13.72, -13.85, -13.93);
COMP_WARM  = (0.22, -4.52, -8.83, -12.33, -14.73, -16.14, -16.86, -17.20, -17.37);
COMP_TUBE  = (0.74, -4.08, -8.56, -12.29, -14.89, -16.41, -17.18, -17.54, -17.72);
comp(table) = psmb.compDb(table, driveDb) : psmb.smoo : psmb.db2lin;

// Tone, smoothed in octaves above 1 Hz so a sweep moves evenly. psmb.smoo starts at the value, so a
// fresh unit isn't low-passed at 1 Hz while a smoother rises.
toneOct    = hslider("tone", 8000, 500, 20000, 1) : log : /(log(2)) : psmb.smoo;
mix        = psmb.smooth(0.001, hslider("mix", 100, 0, 100, 0.01) / 100);
trim       = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

// The shaper's input is held inside ±20 (tanh is 1.0 there in float32).
wet(x) = x * drive : max(-20) : min(20)
  : psmb.saturate(wSoft, wWarm, wTube, comp(COMP_SOFT), comp(COMP_WARM), comp(COMP_TUBE))
  : psmb.toneLp(toneOct);

// x + (wet − x)·mix: exactly x at 0 % (see bitcrusher.dsp), and at Drive 0 dB, where the wet is x.
// L and R are shaped independently.
chan(x) = x + (wet(x) - x) * engaged * mix : *(trim);

process = chan, chan;
