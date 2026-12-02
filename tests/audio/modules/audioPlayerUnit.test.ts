// @vitest-environment node
// The audio player's unit: one writer of its track's rate, speed as a DJ fader under warp, the
// pitch rules of Tape and Stretch, and what each backend can't play.
import { describe, it, expect } from 'vitest';
import { createAudioPlayerUnit, engineSemitones, snapSpeed } from '../../../src/audio/modules/instruments/audioPlayer/v1/unit';
import { requirement, sinkLocks } from '../../../src/audio/modules/instruments/audioPlayer/v1/host';
import { fakePorts as ports } from './instrumentPorts';

describe('the audio player unit', () => {
  it('builds from stored values as a restore: it plays them and proposes no tempo', () => {
    const { p, log, last, moveTransport } = ports();
    moveTransport({ following: true, followRatio: 1, tempo: 120 });
    const unit = createAudioPlayerUnit(p, { speed: 150 });
    expect(log.proposed).toEqual([]);
    // Following, the transport carries the tempo: restored off 100 %, the player stays on the grid.
    expect(last(log.rate)).toBeCloseTo(1);
    expect(log.routed).toEqual([unit.output]);
  });

  it('restores into the tempo it finds: the next move goes on from there, however the transport moved since', () => {
    const { p, log, last, moveTransport } = ports();
    moveTransport({ following: true, followRatio: 1, tempo: 120 });
    const unit = createAudioPlayerUnit(p, { speed: 150 });
    moveTransport({ driftTrim: 0.001 }); // any notice of the same tempo
    unit.setParam('speed', 151);
    // The fader already sits in 120 at 150 %: a 1 % nudge, not 120 × 151 %.
    expect(log.proposed[0]).toBeCloseTo(120 * 151 / 150, 5);
    expect(last(log.rate)).toBeCloseTo((120.8 / 120) * 1.001, 5);
  });

  it('a Stretch or Quantize switch proposes a tempo only when it changes the speed as it plays', () => {
    const { p, log, moveTransport } = ports();
    moveTransport({ following: true, followRatio: 1, tempo: 120 });
    const unit = createAudioPlayerUnit(p, { speed: 152 });
    unit.setParam('quantize', 'on'); // Stretch: only the pitch rounds
    unit.setParam('stretch', 'tape'); // Tape with Quantize: 152 % snaps to 149.83 %
    expect(log.proposed).toHaveLength(1);
    expect(log.proposed[0]).toBeCloseTo((120 / 1.52) * 1.4983, 2); // from where it sits, no jump
  });

  it('re-anchors on a slow sweep by someone else, never taking it for its own', () => {
    const { p, log, moveTransport } = ports();
    moveTransport({ following: true, followRatio: 1, tempo: 120 });
    const unit = createAudioPlayerUnit(p, { speed: 150 });
    for (let tempo = 120.1; tempo <= 140; tempo += 0.1) moveTransport({ tempo });
    unit.setParam('speed', 151);
    expect(log.proposed[0]).toBeCloseTo(140 * 151 / 150, 0);
  });

  it('comes back to the same tempo however often its axis wiggles: its own proposals never re-anchor it', () => {
    const { p, moveTransport } = ports();
    moveTransport({ following: true, followRatio: 1, tempo: 120 });
    const unit = createAudioPlayerUnit(p, {});
    const wiggle = [102, 104, 106, 108, 110, 108, 106, 104, 102, 100, 98, 96, 98, 100];
    const back: number[] = [];
    for (let lap = 0; lap < 15; lap += 1) {
      for (const speed of wiggle) unit.setParam('speed', speed);
      back.push(p.transport.snapshot().tempo ?? 0);
    }
    back.forEach((tempo) => expect(tempo).toBeCloseTo(120, 6));
  });

  it('a restore that leaves the speed alone keeps the anchor and what the range refused', () => {
    const { p, log, last, moveTransport } = ports();
    moveTransport({ following: true, followRatio: 1, tempo: 120 });
    const unit = createAudioPlayerUnit(p, {});
    unit.setParam('speed', 400);
    unit.restore({ speed: 400, level: -3 });
    expect(last(log.rate)).toBeCloseTo((300 / 120) * (480 / 300));
    unit.setParam('speed', 100);
    expect(last(log.proposed)).toBeCloseTo(120);
  });

  it('a pinned speed plays, so a stored 0 never silences it', () => {
    const { p, log, last } = ports({ backend: 'stream', pinned: true });
    createAudioPlayerUnit(p, { speed: 0 });
    expect(last(log.gain)).toBe(1);
  });

  it('keeps what the range refused across transport notices', () => {
    const { p, log, last, moveTransport } = ports();
    moveTransport({ following: true, followRatio: 1, tempo: 120 });
    const unit = createAudioPlayerUnit(p, {});
    unit.setParam('speed', 400);
    moveTransport({ driftTrim: 0.001 }); // the drift sampler, the grid: the same tempo
    expect(last(log.rate)).toBeCloseTo((300 / 120) * (480 / 300) * 1.001);
  });

  it('alone, the fader is the rate; a replayed value is no gesture', () => {
    const { p, log, last } = ports();
    const unit = createAudioPlayerUnit(p, {});
    expect(last(log.rate)).toBe(1);
    unit.setParam('speed', 150);
    expect(last(log.rate)).toBeCloseTo(1.5);
    const writes = log.rate.length;
    unit.setParam('speed', 150);
    expect(log.rate).toHaveLength(writes);
    expect(log.proposed).toEqual([]);
  });

  it('under warp, speed proposes the tempo from its anchor and plays only what the range refused', () => {
    const { p, log, last, moveTransport } = ports();
    moveTransport({ following: true, followRatio: 1, tempo: 120 });
    const unit = createAudioPlayerUnit(p, {});
    unit.setParam('speed', 125);
    expect(log.proposed).toEqual([150]);
    expect(last(log.rate)).toBeCloseTo(150 / 120); // the grid moved; nothing refused
    unit.setParam('speed', 400);
    expect(last(log.proposed)).toBe(480);
    // The range held 300: the player plays the rest, 480 / 300, on top of the new grid.
    expect(last(log.rate)).toBeCloseTo((300 / 120) * (480 / 300));
  });

  it('knows its own proposal when the shared tempo stores it slightly off, and never compounds it', () => {
    const { p, log, moveTransport } = ports();
    moveTransport({ following: true, followRatio: 1, tempo: 120.5 });
    const unit = createAudioPlayerUnit(p, {});
    unit.setParam('speed', 150);
    moveTransport({ tempo: 180.765, followRatio: 180.765 / 120 }); // stored as the shared tempo keeps it
    unit.setParam('speed', 200);
    expect(log.proposed[1]).toBeCloseTo(241, 5); // 120.5 × 200 %, not 180.765 × 200 %
  });

  it('a tempo someone else set holds the fader where it sits: the next move goes on from it', () => {
    const { p, log, moveTransport } = ports();
    moveTransport({ following: true, followRatio: 1, tempo: 120 });
    const unit = createAudioPlayerUnit(p, {});
    unit.setParam('speed', 125);
    moveTransport({ tempo: 100, followRatio: 100 / 120 }); // another voice, the BPM field
    unit.setParam('speed', 150);
    expect(log.proposed).toEqual([150, 120]); // 100 × 150 / 125, not 100 × 150 %
  });

  it('stops at 0 without proposing, and reads backwards below it with no drift trim', () => {
    const { p, log, last, moveTransport } = ports();
    moveTransport({ driftTrim: 0.002 });
    const unit = createAudioPlayerUnit(p, {});
    expect(last(log.rate)).toBeCloseTo(1.002);
    unit.setParam('speed', 0);
    expect(last(log.rate)).toBe(0);
    unit.setParam('speed', -50);
    expect(last(log.reverse)).toBe(true);
    expect(last(log.rate)).toBeCloseTo(0.5);
  });

  it('Speed 0 is silent on every backend, since a stream or a buffer only crawls at its rate floor', () => {
    for (const backend of ['stream', 'buffer', 'stretch'] as const) {
      const { p, log, last } = ports({ backend });
      const unit = createAudioPlayerUnit(p, {});
      unit.setParam('speed', 0);
      expect(last(log.gain)).toBe(0);
      unit.setParam('speed', 50);
      expect(last(log.gain)).toBe(1);
    }
  });

  it('restores stored values into a running unit without proposing a tempo', () => {
    const { p, log, last, moveTransport } = ports();
    moveTransport({ following: true, followRatio: 1, tempo: 120 });
    const unit = createAudioPlayerUnit(p, {});
    unit.restore({ speed: 150, stretch: 'tape' });
    expect(log.proposed).toEqual([]);
    expect(last(log.rate)).toBeCloseTo(1); // on the grid: the fader sits in the tempo
    expect(last(log.semitones)).toBeCloseTo(12 * Math.log2(1.5));
    unit.setParam('speed', 100);
    expect(log.proposed).toEqual([80]); // from where it sits: 120 ÷ 150 %
  });

  it('never plays backwards from a stream', () => {
    const { p, log, last } = ports({ backend: 'stream' });
    const unit = createAudioPlayerUnit(p, {});
    unit.setParam('speed', -50);
    expect(last(log.reverse)).toBe(false);
    expect(last(log.rate)).toBe(0);
  });

  it('pitch: Stretch plays Pitch (whole semitones with Quantize); Tape follows speed alone', () => {
    expect(engineSemitones({ stretch: 'stretch', pitch: 3.27 }, 1.5)).toBeCloseTo(3.27);
    expect(engineSemitones({ stretch: 'stretch', pitch: 3.27, quantize: 'on' }, 1.5)).toBe(3);
    expect(engineSemitones({ stretch: 'tape', pitch: 5 }, 1.5)).toBeCloseTo(7.02, 2);
    expect(engineSemitones({ stretch: 'tape' }, 0)).toBe(0);
    const { p, log, last } = ports();
    const unit = createAudioPlayerUnit(p, { stretch: 'tape' });
    unit.setParam('speed', 50);
    expect(last(log.semitones)).toBeCloseTo(-12);
  });

  it('Tape with Quantize lands the speed on semitone ratios', () => {
    expect(snapSpeed(149.83)).toBeCloseTo(149.83, 1);
    expect(snapSpeed(152)).toBeCloseTo(149.83, 1);
    expect(snapSpeed(2)).toBe(0);
    expect(snapSpeed(-60)).toBeCloseTo(-59.46, 1);
  });

  it('applies its character, level and power, and itself again on a new backend', () => {
    const { p, log, last, setBackend } = ports();
    const unit = createAudioPlayerUnit(p, {});
    unit.setParam('formant', 3);
    unit.setParam('formantKeep', 'on');
    expect(last(log.character)).toEqual({ formantSemitones: 3, formantCompensation: true, tonalityHz: 8000 });
    unit.setParam('level', -6);
    expect(last(log.gain)).toBeCloseTo(0.501, 3);
    unit.setBypass(1);
    expect(last(log.gain)).toBe(0);
    const before = log.character.length;
    setBackend('stretch');
    expect(log.character.length).toBe(before + 1);
  });

  it('reads its locks from the backend that runs', () => {
    const { p, setBackend } = ports({ backend: 'stretch' });
    const unit = createAudioPlayerUnit(p, {});
    expect(unit.locks()).toEqual({});
    setBackend('buffer');
    expect(Object.keys(unit.locks()).sort()).toEqual(['formant', 'formantKeep', 'pitch', 'stretch', 'tonality']);
  });

  it('leaves the track forward, at its pitch, with no character, when disposed', () => {
    const { p, log, last } = ports();
    const unit = createAudioPlayerUnit(p, { speed: -50, pitch: 4 });
    unit.dispose();
    expect(last(log.reverse)).toBe(false);
    expect(last(log.semitones)).toBe(0);
    expect(last(log.routed)).toBeNull();
  });
});

describe('what the audio player needs and what a backend refuses', () => {
  it('wants the decoded track only off its neutral values, or backwards', () => {
    expect(requirement({})).toBe('none');
    expect(requirement({ speed: 150, stretch: 'tape', level: -6 })).toBe('none');
    expect(requirement({ speed: -10 })).toBe('buffered');
    expect(requirement({ pitch: 2 })).toBe('buffered');
    expect(requirement({ tonality: 8000 })).toBe('none');
    // Tape plays none of the stretch-only values, and Quantize alone rounds nothing.
    expect(requirement({ stretch: 'tape', pitch: 5, formant: 2, formantKeep: 'on', tonality: 4000 })).toBe('none');
    expect(requirement({ stretch: 'tape', speed: -10 })).toBe('buffered');
    expect(requirement({ quantize: 'on' })).toBe('none');
  });

  it('locks the stretch-only parameters on a stream, its speed on a phone, and plays it forward only elsewhere', () => {
    expect(Object.keys(sinkLocks('stream'))).toHaveLength(7);
    expect(sinkLocks('stream').speed?.range).toEqual([0, 400]);
    expect(sinkLocks('stream', { speedPinned: true }).speed?.unlock).toBe('load-full-track');
    expect(sinkLocks('stream', { speedPinned: true }).speed?.range).toBeUndefined();
    expect(sinkLocks('buffer').quantize).toBeUndefined();
    expect(sinkLocks('stretch')).toEqual({});
  });
});
