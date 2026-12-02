/**
 * Does the compiled `.dsp` match its manifest? (MODULE_DESIGN_STANDARD.md §4, §10.)
 *
 * Read from the artifact, not the source: Faust's own UI metadata (`dspMeta.ui`) carries every
 * control's label, init, min, max and step, and `dspMeta.meta` the `declare version`. So the same
 * check runs at load, in the tests and in the build, and cannot disagree with what the unit really
 * exposes.
 *
 * An `enum` parameter is a numeric control holding the option's index: `0 … options - 1`, step 1,
 * the default option's index as its init.
 */

import { listParams, enumOptions, isNumberParam, uncontrolledParams, type FaustModuleManifest } from '../../schema';
import type { FaustArtifact, FaustDspMeta, FaustUiItem } from './faustArtifact';

const NUMERIC_CONTROLS = new Set(['hslider', 'vslider', 'nentry']);

/** Leaf controls by label. Nested groups are flattened; a label used twice is reported. */
function collectControls(ui: FaustUiItem[] | undefined): { byLabel: Map<string, FaustUiItem>; duplicates: Set<string> } {
  const byLabel = new Map<string, FaustUiItem>();
  const duplicates = new Set<string>();
  const walk = (items: FaustUiItem[] | undefined) => (items ?? []).forEach((item) => {
    if (item.items) {
      walk(item.items);
    } else if (NUMERIC_CONTROLS.has(item.type) || item.type === 'button' || item.type === 'checkbox') {
      if (byLabel.has(item.label)) duplicates.add(item.label);
      byLabel.set(item.label, item);
    }
  });
  walk(ui);
  return { byLabel, duplicates };
}

/** The metadata keys of the controls the engine writes itself, never a parameter. */
const ENGINE_META_KEYS = ['ps_time', 'ps_notes', 'ps_lfo'];
const enginesControl = (control: FaustUiItem) => ((control.meta as Array<Record<string, string>> | undefined) ?? []).some((entry) => ENGINE_META_KEYS.some((key) => key in entry));

/** Faust stores its metadata in single precision, so exact equality is too strict for 0.001. */
const same = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

function declaredVersion(dspMeta: FaustDspMeta | undefined): string | null {
  const entry = (dspMeta?.meta ?? []).find((item) => Object.prototype.hasOwnProperty.call(item, 'version'));
  return entry ? entry.version : null;
}

/** The labels of the unit's bargraphs: the values it reports while it runs. */
export function bargraphLabels(ui: FaustUiItem[] | undefined): Set<string> {
  const labels = new Set<string>();
  const walk = (items: FaustUiItem[] | undefined) => (items ?? []).forEach((item) => {
    if (item.items) walk(item.items);
    else if (item.type === 'hbargraph' || item.type === 'vbargraph') labels.add(item.label);
  });
  walk(ui);
  return labels;
}

/** `manifest` has already passed validateManifest. */
export function validateDspBinding(
  manifest: FaustModuleManifest,
  artifact: FaustArtifact | null | undefined,
): Array<{ path: string; message: string }> {
  const issues: Array<{ path: string; message: string }> = [];
  const report = (path: string, message: string) => issues.push({ path, message });

  const expectedName = manifest.dsp.file.replace(/\.dsp$/, '');
  if (artifact?.dspName !== expectedName) {
    report('dsp.file', `artifact is ${artifact?.dspName ?? 'unnamed'}, manifest expects ${expectedName}`);
    return issues;
  }
  const version = declaredVersion(artifact.dspMeta);
  if (version !== manifest.version) {
    report('version', `the .dsp declares version ${version ?? '(none)'}, the manifest ${manifest.version}`);
  }

  const { byLabel, duplicates } = collectControls(artifact.dspMeta?.ui);
  for (const label of duplicates) report('dsp.controls', `the .dsp has two controls labelled "${label}"`);

  const bound = new Set<string>();
  const uncontrolled = uncontrolledParams(manifest);
  for (const { param } of listParams(manifest)) {
    const label = manifest.dsp.controls[param.key];
    // A parameter that shapes the program (polyphony), or that the note layer reads (mono), has no control.
    if (label === undefined && uncontrolled.has(param.key)) continue;
    const path = `dsp.controls.${param.key}`;
    const control = byLabel.get(label);
    if (!control) {
      report(path, `the .dsp has no control labelled "${label}"`);
      continue;
    }
    bound.add(label);
    if (!NUMERIC_CONTROLS.has(control.type)) {
      report(path, `"${label}" is a ${control.type}; a parameter binds to a slider or nentry`);
      continue;
    }
    const expected: Record<'init' | 'min' | 'max' | 'step', number | undefined> = param.type === 'enum'
      ? {
        init: enumOptions(manifest, param.key).findIndex((option) => option.value === param.default),
        min: 0,
        max: enumOptions(manifest, param.key).length - 1,
        step: 1,
      }
      : isNumberParam(param) ? { init: param.default, min: param.min, max: param.max, step: param.step } : { init: undefined, min: undefined, max: undefined, step: undefined };
    for (const field of ['init', 'min', 'max', 'step'] as const) {
      const want = expected[field];
      if (want === undefined) continue;
      if (!same(Number(control[field]), want)) {
        const manifestField = field === 'init' ? 'default' : field;
        report(path, `"${label}" ${field} is ${control[field]} in the .dsp, ${manifestField} ${want} in the manifest`);
      }
    }
  }
  // A context control (§3) is set by the engine from the slot's placement: its label must be there.
  for (const { key } of manifest.context ?? []) {
    const control = byLabel.get(key);
    if (!control) report(`context.${key}`, `the .dsp has no control labelled "${key}"`);
    else bound.add(key);
  }
  // A control no parameter names can never be set: it is either dead or undeclared. The engine's own
  // controls are the exception, and say so in their metadata: the transport (`ps_time:*`), the note
  // lanes, the room's seed, pitch bend and the panic count (`ps_notes:*`), the Orbiter's LFO bank (`ps_lfo:*`). So are context controls (above).
  // A note module may read its slot's own switch (Note Length releases latched notes): the composer's
  // `checkbox("bypass")` at the same path, one control (MIDI standard §8).
  // Only at the module's top level (`/name/bypass` standalone): in a group of its own it would be a
  // control of its own, never written.
  const slotBypass = (label: string, control: FaustUiItem) => label === 'bypass' && control.type === 'checkbox'
    && (manifest.kind === 'midi' || manifest.kind === 'generator') && (control.address ?? '').split('/').length === 3;
  for (const [label, control] of byLabel) {
    if (!bound.has(label) && !enginesControl(control) && !slotBypass(label, control)) report('dsp.controls', `the .dsp control "${label}" is not bound to any parameter`);
  }
  return issues;
}
