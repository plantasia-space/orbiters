// Utility: a stereo channel's housekeeping in one insert, plain arithmetic on the two channels plus two
// fixed filters (DC, Bass mono). Mode Stereo: Ø L · Ø R · Channel (Stereo · Left · Right · Swap) · Mono ·
// Width (0 … 200 %, no level hold) · Balance. Mode Mid/Side: Mid and Side levels, Solo M · Solo S. Both:
// Bass mono (the Stereo widener's phase-matched crossover, `psch.bassMono`) and its Audition, Gain,
// Mute, DC. No Dry/wet: Gain, Balance and Mute are its output.
// Spec: ps-fe/planning/audio-modules/audio-effects/utility/SPEC.md (v1.2)
//
// One mid/side path serves both modes: in Mid/Side, Ø and Channel step aside (their weights glide to
// the plain pair) and the mid and side gains crossfade from Width's to the levels, so the mode switch is
// a 5 ms crossfade like every switch. Neutral (the defaults: Stereo, Width 100 %, Mono and Bass mono
// off) is the input bit for bit: the mid/side path fades out (5 ms, snapped) since m + s is not l in
// float. Enums are never glided as numbers: each option has its own weight. The cut's tan runs per
// block; nothing per sample calls a transcendental.
declare name "utility";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");
psmb = library("ps_mixbus.lib");
psch = library("ps_chorus.lib");

modeC    = hslider("mode", 0, 0, 1, 1);                   // 0 Stereo · 1 Mid/Side
invLC    = hslider("invertL", 0, 0, 1, 1);
invRC    = hslider("invertR", 0, 0, 1, 1);
channelC = hslider("channel", 0, 0, 3, 1);                // 0 Stereo · 1 Left · 2 Right · 3 Swap
monoC    = hslider("mono", 0, 0, 1, 1);
widthC   = hslider("width", 100, 0, 200, 0.01);
midC     = hslider("midLevel", 0, -60, 6, 0.01);
sideC    = hslider("sideLevel", 0, -60, 12, 0.01);
soloMC   = hslider("soloMid", 0, 0, 1, 1);                // monitor: set by the Studio, never stored
soloSC   = hslider("soloSide", 0, 0, 1, 1);               // monitor
bassOnC  = hslider("bassOn", 0, 0, 1, 1);
bassC    = hslider("bassMono", 120, 50, 500, 1);
audC     = hslider("bassAudition", 0, 0, 1, 1);           // monitor
balC     = hslider("balance", 0, -50, 50, 0.01);
gainC    = hslider("gain", 0, -60, 24, 0.01);
muteC    = hslider("mute", 0, 0, 1, 1);
dcC      = hslider("dc", 0, 0, 1, 1);

//---------------------------------- what applies ------------------------------------------
// As the panel hides them (SPEC v1.2): Ø, Channel, Mono, Width and Balance are Stereo's; the levels and
// the solos Mid/Side's. Mono only with Channel Stereo or Swap; Bass mono only where it shows (Mid/Side,
// or Stereo with two channels and Mono off); Audition only with Bass mono on.
st      = modeC < 0.5;
twoCh   = (channelC < 0.5) | (channelC > 2.5);
monoOn  = st & twoCh & (monoC > 0.5);
bassAct = (bassOnC > 0.5) & ((1 - st) | (twoCh & (1 - monoOn)));
audAct  = bassAct & (audC > 0.5);
soloM   = (1 - st) & (soloMC > 0.5) & (soloSC < 0.5);
soloS   = (1 - st) & (soloSC > 0.5) & (soloMC < 0.5);

wSt  = psmb.glide(st);                                    // the mode's weight
wMs  = 1 - wSt;
// Ø per side, gliding through 0; in Mid/Side, none.
fL   = psmb.glide(1 - 2 * (st & (invLC > 0.5)));
fR   = psmb.glide(1 - 2 * (st & (invRC > 0.5)));
// Channel, one weight per option (Stereo → Right never passes through Left); in Mid/Side, Stereo.
cSt  = psmb.glide((1 - st) | (channelC < 0.5));
cL   = psmb.glide(st & (channelC > 0.5) & (channelC < 1.5));
cR   = psmb.glide(st & (channelC > 1.5) & (channelC < 2.5));
cSw  = psmb.glide(st & (channelC > 2.5));
width = psmb.smooth(0.0001, widthC / 100);
mono  = psmb.glide(monoOn);
// A level in dB, −60 silent (its own 5 ms glide to 0).
lvl(db) = (psmb.smooth(0.001, db) : psmb.db2lin) * psmb.glide(db > -59.95);
midG  = lvl(midC) * (1 - psmb.glide(soloS));
sideG = lvl(sideC) * (1 - psmb.glide(soloM));
bassOn = psmb.glide(bassAct);
aud    = psmb.glide(audAct);
bassG  = psch.bassG(bassC);
// Balance (SPEC §3.5): linear, the far side down, silent at ±50; Stereo only.
bal   = psmb.smooth(0.0001, balC / 50) * wSt;
balL  = min(1, 1 - bal);
balR  = min(1, 1 + bal);
gain  = (psmb.smooth(0.001, gainC) : psmb.db2lin) * psmb.glide(gainC > -59.95);
mute  = psmb.glide(muteC < 0.5);
dcOn  = psmb.glide(dcC > 0.5);

// The mid/side path at all (from the smoothed Width, so a jump back to 100 % glides there first).
on = psmb.glide((1 - st) | (width != 1) | monoOn | bassAct);

//---------------------------------- the readings -------------------------------------------
// As the Stereo widener's: peak followers (10 ms up, 150 ms down) in twentieths. `image` the output's
// mid · 32 + side (the screen's correlation), `level` its left · 32 + right (the Out meters).
fol(x) = abs(x) : psmb.follow(psmb.METER_UP, psmb.METER_DOWN) : min(1) : *(20) : rint;

//---------------------------------- out ----------------------------------------------------
// x + (y − x)·k: exactly x at k = 0, exactly y at k = 1.
chan(x, y) = select2(on == 1, x + (y - x) * on, y);
dc(x) = x + ((x : fi.dcblockerat(5)) - x) * dcOn;

process(inL, inR) = attach(attach(oL, fol((oL + oR) * 0.5) * 32 + fol((oL - oR) * 0.5) : hbargraph("image", 0, 1024)),
                           fol(oL) * 32 + fol(oR) : hbargraph("level", 0, 1024)), oR
with {
  l0 = dc(inL);
  r0 = dc(inR);
  lp = l0 * fL;
  rp = r0 * fR;
  l1 = lp * (cSt + cL) + rp * (cR + cSw);
  r1 = rp * (cSt + cR) + lp * (cL + cSw);
  m  = (l1 + r1) * 0.5;
  s  = (l1 - r1) * 0.5;
  mb = (m, s) : psch.bassMono(bassG, bassOn) : _, !;
  sb = (m, s) : psch.bassMono(bassG, bassOn) : !, _;
  // Stereo: the side × Width, 0 with Mono. Mid/Side: each × its level, the other out under a solo.
  mg = mb * (wSt + wMs * midG);
  sg = sb * (wSt * width * (1 - mono) + wMs * sideG);
  // Audition: L = R = the crossover's low band of the mid (before the Mid level), at the output's level.
  ma2 = mg + (psch.bassLo(bassG, m) - mg) * aud;
  sa  = sg * (1 - aud);
  oL = chan(l1, ma2 + sa) * balL * gain * mute;
  oR = chan(r1, ma2 - sa) * balR * gain * mute;
};
