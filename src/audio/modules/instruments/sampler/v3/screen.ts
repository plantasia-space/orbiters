// Rhizome's screen: the zone last struck (the one nearest C4 before any note) drawn as hyphae, over a
// row of every zone of the instrument. Top: the zone as crooked strands as tall as the sound is loud,
// from the main thread's peak copy of it (the screen never reads the worklet), faint outside
// Start … End and woven into a mesh inside the loop. Bottom: each zone a node at its pitch, joined by
// threads, octaves labelled (a kit's sounds named), the struck zone's node the large one. Each
// sounding note sends a thread from its zone's node up to where it reads, with a dot that fades with
// the amp envelope; the newest thread solid, older ones faint, and the strands a voice reads light up.
// Start, End and, looping, Loop are named handles in % of the zone, the same on every zone. Loading
// and failed states show here too, and the screen keeps its size in every state.
//
// Cost: a zone's strands are built once and kept (about 140 strands, 1,100 points), and sorted again
// only when Start, End or the loop move; a frame redraws just the lit strands, threads and dots.

import type { ModulePanelScreen, ModuleScreenArt, ModuleScreenArtTag, ModuleScreenLineMarker, ModuleScreenSceneFrame, ModuleScreenSpan, ModuleScreenTap } from 'plantasia.space-design/react/module-components';
import type { ModuleScreenOptions, ParamValues } from '../../../schema';
import type { LibraryInstrument, LibraryZone } from '../../../../samples/sampleLibrary';
import { noteName } from '../../../../notes/noteNames';
import { adsrLevel } from '../../synthEnvelope';
import { AUDITION_VELOCITY } from '../../../screenKit';

/** The plot's pad above and below the scene, px (the design library's). */
const PLOT_PAD = 3;

const RANGE = { min: -1.15, max: 1.15 } as const;
/** The loop's crossfade, as the DSP: 10 ms, or half the loop when that is shorter. */
const XFADE_SECONDS = 0.01;
// The drawing, in the screen's 0 … 1000 units on both axes: the wave's middle and reach, the line
// under it, the row of zones, and the step between strands.
const WAVE_MID = 360;
const WAVE_REACH = 330;
const ROW_LINE = 740;
const ROW_Y = 860;
const STEP = 7;
/** The row's labels need room: on a short plot only the drawing shows. */
const TAGS_MIN_PLOT = 100;
/** A kit's sounds named on the row up to this many; past it, only the one struck. */
const KIT_NAMES_MAX = 8;

const num = (value: ParamValues[string] | undefined, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const pct = (value: number) => `${value.toFixed(1)} %`;
const r1 = Math.round;
/** A cheap, repeatable hash, 0 … 1: the strands' crookedness. */
const hash = (seed: number) => {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const secs = (s: number) => (s < 1 ? `${Math.round(s * 1000)} ms` : `${s.toFixed(2)} s`);

/** The zone a key plays at a velocity (its first round robin), or the nearest zone when none covers the key. */
export function zoneAt(entry: LibraryInstrument, key: number, vel = 100): number {
  const covers = (zone: LibraryZone) => key >= zone.lokey && key <= zone.hikey;
  const exact = entry.zones.findIndex((zone) => covers(zone) && vel >= zone.lovel && vel <= zone.hivel && zone.rr === 0);
  if (exact >= 0) return exact;
  let best = 0;
  let distance = Infinity;
  entry.zones.forEach((zone, i) => {
    const d = covers(zone) ? 0 : Math.min(Math.abs(key - zone.lokey), Math.abs(key - zone.hikey));
    if (d < distance && zone.rr === 0) {
      best = i;
      distance = d;
    }
  });
  return best;
}

/** A kit's sound by its name. */
const kitName = (entry: LibraryInstrument, key: number) => (entry.keymap.kind === 'kit' ? entry.keymap.keys?.find((k) => k.key === key)?.name : undefined);

/** A zone by what it plays: a kit's sound by its name, else its keys and root. */
function zoneLabel(entry: LibraryInstrument, zone: LibraryZone): string {
  const name = kitName(entry, zone.lokey);
  if (name) return `${name} · ${noteName(Math.round(zone.root))}`;
  return zone.lokey === zone.hikey ? noteName(zone.lokey) : `${noteName(zone.lokey)}–${noteName(zone.hikey)} · root ${noteName(Math.round(zone.root))}`;
}

interface Strand { x: number; d: string; a: number }

/** A zone's strands, built once per peak copy: crooked, as tall as the sound is loud. */
const strandsByPeaks = new WeakMap<Float32Array, Strand[]>();
function strandsOf(peaks: Float32Array): Strand[] {
  let strands = strandsByPeaks.get(peaks);
  if (strands) return strands;
  strands = [];
  const n = peaks.length;
  for (let x = STEP / 2; x < 1000; x += STEP) {
    // The loudest bucket under the strand's column, so a short hit between two strands still shows.
    const from = Math.floor(((x - STEP / 2) / 1000) * n);
    const to = Math.max(from + 1, Math.floor(((x + STEP / 2) / 1000) * n));
    let a = 0;
    for (let i = from; i < to && i < n; i += 1) a = Math.max(a, peaks[i]);
    const reach = a * WAVE_REACH;
    if (reach < 4) {
      strands.push({ x, d: '', a });
      continue;
    }
    let d = '';
    for (const dir of [-1, 1]) {
      let px = x;
      d += `M${r1(x)} ${WAVE_MID}`;
      for (let s = 1; s <= 4; s += 1) {
        px += (hash(x * 5 + s * 11 + dir * 3) - 0.5) * 4.2;
        d += `L${r1(px)} ${r1(WAVE_MID + (dir * reach * s) / 4)}`;
      }
    }
    strands.push({ x, d, a });
  }
  strandsByPeaks.set(peaks, strands);
  return strands;
}

/**
 * A zone's strands sorted at Start, End and the loop (with the row's threads in the faint path): kept
 * per zone, as they only move with a knob, so a frame rebuilds none of it.
 */
const waves = new WeakMap<Strand[], { key: string; faint: string; body: string; weave: string }>();
function waveOf(strands: Strand[], threads: string, x0: number, x1: number, xl: number | null) {
  const key = `${x0}:${x1}:${xl}`;
  const kept = waves.get(strands);
  if (kept?.key === key) return kept;
  let faint = '';
  let body = '';
  let weave = '';
  strands.forEach((s, i) => {
    if (!s.d) return;
    if (s.x < x0 || s.x > x1) faint += s.d;
    else body += s.d;
    const t = strands[i + 1];
    if (xl === null || !t || s.x < xl || t.x > x1) return;
    const reach = Math.min(s.a, t.a) * (WAVE_REACH - 10);
    for (let m = 0; m < 3; m += 1) {
      if (hash(s.x * 2 + m) < 0.45) continue;
      const y = WAVE_MID + (hash(s.x + m * 7) * 2 - 1) * reach;
      weave += `M${r1(s.x)} ${r1(y)}L${r1(t.x)} ${r1(y + (hash(m + s.x) - 0.5) * 24)}`;
    }
  });
  const wave = { key, faint: faint + threads, body, weave };
  waves.set(strands, wave);
  return wave;
}

interface Node { x: number; y: number; lokey: number; hikey: number; root: number }
interface Row { nodes: Node[]; threads: string; tags: (struck: Node) => ModuleScreenArtTag[] }

/** Every zone (a key range) as a node at its pitch, joined by threads: built once per instrument. */
const rows = new WeakMap<LibraryInstrument, Row>();
function rowOf(entry: LibraryInstrument): Row {
  let row = rows.get(entry);
  if (row) return row;
  const ranges = new Map<string, Node>();
  entry.zones.forEach((zone) => {
    const id = `${zone.lokey}:${zone.hikey}`;
    if (!ranges.has(id)) ranges.set(id, { x: 0, y: 0, lokey: zone.lokey, hikey: zone.hikey, root: zone.root });
  });
  const nodes = [...ranges.values()].sort((a, b) => a.lokey - b.lokey);
  const lo = Math.min(...nodes.map((node) => node.lokey));
  const hi = Math.max(...nodes.map((node) => node.hikey));
  const xOf = (key: number) => 30 + ((key - lo + 0.5) / (hi - lo + 1)) * 940;
  nodes.forEach((node, i) => {
    node.x = xOf(Math.min(node.hikey, Math.max(node.lokey, node.root)));
    node.y = ROW_Y + (hash(i * 9.1) - 0.5) * 60;
  });
  let threads = '';
  nodes.forEach((a, i) => {
    const b = nodes[i + 1];
    const c = nodes[i + 2];
    if (b) threads += `M${r1(a.x)} ${r1(a.y)}Q${r1((a.x + b.x) / 2)} ${r1(Math.min(980, Math.max(a.y, b.y) + 50))} ${r1(b.x)} ${r1(b.y)}`;
    if (c && hash(i * 4.3) > 0.45) threads += `M${r1(a.x)} ${r1(a.y)}Q${r1((a.x + c.x) / 2)} ${r1(Math.max(ROW_LINE + 10, Math.min(a.y, c.y) - 60))} ${r1(c.x)} ${r1(c.y)}`;
  });
  threads += `M0 ${ROW_LINE}H1000`;
  const kit = entry.keymap.kind === 'kit';
  const octaves: ModuleScreenArtTag[] = [];
  if (!kit) for (let k = Math.ceil(lo / 12) * 12; k <= hi; k += 12) octaves.push({ x: xOf(k) / 1000, y: 0.995, t: noteName(k), anchor: 'middle' });
  // A kit names its sounds while they have room; a crowded one names only the one struck.
  const kitTag = (node: Node, accent: boolean) => ({ x: node.x / 1000, y: 0.995, t: kitName(entry, node.lokey) ?? noteName(node.lokey), anchor: 'middle' as const, accent });
  const tags = (struck: Node) => (!kit ? octaves : nodes.length <= KIT_NAMES_MAX ? nodes.map((node) => kitTag(node, node === struck)) : [kitTag(struck, true)]);
  row = { nodes, threads, tags };
  rows.set(entry, row);
  return row;
}

export function rhizomeScreen(values: ParamValues, options: ModuleScreenOptions = {}): ModulePanelScreen {
  const { bypassed = false, onParamChange, onParamCommit, onAudition, asset = null, context = {} } = options;
  const load = asset?.load ?? null;
  const held = asset?.held ?? null;
  const base = { label: held?.entry.name ?? 'Rhizome', range: RANGE, layers: [] } as const;
  if (load?.state === 'failed') {
    // The instrument held is the one before: its name would say it failed.
    return {
      ...base, label: 'Rhizome', state: 'neutral', stateLabel: 'Couldn\'t load', readouts: [{ value: load.note }],
      // The words stay where the controls' captions stand: the top right and the bottom row say it.
      corners: { topRight: { label: '', value: 'Couldn\'t load' }, bottomLeft: { label: '', value: load.note }, bottomRight: { label: '' } },
    };
  }
  // A new instrument on its way: no waveform yet, the old one gone; a thin line says how far. Once
  // its files are in it draws, before audio runs.
  if (!held || (load && load.ref !== held.ref)) {
    const progress = load?.state === 'loading' ? load.progress : null;
    const stateLabel = asset?.inRoom ? 'Loading on this device · the room plays on' : 'Loading · silent until ready';
    const loading = progress === null ? '…' : `${Math.round(progress * 100)} %`;
    return {
      ...base,
      label: 'Rhizome',
      state: 'neutral',
      stateLabel,
      spans: progress ? [{ from: 0, to: progress, y0: -0.06, y1: 0.06 }] : [],
      readouts: [{ label: 'Loading', value: loading, tone: 'accent' }],
      // Until it is in, the words stay where the controls' captions stand.
      corners: {
        topRight: { label: '', value: stateLabel },
        bottomLeft: { label: 'Loading', value: loading },
        bottomRight: { label: '' },
      },
    };
  }

  const { entry } = held;
  const start = num(values.start, 0) / 100;
  const end = Math.max(start + 0.001, num(values.end, 100) / 100);
  const oneShot = values.oneShot === 'on';
  const looping = values.loop === 'on' && !oneShot;
  const ls = start + (num(values.loopStart, 50) / 100) * (end - start);

  // The voices sounding, oldest first; the screen shows the newest one's zone.
  // Live notes and the transport's alike: the note feed says when they sound (`playing` is the transport's).
  const sounding = !bypassed ? context.voices ?? (context.note?.key !== undefined ? [{ ...context.note, key: context.note.key }] : []) : [];
  const newest = sounding[sounding.length - 1];
  const velOf = (voice: { vel?: number }) => Math.round((voice.vel ?? 0.79) * 127);
  const index = newest ? zoneAt(entry, newest.key, velOf(newest)) : zoneAt(entry, 60);
  const zone = entry.zones[index];
  const secondsOf = (i: number) => held.peaks[i]?.seconds ?? entry.zones[i].frames / entry.zones[i].rate;
  const seconds = secondsOf(index);

  // Where each voice reads now (0 … 1 of its own zone, as Start, End and Loop are) and how loud it is.
  const curves = [num(values.attackCurve, 0), num(values.decayCurve, 0), num(values.releaseCurve, 0)] as const;
  const reads: { zone: LibraryZone; x: number; level: number }[] = [];
  sounding.forEach((voice) => {
    const level = adsrLevel(num(values.attack, 1), num(values.decay, 300), num(values.sustain, 100), num(values.release, 200), voice.t, oneShot ? null : voice.off, curves);
    if (level <= 0.002) return;
    const i = zoneAt(entry, voice.key, velOf(voice));
    const vz = entry.zones[i];
    const ratio = 2 ** ((voice.key + num(values.transpose, 0) + num(values.fine, 0) / 100 - vz.root) / 12);
    let x = start + (voice.t * ratio) / secondsOf(i);
    if (x > end) {
      if (!looping) return;
      x = ls + ((x - end) % Math.max(1e-6, end - ls));
    }
    reads.push({ zone: vz, x, level });
  });

  // The wave as hyphae: faint outside Start … End, woven in the loop (kept while those stay), and
  // the strands a voice reads drawn again in the accent over them: a frame changes only those.
  const strands = held.peaks[index] ? strandsOf(held.peaks[index].peaks) : [];
  const row = rowOf(entry);
  const wave = waveOf(strands, row.threads, start * 1000, end * 1000, looping ? ls * 1000 : null);
  const here = reads.filter((r) => r.zone.lokey === zone.lokey && r.zone.hikey === zone.hikey).map((r) => r.x * 1000);
  let lit = '';
  if (here.length) strands.forEach((s) => { if (s.d && s.x >= start * 1000 && s.x <= end * 1000 && here.some((x) => Math.abs(x - s.x) < 12)) lit += s.d; });

  // The row, and one thread per sounding voice from its zone's node up to where it reads.
  const nodeOf = (z: LibraryZone) => row.nodes.find((node) => node.lokey === z.lokey && node.hikey === z.hikey) ?? row.nodes[0];
  const struck = nodeOf(zone);
  let accent = '';
  let accentSoft = '';
  reads.forEach((r, i) => {
    const node = nodeOf(r.zone);
    const x = r1(r.x * 1000);
    const d = `M${r1(node.x)} ${r1(node.y - 25)}C${r1(node.x)} ${ROW_LINE + 40} ${x} ${ROW_LINE + 60} ${x} ${ROW_LINE - 30}`;
    if (i === reads.length - 1) accent += d;
    else accentSoft += d;
  });
  const art: ModuleScreenArt = {
    faint: wave.faint,
    body: wave.body,
    strong: wave.weave,
    accentSoft,
    accent: accent + lit,
    nodes: row.nodes.map((node) => ({ x: node.x / 1000, y: node.y / 1000, r: node === struck ? 3 : 1.6 })),
    dots: [
      ...reads.map((r) => ({ x: r.x, y: WAVE_MID / 1000, r: 1.4 + 2.2 * Math.min(1, r.level) })),
      ...reads.map((r) => ({ x: nodeOf(r.zone).x / 1000, y: nodeOf(r.zone).y / 1000, r: 1.5 })),
    ],
    tags: row.tags(struck),
    tagsMinPlot: TAGS_MIN_PLOT,
  };

  const spans: ModuleScreenSpan[] = looping ? [{ from: ls, to: end, y0: 1.0, y1: 1.12 }] : [];

  const handle = (id: string, key: string, tag: string, value: number, toStored: (v: number) => number, tagSide?: 'end'): ModuleScreenLineMarker => ({
    id, axis: 'x', active: true, value, min: 0, max: 1, label: tag, tag, ...(tagSide ? { tagSide } : {}),
    format: (v) => pct(toStored(v)),
    onValueChange: onParamChange ? (v) => onParamChange(key, toStored(v)) : undefined,
    onValueCommit: onParamCommit ? (v) => onParamCommit(key, toStored(v)) : undefined,
  });
  const round = (v: number) => Math.round(Math.min(100, Math.max(0, v)) * 10) / 10;
  const markers: ModuleScreenLineMarker[] = [
    // End never comes within 0.1 % of Start.
    handle('start', 'start', 'Start', start, (v) => round(Math.min(v, end - 0.001) * 100)),
    handle('end', 'end', 'End', end, (v) => round(Math.max(v, start + 0.001) * 100), 'end'),
  ];
  if (looping) markers.push({ ...handle('loopStart', 'loopStart', 'Loop', ls, (v) => round(((v - start) / Math.max(1e-6, end - start)) * 100)), tagRow: 1 });

  // Each zone's node is playable: a tap plays that zone (its root, or its lowest key when the root lies
  // outside it), through the chain. The row is drawn across the plot in the art's 0 … 1000 units.
  const keyOf = (node: { lokey: number; hikey: number }) => {
    const z = entry.zones.find((zz) => zz.lokey === node.lokey && zz.hikey === node.hikey);
    return z && z.root >= node.lokey && z.root <= node.hikey ? z.root : node.lokey;
  };
  // The art spans the plot's whole height (y down), the scene its height less the pad top and foot
  // (y up, `unit` px): a node at y·H px stands at (H − pad − y·H) / unit.
  const taps = onAudition && !bypassed ? ({ half, unit }: ModuleScreenSceneFrame): ModuleScreenTap[] => row.nodes.map((node) => ({
    c: [-half + (node.x / 1000) * 2 * half, (unit + PLOT_PAD - (node.y / 1000) * (unit + 2 * PLOT_PAD)) / unit] as const,
    r: 9,
    plays: true,
    label: `Play ${kitName(entry, node.lokey) ?? noteName(keyOf(node))}`,
    onTap: () => onAudition(keyOf(node), AUDITION_VELOCITY),
  })) : undefined;

  const asRecorded = start === 0 && end >= 1 && !looping && !oneShot;
  const xfade = Math.min(XFADE_SECONDS, ((end - ls) * seconds) / 2);
  const span = seconds * (looping ? end - ls : end - start);
  const count = sounding.length ? ` · ${reads.length} ${reads.length === 1 ? 'voice' : 'voices'}` : '';
  return {
    ...base,
    state: bypassed ? 'bypassed' : asRecorded ? 'neutral' : 'engaged',
    stateLabel: oneShot ? 'One-shot · plays to End' : looping ? `Loop · crossfade ${Math.round(xfade * 1000)} ms` : asRecorded ? 'As recorded' : `Start ${pct(start * 100)} · End ${pct(end * 100)}`,
    spans,
    markers,
    art,
    ...(taps ? { taps } : {}),
    readouts: [
      { label: 'Zone', value: zoneLabel(entry, zone), tone: 'accent' },
      { label: looping ? 'Loop' : 'Plays', value: `${secs(span)}${count}` },
    ],
  };
}
