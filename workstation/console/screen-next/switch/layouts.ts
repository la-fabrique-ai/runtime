// The console's two layouts, by name: the old one (its first, default one) and the new one. The names are the ones
// `install.ts` writes (layouts/<name>.json) and Herdr keeps as the shown layout; a test compares them.
export const OLD_LAYOUT = "console";
export const NEW_LAYOUT = "console-next";
export const LAYOUTS: readonly string[] = [OLD_LAYOUT, NEW_LAYOUT];
