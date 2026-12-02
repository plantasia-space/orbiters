// One Flanger: the Flanger's core on one bipolar knob. Turned right, the Jet: a slow sweep that rings
// more as it grows (positive feedback). Turned left, the Hollow: a quicker, shallower sweep on a
// shorter comb with negative feedback. The bass under 120 Hz stays out of it and the level stays
// where it was. On a Moon the engine sets `wetOnly` (a context control, not a parameter) and it
// returns the flange alone.
// Spec: ps-fe/planning/audio-modules/audio-effects/one/flanger/SPEC.md
//
// Neutral: Amount 0 is the input, bit for bit (the wet's level snaps to 0), on a Moon too: the dry
// leaves over Amount's first 5 %, not at the switch. Every inside value comes from the unsmoothed Amount (per block: its pow runs
// once a block), then is smoothed. Both sides are the same graph: the cost doesn't depend on the sign.
declare name "oneFlanger";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psmd = library("ps_moddelay.lib");
syn = library("ps_synth.lib");

amount = hslider("amount", 0, -100, 100, 0.01) / 100;
a = abs(amount);
neg = amount < 0;
// Set by the engine from where the slot sits (1 on a Moon), never by the player.
wetOnly = psmb.glide(checkbox("wetOnly"));

// What Amount moves (SPEC §3), per side: Jet (right) or Hollow (left).
side(jet, hollow) = select2(neg, jet, hollow);
m     = psmb.smooth(0.0001, pow(a, 0.7));                            // the wet's level, 0 at Amount 0
rate  = side(0.1 + 0.1 * a, 0.4 + 0.4 * a);                          // Hz: one sweep in 10 → 5 s, 2.5 → 1.25 s (glideHz glides it)
depth = side(0.3 + 0.5 * a, 0.2 + 0.3 * a) : psmb.smoo;              // ±2·depth octaves
time  = side(1.5, 0.6) : psmb.smoo;                                  // ms
fbRaw = side(0.2 + 0.5 * a, 0 - (0.2 + 0.5 * a));
fb    = fbRaw : psmb.smoo;
comp  = psmd.comp(0.7, 0.25, fbRaw) : psmb.smoo;                    // the level law its k was measured on
// The level law's wet gain: the Hollow's negative comb holds its level less well, so it gets less.
k     = side(1.1, 0.7) : psmb.smoo;
C     = 0.3;

ms = ma.SR / 1000;
// The sweep, the no-jump way (ps_synth.lib `glideHz`: free, its speed glided, never jumped): its phase, and
// its sine for each side (the right a quarter-turn on). On wires: a name used thrice is three copies
// for the compiler.
sweep = syn.glideHz(rate) : _, ! <: _, syn.sineLin, (+(0.25) : syn.sineLin);
d(s) = time * ms * psmb.pow2(2 * depth * s);

// Insert: x + m·(k·wet − 0.3·hp(x)), the flange of what's above 120 Hz, so the bass passes untouched.
// On a Moon, once the flanger is in (ret reaches 1 at Amount 5 %): m·k·wet of the whole band (a
// return's bass split would double the dry), no dry. At 0 it is the insert's bypass.
ret = wetOnly * min(1, m / 0.12);
hp(x) = psmd.split(120, 1 - ret, x);
wet(x, s) = psmd.flange(d(s), fb, comp, hp(x));
out(x, w) = x * (1 - ret) + m * (k * w - C * hp(x) * (1 - ret));

// The wet's level as it leaves (the tendrils' tips, the ladder), 0 at Amount 0, and the sweep's
// phase (the bell's pulse).
level(wl, wr) = psmb.meter(m * k * wl, m * k * wr) : hbargraph("level", 0, 1);
lfo = hbargraph("lfo", 0, 1);

// The right side's sweep a quarter-turn on: it moves across the image and folds to mono cleanly.
process(l, r) = (l, r, sweep) : \(l, r, ph, sl, sr).(attach(attach(out(l, wl), ph : lfo), level(wl, wr)), out(r, wr)
with {
  wl = wet(l, sl);
  wr = wet(r, sr);
});
