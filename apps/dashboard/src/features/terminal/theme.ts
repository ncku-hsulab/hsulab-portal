import type { ITheme } from "@xterm/xterm";

/**
 * Terminal colours: one dark theme in both appearances (the terminal stays dark). The background
 * is also set in styles.css, so the first frame already has it. Every ANSI colour keeps at least
 * 4.5:1 against its background, except black, which programs use as the background itself.
 */

/** The terminal is dark in both appearances (the key bar and header match it). */
export const terminalTheme: ITheme = {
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

/** Search highlights, readable on the terminal background. */
export const searchDecorations = {
  matchBackground: "#5a5230",
  matchBorder: "#8a7a3a",
  matchOverviewRuler: "#e8c46a",
  activeMatchBackground: "#8a6d1f",
  activeMatchBorder: "#e8c46a",
  activeMatchColorOverviewRuler: "#f4d892",
};

export const FONT_FAMILY =
  'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", "PingFang TC", "Noto Sans Mono CJK TC", monospace';

/** 字級 in px: whole steps from the smallest to the largest. Touch: pinch or the menu's − / + step by one. */
export const FONT_MIN = 10;
export const FONT_MAX = 20;
/** The phone default and the desktop default. */
export const FONT_DEFAULT_TOUCH = 12;
export const FONT_DEFAULT = 14;

export const clampFont = (size: number) => Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(size)));
