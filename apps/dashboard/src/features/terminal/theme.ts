import type { ITheme } from "@xterm/xterm";

/**
 * Terminal colours for the light and dark appearance (prefers-color-scheme). The background is
 * also set in styles.css, so the first frame already has it. Every ANSI colour keeps at least
 * 4.5:1 against its background, except black on dark and white on light, which programs use
 * as the background itself.
 */

export const lightTheme: ITheme = {
  background: "#ffffff",
  foreground: "#191c18",
  cursor: "#213c2e",
  cursorAccent: "#ffffff",
  selectionBackground: "#cfe0d0",
  selectionInactiveBackground: "#e3ebe3",
  black: "#191c18",
  red: "#b3261e",
  green: "#2e6b42",
  yellow: "#7f5208",
  blue: "#2a5f8f",
  magenta: "#7a4a8c",
  cyan: "#1f6670",
  white: "#d9d7ce",
  brightBlack: "#5f645b",
  brightRed: "#a1221b",
  brightGreen: "#25603a",
  brightYellow: "#6e4706",
  brightBlue: "#24557f",
  brightMagenta: "#6b3f7c",
  brightCyan: "#195a63",
  brightWhite: "#ebeae3",
  scrollbarSliderBackground: "rgba(25, 28, 24, 0.18)",
  scrollbarSliderHoverBackground: "rgba(25, 28, 24, 0.3)",
  scrollbarSliderActiveBackground: "rgba(25, 28, 24, 0.4)",
};

export const darkTheme: ITheme = {
  background: "#1f231e",
  foreground: "#f0efe8",
  cursor: "#cdf04f",
  cursorAccent: "#1f231e",
  selectionBackground: "#44523f",
  selectionInactiveBackground: "#363d34",
  black: "#2b302a",
  red: "#ff8a7f",
  green: "#8fd19e",
  yellow: "#e8c46a",
  blue: "#8cbcf0",
  magenta: "#d4a5e6",
  cyan: "#7fd0d6",
  white: "#e3e1d9",
  brightBlack: "#8f938a",
  brightRed: "#ffaba2",
  brightGreen: "#b0e3bb",
  brightYellow: "#f4d892",
  brightBlue: "#b0d2f6",
  brightMagenta: "#e3c2ef",
  brightCyan: "#a6e2e6",
  brightWhite: "#f6f5f0",
  scrollbarSliderBackground: "rgba(240, 239, 232, 0.2)",
  scrollbarSliderHoverBackground: "rgba(240, 239, 232, 0.32)",
  scrollbarSliderActiveBackground: "rgba(240, 239, 232, 0.42)",
};

/** Search highlights, readable on either background. */
export const searchDecorations = (dark: boolean) => ({
  matchBackground: dark ? "#5a5230" : "#f7ecd6",
  matchBorder: dark ? "#8a7a3a" : "#e0c48a",
  matchOverviewRuler: dark ? "#e8c46a" : "#97600f",
  activeMatchBackground: dark ? "#8a6d1f" : "#f0c766",
  activeMatchBorder: dark ? "#e8c46a" : "#97600f",
  activeMatchColorOverviewRuler: dark ? "#f4d892" : "#7f5208",
});

export const FONT_FAMILY =
  'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", "PingFang TC", "Noto Sans Mono CJK TC", monospace';

/** 字級 in px: whole steps from the smallest to the largest. Touch: pinch or the menu's − / + step by one. */
export const FONT_MIN = 10;
export const FONT_MAX = 20;
/** The phone default and the desktop default. */
export const FONT_DEFAULT_TOUCH = 12;
export const FONT_DEFAULT = 14;

export const clampFont = (size: number) => Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(size)));
