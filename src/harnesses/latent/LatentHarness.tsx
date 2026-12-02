/**
 * The Latent Generator's screen and surface for review, on fixture loops (no decoder here): the drawer panel at
 * Compact, Medium and Full, and the play surface at a desktop's, a tablet's and a phone's width, all on
 * one set of values, so the screen's crosshair and the surface's pad move the same point. Kind, model
 * state (SPEC §8) and a transport at 120 BPM switch from the header; the view lives in the URL.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, ToggleGroup, ToggleGroupItem } from 'plantasia.space-design/react';
import { DRAWER_STOPS, ModulePanel } from 'plantasia.space-design/react/module-components';
import { listParams, type LatentReading, type LatentState, type ParamValue } from '../../audio/modules/schema';
import { modulePanelProps, moduleScreenProps } from '../../audio/modules/panel';
import latentGeneratorModule from '../../audio/modules/midi-effects/latentGenerator/latest';
import { FIXTURE_SPOT } from '../../audio/modules/midi-effects/latentGenerator/v1/fixtures';
import { MELODY_BASE, fixtureAt, stepOf, stepsOf, unitOf } from '../../audio/modules/midi-effects/latentGenerator/v1/loop';
import { LatentSurfaceBody } from '../../ui/react/regions/LatentSurface';
import { pickSpot, useLatentSpots } from '../../ui/react/regions/latentSpots';
import { surfaceStore } from '../../ui/react/regions/surfaceShift';

/** The harness's one slot, for its Spots. */
const SPOTS_KEY = 'latent-harness';

type Kind = 'drums' | 'melody';
/** The states to show: SPEC §8's, "offline with the files cached" playing as ready. */
const STATES = { ready: 'Ready', loading: 'Loading', cached: 'Offline, cached', offline: 'Offline, not cached', missing: 'Model missing', unsupported: 'Unsupported browser' } as const;
type Shown = keyof typeof STATES;
const WIDTHS = { desktop: 0, tablet: 820, phone: 390 } as const;
type Width = keyof typeof WIDTHS;
const BPM = 120;

const definition = latentGeneratorModule;
const DEFAULTS = Object.fromEntries(listParams(definition.manifest).map(({ param }) => [param.key, param.default])) as Record<string, ParamValue>;

function readUrl() {
  const p = new URLSearchParams(window.location.search);
  return {
    kind: (p.get('kind') === 'drums' ? 'drums' : 'melody') as Kind,
    shown: ((p.get('state') ?? '') in STATES ? p.get('state') : 'ready') as Shown,
    width: ((p.get('w') ?? '') in WIDTHS ? p.get('w') : 'desktop') as Width,
  };
}

export function LatentHarness() {
  const [view, setView] = useState(readUrl);
  const { kind, shown, width } = view;
  useEffect(() => {
    const p = new URLSearchParams({ kind, state: shown, w: width });
    history.replaceState(null, '', `${window.location.pathname}?${p}`);
  }, [kind, shown, width]);

  // One slot's values, at the sketch's spot to start.
  const [values, setValues] = useState<Record<string, ParamValue>>(() => ({
    ...DEFAULTS, kind: readUrl().kind,
    x: Math.round(FIXTURE_SPOT.x * 100), y: Math.round(FIXTURE_SPOT.y * 100), z: Math.round(FIXTURE_SPOT.z * 100),
  }));
  const write = (changes: Record<string, ParamValue>) => setValues((was) => ({ ...was, ...changes }));
  const setKind = (next: Kind) => { setView((v) => ({ ...v, kind: next })); write({ kind: next }); };
  const [on, setOn] = useState(true);

  // A transport: beats from Play, at 120 BPM.
  const [running, setRunning] = useState(false);
  const [beats, setBeats] = useState(0);
  useEffect(() => {
    if (!running) return undefined;
    const start = performance.now() - (beats * 60000) / BPM;
    let frame = requestAnimationFrame(function tick(now) {
      setBeats(((now - start) / 60000) * BPM);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restarts from where it stopped
  }, [running]);
  const transport = { beats, running, bar: { n: 4, d: 4 } };

  const state: LatentState = shown === 'cached' ? 'ready' : shown;
  // The fixture loop nearest the point stands in for the decoder's.
  const reading = useMemo((): LatentReading => {
    if (state !== 'ready') return { state, loop: null };
    const near = fixtureAt(unitOf(values.x), unitOf(values.y), unitOf(values.z));
    const octave = 12 * Math.round(Number(values.octave) || 0);
    return { state, loop: kind === 'drums' ? { kind: 'drums', hits: near.drums } : { kind: 'melody', notes: near.melody.map(([s, len, k]) => [s, len, MELODY_BASE + k + octave] as const) } };
  }, [state, kind, values.x, values.y, values.z, values.octave]);
  const shownValues = values;
  const spots = useLatentSpots(SPOTS_KEY);
  const options = {
    playing: running, bypassed: !on,
    context: {
      transport, latent: reading,
      spots: { at: spots.spots, onPick: (i: number, here: { x: number; y: number; z: number }) => pickSpot(SPOTS_KEY, i, here, surfaceStore()) },
    },
    onParamChange: (key: string, value: ParamValue) => write({ [key]: value }),
    onParamCommit: (key: string, value: ParamValue) => write({ [key]: value }),
    onParamsCommit: (changes: Readonly<Record<string, ParamValue>>) => write(changes),
  };
  const base = modulePanelProps(definition, shownValues, options);
  const screen = moduleScreenProps(definition, shownValues, options);
  const step = on ? stepOf(transport, stepsOf(shownValues)) : -1;

  return <div style={{ minHeight: '100vh', boxSizing: 'border-box' }}>
    <header style={{ position: 'sticky', top: 0, zIndex: 10, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '10px 16px', background: 'var(--background)', borderBottom: '1px solid var(--border)' }}>
      <strong>Latent Space</strong>
      <Labelled label="Model">
        <ToggleGroup type="single" size="sm" variant="outline" value={kind} onValueChange={(v) => v && setKind(v as Kind)}>
          <ToggleGroupItem value="drums">Percussion</ToggleGroupItem>
          <ToggleGroupItem value="melody">Melody</ToggleGroupItem>
        </ToggleGroup>
      </Labelled>
      <Labelled label="State">
        <ToggleGroup type="single" size="sm" variant="outline" value={shown} onValueChange={(v) => v && setView((was) => ({ ...was, shown: v as Shown }))}>
          {(Object.keys(STATES) as Shown[]).map((s) => <ToggleGroupItem key={s} value={s}>{STATES[s]}</ToggleGroupItem>)}
        </ToggleGroup>
      </Labelled>
      <Button size="sm" variant={running ? 'default' : 'outline'} onClick={() => setRunning((r) => !r)}>{running ? 'Stop' : 'Play'}</Button>
      <Labelled label="Surface">
        <ToggleGroup type="single" size="sm" variant="outline" value={width} onValueChange={(v) => v && setView((was) => ({ ...was, width: v as Width }))}>
          {(Object.keys(WIDTHS) as Width[]).map((w) => <ToggleGroupItem key={w} value={w}>{w === 'desktop' ? 'Fit' : `${w} ${WIDTHS[w]}`}</ToggleGroupItem>)}
        </ToggleGroup>
      </Labelled>
    </header>
    <main style={{ display: 'flex', flexDirection: 'column', gap: 24, padding: 16 }}>
      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 style={{ fontSize: 13, margin: 0, opacity: 0.7 }}>Drawer screen · B, the loop</h2>
        {(Object.keys(DRAWER_STOPS) as (keyof typeof DRAWER_STOPS)[]).map((stop) => <div key={stop} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 11, opacity: 0.6 }}>{stop[0].toUpperCase() + stop.slice(1)} · {DRAWER_STOPS[stop]} px</span>
          <div style={{ overflowX: 'auto' }}>
            <ModulePanel {...base} screen={screen} drawerHeight={DRAWER_STOPS[stop]} loading={state === 'loading'} grow spread power={{ on, onToggle: () => setOn((o) => !o) }} />
          </div>
        </div>)}
      </section>
      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2 style={{ fontSize: 13, margin: 0, opacity: 0.7 }}>Input surface · S2, loop first</h2>
        <div className="dark" style={{
          width: WIDTHS[width] || '100%', maxWidth: '100%', height: width === 'phone' ? 700 : 460, border: '1px solid var(--border)', borderRadius: 12,
          background: '#000', color: 'var(--foreground)', overflow: 'hidden', boxSizing: 'border-box',
        }}>
          <LatentSurfaceBody spotsKey={SPOTS_KEY} values={shownValues as Record<string, number | string>} write={(changes) => write(changes)} reading={reading} step={step} touch={width === 'phone'}
            idle={!on} />
        </div>
      </section>
    </main>
  </div>;
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, opacity: 0.9 }}>{label}{children}</span>;
}
