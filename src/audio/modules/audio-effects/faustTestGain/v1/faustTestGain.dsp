// The throwaway host proof. Deliberately the smallest DSP that still
// exercises everything the host has to get right: a stereo insert, one
// automatable control, and in-source smoothing.
//
// Smoothing lives HERE, never in the host. `si.smoo` is inherited by both
// compilation products (per-module unit for the edit runtime, `component()`-
// composed voice unit for the play runtime), so the two cannot drift. A host
// implementation would be per-runtime code and would.
declare name "faustTestGain";
declare author "Plantasia Space";
declare version "1.0.0";

import("stdfaust.lib");

gain = hslider("gain", 1.0, 0.0, 2.0, 0.001) : si.smoo;

process = *(gain), *(gain);
