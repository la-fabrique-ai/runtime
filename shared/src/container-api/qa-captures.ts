// T-181 : les captures qu'une QA dépose avec son dossier. Le contrat entre l'hôte qui les garde (host/src/container-api/captures.ts)
// et ceux qui les lisent (la lecture d'un ticket, la console, `forge fetch`). Les bornes sont celles de l'hôte : l'agent ne les
// vérifie pas, il les subit. Rien d'ici n'entre dans git ; l'image n'est jamais décodée en entier, ni redimensionnée.

// Au plus 12 images par dossier ; une image d'au plus 1 Mio (le canal de l'API porte une requête de 2 Mio, et une image y
// voyage en base64 : 1 Mio en fait 1,4) ; au plus 8 Mio pour tout ce qu'un ticket garde d'un tour ; 4096 px de côté (une
// capture de la console fait 1440 x 900 et pèse environ 135 Ko).
export const CAPTURES_MAX = 12;
export const CAPTURE_BYTES_MAX = 1_048_576;
export const CAPTURES_TICKET_BYTES_MAX = 8_388_608;
export const CAPTURE_SIDE_MAX = 4096;
// Une légende : une ligne, 120 caractères au plus ; le nom d'un fichier tel que l'agent l'a écrit n'est qu'une étiquette
// de refus (60 caractères au plus).
export const CAPTION_MAX = 120;
export const LABEL_MAX = 60;

export const CAPTURE_FORMATS = ["png", "jpeg"] as const;
export type CaptureFormat = (typeof CAPTURE_FORMATS)[number];

// Pourquoi un dossier n'a pas de capture (une liste fermée) : le changement ne touche pas d'interface ; l'exécuteur n'a pas de
// quoi en prendre ; la prise a échoué ; la QA n'a rien dit (jamais un silence : l'hôte pose alors `not-given`).
export const NONE_REASONS = ["no-interface", "no-tool", "failed", "not-given"] as const;
export type NoneReason = (typeof NONE_REASONS)[number];
export const NONE_NOTE_MAX = 200;

// Ce que `forge-team` refuse lui-même, avant d'envoyer (il est le seul à voir le disque de l'exécuteur) : une liste fermée,
// que l'hôte traduit en sa propre phrase.
export const CLIENT_REFUSALS = ["not-a-regular-file", "outside-the-folder", "unreadable", "too-heavy"] as const;
export type ClientRefusal = (typeof CLIENT_REFUSALS)[number];

// Une capture gardée. `id` et le nom du fichier gardé sont choisis par l'hôte ; `subtask` est une sous-tâche du ticket, ou null.
// `mockup` (T-232, optionnel) : le nom du fichier de la maquette du brief que la capture vise, gardé seulement s'il est un fichier
// des briefs du ticket (jamais un chemin ni un lien) ; absent d'un dossier d'avant et d'une capture qui n'en vise aucune.
export type CaptureEntry = {
  id: string; format: CaptureFormat; caption: string; subtask: string | null; bytes: number; width: number; height: number; mockup?: string;
};
// Un nom de fichier de maquette : des lettres, chiffres, espace, point, tiret et tiret bas ; ni « / », ni « : », ni point en tête.
export const MOCKUP_NAME_MAX = 100;
export const MOCKUP_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._ -]{0,99}$/;
// Une image refusée : son étiquette (nettoyée) et la raison, une phrase de l'hôte.
export type CaptureRefusal = { label: string; reason: string };

// Le dossier d'images du dernier tour de QA d'un ticket, `index.json` du dossier du ticket : un tour neuf le remplace.
// `round` compte les tours (1, 2, …) ; `at` est l'instant où l'hôte l'a gardé. `none` dit pourquoi il n'y a aucune image
// (jamais présent quand `captures` n'est pas vide).
export type CaptureRecord = {
  round: number; at: string; captures: CaptureEntry[]; refused: CaptureRefusal[];
  none: { reason: NoneReason; note: string } | null;
  // `screenUnseen` (T-232, optionnel) : posé par l'hôte seul, quand le ticket change un écran (les fichiers du diff, le réglage `screens`
  // du dépôt) et que la QA a rendu `none` avec `no-tool` ou `failed` : l'écran n'a pas été regardé. Jamais posé par un texte libre.
  screenUnseen?: true;
};
