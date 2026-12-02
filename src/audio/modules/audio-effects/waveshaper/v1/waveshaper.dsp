// Waveshaper (Chebyshev): adds chosen harmonics, the 2nd to the 8th. The sound's analytic pair (a
// Hilbert pair) gives its envelope and the cosine of its phase, u = Re z / |z|; a weighted sum of
// Chebyshev polynomials of u, T_n(cos φ) = cos nφ, draws exactly the harmonics asked for, and the
// envelope brings them back to the sound's level: the same harmonics on a quiet note as on a loud
// one, on an onset as on a decay, with no DC and |u| ≤ 1 by construction (no clipping).
// Spec: ps-fe/planning/audio-modules/audio-effects/waveshaper/SPEC.md
//
// Neutral: Amount 0 % (the default) or Dry/wet 0 %, at Trim 0 dB, is the input, bit-exact, at any
// Height and Even/odd: the module loads as a bypass, on a Moon too. There (wetOnly) the input
// leaves as the harmonics come in (over the first 5 % of Amount × Dry/wet) and the return then
// carries the harmonics alone. The weights, the smoothing poles and the low-pass's coefficients run
// per block; nothing per sample calls exp, log, pow, tan or sin (sqrt is a wasm instruction).
// Smoothing lives here, never in the host (MDS §4).
declare name "waveshaper";
declare author "Plantasia Space";
declare version "1.0.1";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psan = library("ps_analytic.lib");

// Amount snaps onto its target, so 0 % is exactly 0 and the sum is x bit for bit.
amount  = psmb.smooth(0.0001, hslider("amount", 0, 0, 100, 0.01) / 100);
r       = hslider("height", 50, 0, 100, 0.01) / 100;
e       = hslider("evenOdd", 0, -100, 100, 0.01) / 100;
// Set by the engine from where the slot sits (1 on a Moon), never by the player: a Moon's return
// carries the harmonics alone once there are any, the World side already has the dry.
wetOnly = psmb.glide(checkbox("wetOnly"));
// Dry/wet, snapped: at 100 % (the default) exactly 1.
mix     = psmb.smooth(0.001, hslider("mix", 100, 0, 100, 0.01) / 100);
trim    = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

//---------------------------------- the weights (SPEC §3.1) ----------------------------------
// Evens 2, 4, 6, 8 weigh (1, r, r², r³)·(1 + e), odds 3, 5, 7 weigh (1, r, r²)·(1 − e), all seven
// scaled together to sum to 1: at Height 100 %, Even/odd 0 the seven are equal, at Height 0 an
// equal 2nd and 3rd. Per block from the unsmoothed knobs; each weight then smoothed.
ev = 1 + e;
od = 1 - e;
r2 = r * r;
r3 = r2 * r;
total = max(0.000001, ev * (1 + r + r2 + r3) + od * (1 + r + r2));
w(k) = k / total : psmb.smoo;
w2 = w(ev);
w3 = w(od);
w4 = w(r * ev);
w5 = w(r * od);
w6 = w(r2 * ev);
w7 = w(r2 * od);
w8 = w(r3 * ev);

//---------------------------------- the harmonics (SPEC §3.2–§3.4) ---------------------------
// The curve reads the pair through a 4-pole 8 kHz low-pass (on I and Q alike, so they stay 90°
// apart; a constant cutoff, so its tan runs once). env = max(|z|, |z8|), instant attack and a 2 ms
// release, so it always bounds |Re z8| (|u| ≤ 1) and moves slower than a many-partial sound's
// beating envelope. A tone the low-pass cuts reaches the curve as a scaled cosine, u = a·cos φ: its
// high harmonics fall as aⁿ and make little to alias. The curve is centred on what the low-pass
// took, a2 = |z8|² / |z|², so that scaled cosine leaves no slow part (no thump on a high note's
// onset, no dip in its fundamental); under 8 kHz a2 is 1 and the curve is the plain sum. Squares are a·max(a, −1e9): FAUST would turn a·a into a pow call. Under −120 dBFS
// the harmonics are 0, and the divisions are guarded: a 0/0 in silence would stick in the DC
// blocker as NaN. 2× oversampled (the Saturator's half-bands); the DC blocker takes only what a mix
// leaves (a tone makes none).
sq(a) = a * max(a, -1000000000);
lp8k = fi.lowpass(4, 8000);
harm(x) = select2(env > 0.000001, 0, il / max(env, 0.000001)
          : psmb.os2(psan.chebyshevCentred(w2, w3, w4, w5, w6, w7, w8, a2)) : *(env))
        : fi.dcblockerat(5)
with {
  i = x : psan.hilbertI;
  q = x : psan.hilbertQ;
  il = i : lp8k;
  ql = q : lp8k;
  z = sq(i) + sq(q);
  z8 = sq(il) + sq(ql);
  env = max(sqrt(z), sqrt(z8)) : psmb.follow(0, ba.tau2pole(0.002));
  a2 = z8 / max(z, 0.000000000001) : min(1);
};

// Each side its own envelope and phase (stereo unlinked). The wet is x + amount·harm, so the
// standard x + (wet − x)·mix is x + mix·amount·harm. On a Moon the input leaves in proportion to
// how far the harmonics are in (ret reaches 1 at Amount × Dry/wet 5 %), so a neutral setting is a
// bypass there too, never a cut: a unit behind this one in the Moon's chain still hears the sound.
// Amount 0 or Dry/wet 0 %: x·1 + 0·harm = x, on the World and on a Moon.
ret = wetOnly * min(1, 20 * mix * amount);
side(x) = (x * (1 - ret) + mix * amount * harm(x)) * trim;

// The input's level and the unit's clock ride on the output, for the screen: the traps breathe
// with the level, the flies run on the clock, only while sound plays.
level(a, b) = psmb.meter(a, b) : hbargraph("level", 0, 1);
process(inL, inR) = attach(attach(side(inL), level(inL, inR)), psmb.clock), side(inR);
