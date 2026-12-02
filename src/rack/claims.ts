// "One parameter, at most one axis" — the rule of the stored rack format. Pure; see constants.ts.
//
// Scope of the rule: within a body. An axis reaches only its own dimension's racks and slot ids are
// unique across the record, so for slot parameters per-body is the same as per-dimension. The Star's
// fixed targets (the mixer, the other bodies' axes) are body-wide, so each may be claimed by one
// axis across ALL Star dimensions. The World's Ring is the exception: each World dimension drives it
// while it shows, so the Ring's knobs and power are claimed per dimension.

import { AXIS_KEYS, TRANSPORT_TARGET, type AxisKey, type BodyKey, type DimensionId } from './constants';
import { claimKeyOf } from './targets';
import type { RackBody, RackRecord } from './types';

/** One axis mapping, as the claim it makes on `module.parameter`. */
export interface AxisClaim {
  dimensionId: DimensionId;
  axis: AxisKey;
  index: number;
  module: string;
  parameter: string;
}

/** A claim on something another claim already owns. */
export interface DoubleClaim extends AxisClaim {
  ownedBy: AxisClaim;
}

/** Every claim in a normalized body (rack.bodies.world | moon | star), in record order. */
export function listClaims(body: RackBody | null | undefined): AxisClaim[] {
  const claims: AxisClaim[] = [];
  if (!body || !Array.isArray(body.dimensions)) return claims;
  for (const dimension of body.dimensions) {
    for (const axis of AXIS_KEYS) {
      const mappings = dimension.axes?.[axis]?.mappings || [];
      mappings.forEach((mapping, index) => {
        claims.push({ dimensionId: dimension.id, axis, index, module: mapping.module, parameter: mapping.parameter });
      });
    }
  }
  return claims;
}

/**
 * Who already owns `module.parameter` in this body? The capability `precheck` for "assign a
 * mapping" asks this first and refuses (or offers a move) when it answers non-null.
 * `module` is a slot id, `mixer`, or a body axis ref (`world.I`).
 */
export function findAxisClaim(
  rack: RackRecord | null | undefined,
  bodyKey: BodyKey,
  module: string,
  parameter: string,
): AxisClaim | null {
  const body = rack?.bodies?.[bodyKey];
  return listClaims(body).find((claim) => claim.module === module && claim.parameter === parameter) || null;
}

/** Claims beyond the first for any `module.parameter` — i.e. the violations. */
export function findDoubleClaims(body: RackBody | null | undefined): DoubleClaim[] {
  const owners = new Map<string, AxisClaim>();
  const duplicates: DoubleClaim[] = [];
  for (const claim of listClaims(body)) {
    const key = claimKeyOf(claim);
    const owner = owners.get(key);
    if (owner) {
      duplicates.push({ ...claim, ownedBy: owner });
    } else {
      owners.set(key, claim);
    }
  }
  return duplicates;
}

/** One toggle mapping, as the claim it makes on a switch (`module.parameter`). */
export interface ToggleClaim {
  dimensionId: DimensionId;
  /** Which of the dimension's toggle lines. */
  line: number;
  axis: AxisKey;
  index: number;
  module: string;
  parameter: string;
}

export interface DoubleToggleClaim extends ToggleClaim {
  ownedBy: ToggleClaim;
}

/**
 * Every switch claim in a body, in record order. "One switch, at most one toggle" holds per body, as
 * for axes; a toggle reaches only its own dimension's racks, so that is also per dimension.
 */
export function listToggleClaims(body: RackBody | null | undefined): ToggleClaim[] {
  const claims: ToggleClaim[] = [];
  if (!body || !Array.isArray(body.dimensions)) return claims;
  for (const dimension of body.dimensions) {
    (dimension.toggles ?? []).forEach((toggles, line) => {
      for (const axis of AXIS_KEYS) {
        (toggles?.[axis]?.mappings ?? []).forEach((mapping, index) => {
          claims.push({ dimensionId: dimension.id, line, axis, index, module: mapping.module, parameter: mapping.parameter });
        });
      }
    });
  }
  return claims;
}

/** Which toggle already flips `module.parameter` in this body, if any. */
export function findToggleClaim(
  rack: RackRecord | null | undefined,
  bodyKey: BodyKey,
  module: string,
  parameter: string,
): ToggleClaim | null {
  return listToggleClaims(rack?.bodies?.[bodyKey]).find((claim) => claim.module === module && claim.parameter === parameter) || null;
}

/** Switch claims beyond the first for any `module.parameter`. */
export function findDoubleToggleClaims(body: RackBody | null | undefined): DoubleToggleClaim[] {
  const owners = new Map<string, ToggleClaim>();
  const duplicates: DoubleToggleClaim[] = [];
  for (const claim of listToggleClaims(body)) {
    const key = claimKeyOf(claim);
    const owner = owners.get(key);
    if (owner) duplicates.push({ ...claim, ownedBy: owner });
    else owners.set(key, claim);
  }
  return duplicates;
}

/** A toggle on a parameter an axis already drives. */
export interface CrossClaim extends ToggleClaim {
  ownedBy: AxisClaim;
}

/**
 * Toggle claims on a parameter one of the body's axes also drives. One parameter has one driver of
 * either kind (two writers would fight), so each of these is a violation, like a double claim.
 */
export function findCrossClaims(body: RackBody | null | undefined): CrossClaim[] {
  const owners = new Map<string, AxisClaim>();
  for (const claim of listClaims(body)) {
    const key = claimKeyOf(claim);
    if (!owners.has(key)) owners.set(key, claim);
  }
  const crossed: CrossClaim[] = [];
  for (const claim of listToggleClaims(body)) {
    const owner = owners.get(claimKeyOf(claim));
    if (owner) crossed.push({ ...claim, ownedBy: owner });
  }
  return crossed;
}

/** A toggle's claim on a transport button, and the body it sits in. */
export interface TransportClaim extends ToggleClaim {
  body: BodyKey;
}

export interface DoubleTransportClaim extends TransportClaim {
  ownedBy: TransportClaim;
}

/**
 * Claims on a transport button beyond the first made by ANOTHER body. The voice has one transport, so a
 * button belongs to one toggle in the whole record, not one per body; two in one body are the body's own
 * double claim (`findDoubleToggleClaims`) and are not repeated here.
 */
export function findDoubleTransportClaims(
  bodies: Readonly<Partial<Record<BodyKey, RackBody | null | undefined>>>,
): DoubleTransportClaim[] {
  const owners = new Map<string, TransportClaim>();
  const duplicates: DoubleTransportClaim[] = [];
  for (const body of ['world', 'moon', 'star'] as const) {
    for (const claim of listToggleClaims(bodies[body])) {
      if (claim.module !== TRANSPORT_TARGET) continue;
      const here: TransportClaim = { ...claim, body };
      const owner = owners.get(claim.parameter);
      if (!owner) owners.set(claim.parameter, here);
      else if (owner.body !== body) duplicates.push({ ...here, ownedBy: owner });
    }
  }
  return duplicates;
}
