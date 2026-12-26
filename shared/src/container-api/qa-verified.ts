// Ce que la QA a vérifié (T-148) : une ligne par vérification (une commande lancée, un parcours exercé, une lecture), que le
// rapport d'une QA rend à chaque passage, accord ou refus. Un champ optionnel du rapport, à côté de `ran` et de `review` (qui
// restent : une console plus ancienne les lit). Des textes d'agent : bornés, montrés comme des données, refusés s'ils portent un
// secret ; ils n'approuvent rien et ne lancent rien. L'hôte en contrôle la forme au `done` (host/src/container-api/qa-verified.ts),
// l'orchestrateur la relit et garde le relevé cumulé du ticket (shared/src/ticket/qa-record.ts).

// Ce qu'une ligne couvre : « repo » (tout le dépôt : une commande de test, un parcours de l'application) ou la liste des fichiers
// et dossiers (un dossier finit par `/`) qu'une lecture a couverts. Une lecture qui ne sait pas dire ce qu'elle couvre dit « repo ».
export const COVERS_REPO = "repo";
export type VerifiedCovers = typeof COVERS_REPO | string[];
export const VERIFIED_RESULTS = ["pass", "fail", "not-run"] as const;
export type VerifiedResult = (typeof VERIFIED_RESULTS)[number];
export type QaVerifiedLine = { text: string; result: VerifiedResult; commit: string; covers: VerifiedCovers };

// Les bornes, en octets pour un texte : l'hôte les applique au `done`, l'orchestrateur les relit.
export const VERIFIED_LINES_MAX = 40;
export const VERIFIED_TEXT_MAX = 300;
export const VERIFIED_COVERS_MAX = 10;
export const VERIFIED_PATH_MAX = 200;
// Un chemin : sans caractère de contrôle, sans glob, ni absolu, ni segment `..` ou `.`, ni segment vide (`a//b`).
export const VERIFIED_PATH = /^(?!\/)(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!.*\/\/)[A-Za-z0-9._@+\-/ ]{1,200}$/;
