export const NAV_BREAKPOINT = 1268;
export const MOBILE_LANDSCAPE_MIN_WIDTH = 1120;

export const NavViewportState = Object.freeze({
  DESKTOP: 'desktop',
  MOBILE_LANDSCAPE: 'mobileLandscape',
  MOBILE_PORTRAIT: 'mobilePortrait',
} as const);

export type NavViewportStateValue = (typeof NavViewportState)[keyof typeof NavViewportState];

export function computeNavViewportState(width: unknown, height: unknown): NavViewportStateValue {
  const viewportWidth = Number(width) || 0;
  const viewportHeight = Number(height) || 0;

  if (viewportWidth >= NAV_BREAKPOINT) {
    return NavViewportState.DESKTOP;
  }

  const isLandscape = viewportWidth > viewportHeight;
  if (isLandscape && viewportWidth >= MOBILE_LANDSCAPE_MIN_WIDTH) {
    return NavViewportState.MOBILE_LANDSCAPE;
  }

  return NavViewportState.MOBILE_PORTRAIT;
}

export function isMobileState(state: unknown): boolean {
  return state === NavViewportState.MOBILE_LANDSCAPE || state === NavViewportState.MOBILE_PORTRAIT;
}
