/**
 * @file sessionBridge.ts
 * @description The data manager's writes to the page's session record, which never break a load.
 * @version 1.0.0
 * @author 𝐵𝓇𝓊𝓃𝒶 𝒢𝓊𝒶𝓇𝓃𝒾𝑒𝓇𝒾
 * @license MIT
 * @date 2025-01-11
 */

import { resolveOrbiterSession, updateOrbiterSession } from '../../session/orbiterSession';

// ============================================================================
// Session Bridge Utilities
// ============================================================================

/**
 * Safely resolves the orbiter session without breaking on errors.
 * @param resolution - The resolution data
 * @param options - Additional options
 */
export function safeResolveSession(resolution: Record<string, unknown>, options: Parameters<typeof resolveOrbiterSession>[1]) {
    if (typeof window === 'undefined') return;
    try {
        resolveOrbiterSession(resolution, options);
    } catch {
        // Silent fail - session resolution is optional
    }
}

/**
 * Safely updates the orbiter session without breaking on errors.
 * @param patch - The update patch
 * @param options - Additional options
 */
export function safeUpdateSession(patch: Parameters<typeof updateOrbiterSession>[0], options: Parameters<typeof updateOrbiterSession>[1]) {
    if (typeof window === 'undefined') return;
    try {
        updateOrbiterSession(patch, options);
    } catch {
        // Silent fail - session updates are optional
    }
}
