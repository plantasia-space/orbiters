/**
 * @file Transformations.ts
 * @description Provides transformation functions for non-linear parameter mappings.
 * Each transformation includes an `inputTransform` and an `outputTransform`.
 * 
 * @version 2.0.0
 * @autor 𝐵𝓇𝓊𝓃𝒶 𝒢𝓊𝒶𝓇𝓃𝒾𝑒𝓇𝒾
 * @license MIT
 * @date 2024-12-08
 * @example
 * // Example of using the linear transformation with ParameterManager
 * import { linear } from './Transformations';
 * import { ParameterManager } from './ParameterManager';
 * 
 * const paramManager = new ParameterManager();
 * 
 * paramManager.addParameter(
 *   'volume',
 *   0.5, // Initial normalized value
 *   0,   // Min raw value
 *   100, // Max raw value
 *   true, // isBidirectional
 *   linear.inverse, // inputTransform
 *   linear.forward // outputTransform
 * );
 */

export interface Transformation {
  /** Transforms a raw value to a normalized value. */
  forward: (x: number) => number;
  /** Transforms a normalized value back to a raw value. */
  inverse: (normalized: number) => number;
}

/**
 * Linear transformation (identity).
 * Suitable for parameters where linear scaling is appropriate.
 * 
 * @memberof CoreModule 

 * @property {function(number): number} forward - Returns the input value unchanged.
 * @property {function(number): number} inverse - Returns the input value unchanged.
 */
export const linear: Transformation = {
  forward: (x) => x,
  inverse: (normalized) => normalized,
};
