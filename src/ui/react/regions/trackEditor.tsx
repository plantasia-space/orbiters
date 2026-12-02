/**
 * @file src/ui/react/regions/trackEditor.tsx
 * @description A track as the piano roll's editor shows it: its Audio tab and the backdrop under its
 * Envelopes. The editor's own rows (zoom, loop, seek) are the same as over notes; this supplies what
 * is the track's: the waveform for the beats in view (press it to set where playback starts), its loop
 * and seek, and the audio player's tool row (in / out, loop sizes, snap, warp, downbeat).
 *
 * The beats are the track's own, from its grid marker at its native tempo: the timeline its lanes follow.
 */
import * as React from 'react';
import { Waveform } from 'plantasia.space-design/react/timeline/components/waveform';

import { useEngineDeck, useEngineModules, useEngineTransport, useEngineVoiceId, useEngineWaveformData } from '../engine/EngineContext';
import { LoopChrome, useWaveformPeaks } from './trackTools';
import { useLoopControls } from './useLoopControls';

type Window = { from: number; to: number };

export interface TrackEditor {
  /** The waveform for a window of beats (dimmed under the Envelopes lane, as it is on Audio). */
  waveform: (window: Window) => React.ReactNode;
  /** The Audio tab's body: the waveform, the start cue, and a press that sets it. */
  body: (window: Window) => React.ReactNode;
  toolbar: React.ReactNode;
  /** The loop in beats: the track's while one is set, else the whole track (off). */
  loop: { start: number; length: number };
  loopActive: boolean;
  /** `commit` false while a drag moves it (one undo step when it lands). */
  setLoop: (loop: { start: number; length: number }, commit?: boolean) => void;
  toggleLoop: () => void;
  seek: (beat: number) => void;
  /** The track's length in beats. */
  length: number;
}

export function useTrackEditor(): TrackEditor {
  const data = useEngineWaveformData();
  const transport = useEngineTransport();
  const deck = useEngineDeck();
  const modules = useEngineModules();
  const voiceId = useEngineVoiceId();

  const read = React.useCallback(() => ({ url: data.getWaveformUrl(), durationSec: data.getDurationSec(), bpm: data.getTrackBpm(), gridSec: data.getGridMarkerSec() }), [data]);
  const [track, setTrack] = React.useState(read);
  React.useEffect(() => {
    const reread = () => setTrack((was) => {
      const next = read();
      return was.url === next.url && was.durationSec === next.durationSec && was.bpm === next.bpm && was.gridSec === next.gridSec ? was : next;
    });
    const offConfig = data.subscribeConfig(reread);
    const offDeck = deck.subscribe((reason) => {
      if (reason === 'bpm' || reason === 'grid-marker') reread();
    });
    const offTransport = transport.subscribe(reread);
    return () => {
      offConfig();
      offDeck();
      offTransport();
    };
  }, [data, deck, transport, read]);

  const durationSec = Math.max(0.001, track.durationSec);
  // The engine's own beat for the track (its BPM, else the deck's tempo), so what is drawn is what plays.
  const engineTrack = modules.musicalTime()?.source;
  const secPerBeat = engineTrack && engineTrack.lengthBeats > 0 && durationSec > track.gridSec
    ? (durationSec - track.gridSec) / engineTrack.lengthBeats
    : 60 / (track.bpm && track.bpm > 0 ? track.bpm : 120);
  const toSec = React.useCallback((beat: number) => track.gridSec + beat * secPerBeat, [track.gridSec, secPerBeat]);
  const toBeat = React.useCallback((sec: number) => (sec - track.gridSec) / secPerBeat, [track.gridSec, secPerBeat]);

  const visibleSec = React.useRef(durationSec);
  const seek = React.useCallback((beat: number) => {
    data.seek(Math.max(0, Math.min(durationSec, toSec(beat))));
    if (transport.getState() === 'paused') transport.play();
  }, [data, transport, durationSec, toSec]);
  const loopControls = useLoopControls(data, {
    trackKey: track.url,
    voiceId,
    getVisibleSec: () => visibleSec.current,
    onGridCommit: (sec) => deck.commitGridMarker(sec),
    onSeek: (sec) => data.seek(sec),
  });

  // Where playback starts: a press on the waveform sets it (snapped as the loop is). The marker
  // follows the voice's cue, whoever sets it (an undo, the assistant).
  const [cueSec, setCueSec] = React.useState(() => data.getStartPositionSec());
  React.useEffect(() => data.subscribeCue(setCueSec), [data]);
  const setCue = React.useCallback((sec: number) => {
    data.setStartPositionSec(loopControls.snapSec(Math.max(0, Math.min(durationSec, sec))));
  }, [data, durationSec, loopControls]);

  const peaks = useWaveformPeaks(track.url);
  const waveform = React.useCallback(({ from, to }: Window) => {
    if (!peaks?.length) return null;
    const perSec = peaks.length / durationSec;
    const first = Math.floor(toSec(from) * perSec);
    const last = Math.ceil(toSec(to) * perSec);
    if (!(last > first)) return null;
    // At most 2048 columns (the window is never wider than a screen), each the loudest it covers, so a
    // short transient still shows zoomed out.
    const step = Math.max(1, Math.ceil((last - first) / 2048));
    const shown: number[] = [];
    for (let i = first; i < last; i += step) {
      let peak = 0;
      for (let j = Math.max(0, i); j < Math.min(i + step, peaks.length); j += 1) peak = Math.max(peak, peaks[j]);
      shown.push(peak);
    }
    return <Waveform renderer="canvas" peaks={shown} amplitude={0.9} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />;
  }, [peaks, durationSec, toSec]);

  const body = React.useCallback((window: Window) => {
    visibleSec.current = (window.to - window.from) * secPerBeat;
    const cue = toBeat(cueSec);
    const pc = (beat: number) => `${((beat - window.from) / (window.to - window.from)) * 100}%`;
    return (
      <div
        className="orbiters-react-ui__track-body"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const r = e.currentTarget.getBoundingClientRect();
          setCue(toSec(window.from + ((e.clientX - r.left) / r.width) * (window.to - window.from)));
        }}
      >
        {waveform(window)}
        {cue >= window.from && cue <= window.to ? <span aria-hidden className="kit-waveform__marker--start-cue" style={{ left: pc(cue) }} /> : null}
      </div>
    );
  }, [waveform, secPerBeat, toBeat, toSec, cueSec, setCue]);

  const range = loopControls.loop;
  const lengthBeats = Math.max(0, toBeat(durationSec));
  const loop = range && range.endSec > range.startSec
    ? { start: Math.max(0, toBeat(range.startSec)), length: (range.endSec - range.startSec) / secPerBeat }
    : { start: 0, length: lengthBeats || 4 };
  const setLoop = React.useCallback((next: { start: number; length: number }, commit = true) => {
    const startSec = Math.max(0, toSec(next.start));
    const endSec = Math.min(durationSec, toSec(next.start + next.length));
    if (endSec > startSec) loopControls.setLoopRange({ startSec, endSec }, !commit);
  }, [loopControls, toSec, durationSec]);

  return {
    waveform,
    body,
    toolbar: <LoopChrome controls={loopControls} gridSec={track.gridSec} maxSec={durationSec} />,
    loop,
    loopActive: !!range && loopControls.loopActive,
    setLoop,
    toggleLoop: loopControls.toggleLoop,
    seek,
    length: lengthBeats,
  };
}
