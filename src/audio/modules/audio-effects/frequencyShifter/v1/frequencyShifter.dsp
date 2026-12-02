// Frequency shifter: single sideband. Each side's analytic signal (a Hilbert pair of all-pass chains)
// is turned by an oscillator, so every frequency moves by the same number of Hz and harmonics stop
// lining up. Spread shifts the left side up and the right down by half of it; a low cut keeps the
// bass out (dry, in tune); the Spiral feeds the output back through a delay, so each repeat is
// shifted again, at a level that holds (√(1 − g²)).
// Spec: ps-fe/planning/audio-modules/audio-effects/frequencyShifter/SPEC.md
//
// Neutral: Dry/wet 0 % (the default) at Trim 0 dB is the input, bit-exact: the module loads as a
// bypass. Low cut at 20 Hz is crossfaded out. Every curve (the level law, the time's halving, the
// filters' coefficients) runs per block from the unsmoothed controls; only the results are smoothed.
// Smoothing lives here, never in the host (MDS §4). No transcendental call per sample.
declare name "frequencyShifter";
declare author "Plantasia Space";
declare version "1.0.1";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psan = library("ps_analytic.lib");
psmd = library("ps_moddelay.lib");
psdl = library("ps_delay.lib");
tm = library("ps_time.lib");

shiftHz  = hslider("shift", 50, -5000, 5000, 0.01);
spreadHz = hslider("spread", 0, 0, 1000, 0.01);
lowCutHz = hslider("lowCut", 20, 20, 1000, 1);
sync     = hslider("sync", 0, 0, 1, 1);                   // 0 Off (ms) · 1 On (the tempo)
rate     = nentry("rate", 5, 0, 11, 1);                   // RATES (arp.ts): 1/2 … 1/32T, 5 = 1/8
timeMs   = hslider("timeMs", 120, 1, 1000, 1);
fbRaw    = hslider("feedback", 0, 0, 95, 0.01) / 100;
mix      = psmb.smooth(0.001, hslider("mix", 0, 0, 100, 0.01) / 100);
// Set by the engine from where the slot sits (1 on a Moon), never by the player: a Moon's return must
// not carry the band under Low cut, the World side already does. That band leaves once the shifter
// is in: at Dry/wet 0 % the unit is a bypass on a Moon too, never a cut. A glided switch, not a ramp:
// the band above the cut is turned in phase around it, so a held blend of the two would notch there.
wetOnly  = psmb.glide(checkbox("wetOnly"));
ret      = wetOnly * psmb.glide(mix > 0);
trim     = psmb.smooth(0.001, hslider("trim", 0, -24, 12, 0.01)) : psmb.db2lin;

//---------------------------------- the Hilbert pair --------------------------------------
// psan.hilbertI / psan.hilbertQ: two chains of six all-pass sections in z², the Q chain one sample
// later, 90° apart within 0.118° from 0.0002·SR to 0.4998·SR, so the unwanted sideband sits ≈ −60 dB
// from 20 Hz at 44.1 … 96 kHz (SPEC §3.1, bench/hilbert-design.mjs `6 0.0002`).
hI = psan.hilbertI;
hQ = psan.hilbertQ;

//---------------------------------- the oscillators ---------------------------------------
// One Shift phasor p and one Spread phasor q: the left turns by p + q, the right by p − q. The rates
// glide in Hz, so a sweep through 0 bends the frequency and the phase never jumps. The two-part
// phasor keeps a 0.01 Hz shift's speed, and runs backwards for a downshift. q is pulled back to 0
// (τ 0.25 s) while Spread is 0, so Spread back at 0 means L == R again (SPEC §3.3).
p = psmd.phasor((shiftHz : psmb.smoo) / ma.SR);
q = psmd.locked((spreadHz * 0.5 : psmb.smoo) / ma.SR, 0, (spreadHz < 0.005) / (0.25 * ma.SR));

// One sideband at phase ph: I·cos − Q·sin, a positive phase speed moves up.
ssb(ph, x) = (x : hI) * psmd.sineLin(ph + 0.25) - (x : hQ) * psmd.sineLin(ph);

//---------------------------------- the Spiral --------------------------------------------
// Its own line, 2^18 floats per side (2 MiB a unit): the 1 s window holds at every rate to 192 kHz.
NL = 262144;
window = min(NL - 4, ma.SR);
rateN = ba.selectn(12, rate, 2, 3, 1, 3, 2, 1, 3, 1, 1, 1, 1, 1);
rateD = ba.selectn(12, rate, 1, 2, 1, 4, 3, 2, 8, 3, 4, 6, 8, 12);
// The time as the Delay's: from the unsmoothed controls at block rate (Sync is not glided), halved
// until it fits, then the tape glide, so a Time change bends the repeats instead of clicking.
d = select2(sync, timeMs * ma.SR / 1000, tm.samples(rateN, rateD)) : psdl.targetIn(window) : psdl.tapeIn(NL);
fb = psmb.smooth(0.0001, fbRaw);
// The level law: repeats land on new frequencies and add as powers, toward 1 / (1 − g²); the loop's
// input is scaled by √(1 − g²), its sqrt per block (SPEC §3.4). Exactly 1 at Feedback 0.
k = psmb.smooth(0.0001, sqrt(1 - fbRaw * fbRaw));
// Outside the pair's band (under ~5 Hz, near SR/2) I and Q fall in phase and the gain reaches √2: in
// a loop at 0.95 it would grow. The 10 Hz cut sits forward, before the shifter (it also keeps a DC
// offset from becoming a tone at the shift frequency); the top is cut on the way back only, a 2-pole
// low-pass at 0.45·SR (its zero on SR/2), so the first pass stays flat. The guard is for faults only.
band = fi.highpass(2, 10);
back = de.fdelay3(NL, d - 1) : fi.lowpass(2, 0.45 * ma.SR) : *(fb);

// One side: the input, its phase, the output. The shifter reads the band above Low cut (s); the mix
// subtracts s itself, so below the cut the sound passes dry and the sub-10 Hz part of s is dropped at
// Dry/wet 100 %, not leaked unshifted. On a Moon the band under Low cut stays out once the shifter
// is in (ret).
side(ph, x) = x - (x - s) * ret + (wet - s) * mix
with {
  s = psmd.split(lowCutHz, psmb.glide(lowCutHz > 20), x);
  wet = s * k : (+ : psdl.guard : band : ssb(ph)) ~ back;
};

// The unit's clock rides on the output, for the screen's motion.
process(l, r) = attach(side(p + q, l) * trim, psmb.clock), side(p - q, r) * trim;
