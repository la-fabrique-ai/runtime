// Le réglage `screens` d'un dépôt (T-232) : ce que le dépôt déclare de ses écrans, écrit par l'humain seul (forge project), validé en
// entier, jamais lu d'un dépôt ni d'une branche (un agent le changerait dans son propre diff pour éviter la règle). Il dit trois
// choses : les largeurs auxquelles chaque écran se capture, la commande qui capture, et les dossiers du dépôt qui sont « de l'écran ».
// L'hôte décide « ce ticket change un écran » sur les fichiers du diff de la pile et ce réglage, jamais sur le compte rendu d'un agent.
// Un dépôt sans `screens` garde le comportement d'avant : aucune capture n'est exigée.
export type ScreensSetting = { widths: number[]; command: string; dirs: string[] };

export const MAX_SCREEN_WIDTHS = 4;
export const MIN_SCREEN_WIDTH = 200;
export const MAX_SCREEN_WIDTH = 4096;
export const MAX_SCREEN_DIRS = 20;
export const MAX_SCREEN_DIR_BYTES = 200;
export const MAX_SCREEN_COMMAND_BYTES = 1000;

// Une commande de capture : une ligne de texte imprimable, non vide, 1000 octets au plus (la règle de la commande de CI).
export const isScreenCommand = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "" && Buffer.byteLength(v, "utf8") <= MAX_SCREEN_COMMAND_BYTES && !/[\u0000-\u001f\u007f]/.test(v);
export const isScreenWidth = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= MIN_SCREEN_WIDTH && v <= MAX_SCREEN_WIDTH;
export const isScreenWidths = (v: unknown): v is number[] =>
  Array.isArray(v) && v.length >= 1 && v.length <= MAX_SCREEN_WIDTHS && v.every(isScreenWidth) && new Set(v).size === v.length;
// Un dossier relatif du dépôt : des segments de [A-Za-z0-9._-], ni « / » en tête ou en queue, ni « . » ni « .. » ; 200 octets au plus.
export const isScreenDir = (v: unknown): v is string =>
  typeof v === "string" && v !== "" && Buffer.byteLength(v, "utf8") <= MAX_SCREEN_DIR_BYTES &&
  v.split("/").every((s) => /^[A-Za-z0-9._-]+$/.test(s) && s !== "." && s !== "..");
export const isScreenDirs = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length >= 1 && v.length <= MAX_SCREEN_DIRS && v.every(isScreenDir) && new Set(v).size === v.length;

// La première faute d'un réglage lu, ou null : le réglage n'est jamais lu à moitié.
export function screensProblem(v: unknown): string | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return "an object with widths, command and dirs";
  const extra = Object.keys(v).find((k) => !["widths", "command", "dirs"].includes(k));
  if (extra !== undefined) return "only widths, command and dirs";
  const s = v as Record<string, unknown>;
  if (!isScreenWidths(s.widths)) return `widths: 1 to ${MAX_SCREEN_WIDTHS} different whole numbers of pixels from ${MIN_SCREEN_WIDTH} to ${MAX_SCREEN_WIDTH}`;
  if (!isScreenCommand(s.command)) return `command: one line of text of at most ${MAX_SCREEN_COMMAND_BYTES} bytes`;
  if (!isScreenDirs(s.dirs)) return `dirs: 1 to ${MAX_SCREEN_DIRS} different folders of the repository, such as src/screens`;
  return null;
}

// Un réglage valide, ramené à sa forme (les dossiers sans « / » final : il est refusé plus haut) ; hors forme : lève avec la faute.
export function checkedScreens(v: unknown): ScreensSetting {
  const problem = screensProblem(v);
  if (problem !== null) throw new Error(problem);
  const s = v as ScreensSetting;
  return { widths: [...s.widths], command: s.command, dirs: [...s.dirs] };
}

// « Ce ticket change un écran » : un fichier du diff est dans un dossier déclaré (ou est ce dossier). Les chemins sont ceux que git
// donne, relatifs à la racine du dépôt. Sans réglage : jamais.
export function changesScreen(screens: ScreensSetting | undefined | null, files: readonly string[]): boolean {
  if (screens === undefined || screens === null) return false;
  return files.some((f) => screens.dirs.some((d) => f === d || f.startsWith(`${d}/`)));
}
