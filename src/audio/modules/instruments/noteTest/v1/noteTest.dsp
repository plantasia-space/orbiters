// The test instrument: the smallest `plays: 'notes'` instrument that proves one note path end to
// end. A saw per note voice. Only a development build offers it (devNoteModules.ts, ?noteModules=1).
//
// Our polyphony lives in the DSP, not in FAUST's `nvoices`: N note voices, `par(i, N, voice)`, each
// fed by one lane of FAUST's names — `gate`, `key`, `vel` (ps_notes.lib). The allocator decides which lane a note
// gets (and which to steal); the DSP only plays lanes. That leaves room for MIDI effects as FAUST
// on the lanes before the voices, which FAUST's own poly mode has no stage for.
//
// No `[midi:…]` metadata: notes arrive through our note port, never bound straight into the DSP,
// which would bypass the mappings, the axes and the room.
//
// The lane contract the allocator writes (src/audio/notes/noteVoices.ts):
// - a note-on sets `key` and `vel`, then raises `gate`;
// - a note-off lowers `gate`: the envelope runs its release, the lane stays busy until it ends;
// - a steal sets `vel` to 0 first (the note voice fades in ≈ 5 ms, never a hard cut), then the
//   note-on above follows. `gain` is smoothed for that reason, and `key` jumps on a rising gate
//   (`nt.glide`), so a reused note voice never sweeps;
// - mono: lane 0 only. A new note moves `key` (with legato `gate` stays up, and the key glides),
//   and its off moves it back to the newest note still held.
//
// Mono and Legato are the allocator's (no control here); the DSP's half of the kit is `nt.glide`
// and `nt.velocity` (ps_notes.lib). The mod wheel is the engine's (`ps_notes:mod`): here, vibrato.
declare name "noteTest";
declare author "Plantasia Space";
declare version "1.1.0";

import("stdfaust.lib");
nt = library("ps_notes.lib");
syn = library("ps_synth.lib");

// Polyphony: structural (a rebuild, never axis-mappable). 1 … 16, default 8. Standalone it plays
// this many; composed, the voice gives `play` the lanes that reach it (ps_notes.lib).
N = 8;

// Per dimension, not per note: in semitones.
bend = hslider("bend[ps_notes:bend]", 0, -48, 48, 0.001);
// The mod wheel, 0 … 1.
mod = hslider("mod[ps_notes:mod]", 0, 0, 1, 0.001) : si.smoo;

attack  = hslider("attack", 5, 1, 5000, 1) / 1000;
decay   = hslider("decay", 100, 1, 5000, 1) / 1000;
sustain = hslider("sustain", 70, 0, 100, 0.1) / 100;
release = hslider("release", 200, 1, 10000, 1) / 1000;
velocity = hslider("velocity", 100, 0, 100, 1);
glide   = hslider("glide", 0, 0, 2000, 1) / 1000;
level   = hslider("level", 0, -60, 6, 0.1) : ba.db2linear : si.smoo;

// Vibrato: one LFO for every note voice, as deep as the mod wheel (half a semitone at full).
vibrato = syn.lfo(0, 5.5, 1, 1, 0, 0, 0) * mod * 0.5;

voice(g, k, v) = os.sawtooth(freq) * en.adsr(attack, decay, sustain, release, g) * gain
with {
  // The key, glided and with the vibrato, from the table; the bend as a ratio: no `pow` per sample.
  freq = nt.hzf(nt.glide(glide, g, k) + vibrato) * (pow(2, bend / 12) : si.polySmooth(g, 0.999, 32));
  // ≈ 1 ms: short enough to be the steal fade, long enough to never click.
  gain = nt.velocity(velocity, v) : si.smooth(ba.tau2pole(0.001));
};

// n lanes in, one note voice each. One stereo stream after the voices: the audio effects run once
// per dimension, not per note. Each note voice has the same fixed headroom, whatever n is: a lone
// note is as loud with polyphony 4 as with 16, or with a chord effect in front.
HEADROOM = 1 / sqrt(8);
play(n) = par(i, n, voice) :> *(level * HEADROOM) <: _, _;

process = nt.entry(N) : play(N);
