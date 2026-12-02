/**
 * Whether what floats (menus, popovers, dialogs) wears the user's theme. On the app's own page it
 * does, the same one the Studio's chrome wears; on a host page (root's feed) the host themes them.
 * Set once at boot by the app's own entry; its own module so the boot pulls in nothing else.
 */
let onOwnPage = false;

export function wearUserThemeOnFloats(): void {
  onOwnPage = true;
}

export const floatsWearUserTheme = (): boolean => onOwnPage;
