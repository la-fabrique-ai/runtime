// The colours of the new console, at one place. « Sense » colours come from a reason's meaning (page « À vous »), never from a text.
export const COLORS = {
  rail: "#0E1117", menu: "#131720", page: "#171B24", card: "#1C2029", line: "#262B36", lineSoft: "#20242E",
  text: "#E8EBF0", muted: "#9AA3B0", faint: "#6F7886", accent: "#5B5BF0", accentSoft: "#242852", accentText: "#B9BBFF",
  alert: "#D64545", warning: "#E0A458", ok: "#4CC38A", shape: "#222733", terminal: "#0B0D12",
} as const;

/** The colour of a meaning: what a row asks of the human (the question, the validation, the review, the merge, the alert, what is held). Chosen by the reason's code only. */
export const TONES = {
  question: { fg: "#7FB2FF", bg: "#1B2A44" },
  validate: { fg: "#B9BBFF", bg: "#242852" },
  review: { fg: "#4CC38A", bg: "#16322A" },
  merge: { fg: "#7BD88F", bg: "#173020" },
  alert: { fg: "#FF8A80", bg: "#3A1B1E" },
  held: { fg: "#E0A458", bg: "#352A17" },
  neutral: { fg: "#9AA3B0", bg: "#222733" },
} as const;
export type Tone = keyof typeof TONES;

/** The font of code and of a path (the one the old console uses for its keys and its paths). */
export const MONO = "JetBrains Mono";
