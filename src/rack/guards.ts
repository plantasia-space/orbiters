/**
 * @file src/rack/guards.ts
 * @description The rack readers' shared type guards and clamps (one copy for `normalize`, `clipSet`,
 * `legacy`): what an unknown payload's values are, before a reader trusts them.
 */
export type Json = Record<string, unknown>;

export const isPlainObject = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value);
export const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
export const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export const clampTo = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));
