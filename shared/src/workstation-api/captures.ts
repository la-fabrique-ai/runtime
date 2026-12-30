// T-181.2 : ce que le poste lit des captures d'une QA (celles que l'hôte garde, host/src/container-api/captures.ts) : la liste du
// dernier dossier, un champ OPTIONNEL de `ticket.read`, et l'image qu'un verbe rend, UNE par son identifiant (`capture.read`).
// Rien d'ici n'est un chemin : l'identifiant est celui que l'hôte a tiré (24 caractères hexadécimaux, une forme fermée), la légende
// est un texte d'agent (nettoyé et borné par l'hôte, puis par le moteur qui la montre : ici aucune borne de texte, un texte long ne rend pas le champ illisible), l'image est une donnée reçue de l'hôte.
import { z } from "zod";
import { CAPTURES_MAX, CAPTURE_BYTES_MAX } from "../container-api/qa-captures.ts";

export const CAPTURE_ID = /^[0-9a-f]{24}$/;
export const captureId = z.string().regex(CAPTURE_ID, "a capture id, as `ticket.read` lists it (24 hexadecimal characters)");

// Une capture du dernier dossier. Le format est lu comme une chaîne : un format qu'un hôte plus récent ajouterait reste lisible.
export const captureItem = z.looseObject({
  id: captureId, format: z.string().max(16), caption: z.string(), subtask: z.string().max(64).nullable(),
  bytes: z.number().int().min(0).max(CAPTURE_BYTES_MAX), width: z.number().int().min(0).max(65_535), height: z.number().int().min(0).max(65_535),
  // T-232 (capacité `ticket.screens`), absent d'un hôte d'avant et d'une capture qui ne vise aucune maquette : le nom du fichier de la maquette
  // du brief, vérifié par l'hôte ; un texte seulement, jamais un chemin que le poste ouvre.
  mockup: z.string().max(100).optional(),
});

// Le champ `captures` de `ticket.read` : le dossier du dernier tour de la QA. `none` : pourquoi il n'y a aucune image (jamais un
// silence : `not-given` quand la QA n'a rien dit) ; `refused` : les images que l'hôte a refusées, avec la raison.
export const capturesField = z.looseObject({
  round: z.number().int().min(1), at: z.string().max(64),
  items: z.array(captureItem).max(CAPTURES_MAX * 2),
  refused: z.array(z.looseObject({ label: z.string(), reason: z.string() })).max(CAPTURES_MAX * 4),
  none: z.looseObject({ reason: z.string(), note: z.string() }).nullable(),
});

// L'image rendue par `capture.read` : ses octets en base64 (jamais plus de CAPTURE_BYTES_MAX avant l'encodage : la garde le borne,
// et l'hôte le revérifie avant de lire). Le poste ne l'écrit sous un nom que de l'identifiant.
export const captureReadResult = z.looseObject({
  id: captureId, format: z.string().max(16), bytes: z.number().int().min(0).max(CAPTURE_BYTES_MAX),
  width: z.number().int().min(0), height: z.number().int().min(0),
  data: z.string().max(Math.ceil(CAPTURE_BYTES_MAX / 3) * 4),
});
