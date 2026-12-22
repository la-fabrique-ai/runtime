// Le contrat de la vérification de CI entre l'hôte et l'orchestrateur (T-127) : ce que rendent les verbes
// `ci-run` et `ci-result`, et le nettoyage de la sortie de la commande. L'hôte lance la commande du réglage
// `ci` du dépôt dans un exécuteur libre, sans agent, et en établit le résultat sur le code de sortie ; l'orchestrateur
// ne fait que le lire. Rien ici n'importe autre chose que `node:*` et
// `safe-text/title.ts` (copié dans le contrôle avec ce dossier, sans import lui-même).
import { INVISIBLE } from "../safe-text/title.ts";

export const CI_OUTCOMES = ["green", "red", "unverified"] as const;
// `green` : la commande est sortie en 0 ; `red` : elle est sortie en échec, dans le temps ; `unverified` : elle n'a
// rien prouvé (`reason` dit pourquoi). Seul `red` justifie un correctif.
export type CiOutcome = (typeof CI_OUTCOMES)[number];
// `timeout` : le temps du réglage est dépassé ; `breakdown` : l'exécuteur, git ou l'installation de la branche
// ont failli, deux fois de suite.
export const CI_REASONS = ["timeout", "breakdown"] as const;
export type CiReason = (typeof CI_REASONS)[number];

// La fin de la sortie que l'hôte garde pour un correctif : la dernière partie, au plus cette taille en octets.
export const CI_OUTPUT_MAX = 6000;

// `tip` : le commit de la branche que la commande a lancée ; `exitCode` : celui de la commande (null : elle n'en a pas rendu) ;
// `output` : la fin de sa sortie, nettoyée (vide pour un vert) ; `seconds` : la durée mesurée dans l'exécuteur ;
// `finishedAt` : un instant ISO 8601 de l'hôte. `reason` n'est non null que pour `unverified`.
export type CiResult = {
  repository: string; branch: string; tip: string; outcome: CiOutcome; reason: CiReason | null;
  exitCode: number | null; output: string; seconds: number; finishedAt: string;
};

// Ce que dit l'hôte d'une branche : rien (aucune vérification gardée ni en cours pour ce commit et ce réglage), en
// cours, ou finie.
export type CiState = { state: "none" } | { state: "running" } | { state: "done"; result: CiResult };

const RESULT_KEYS = ["repository", "branch", "tip", "outcome", "reason", "exitCode", "output", "seconds", "finishedAt"];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const hasExactly = (o: Record<string, unknown>, keys: string[]): boolean =>
  Object.keys(o).length === keys.length && keys.every((k) => k in o);

// Lit un résultat tel que l'hôte l'écrit ; null quand la forme n'est pas la sienne (une dérive est bruyante chez l'appelant).
export function parseCiResult(v: unknown): CiResult | null {
  if (!isObj(v) || !hasExactly(v, RESULT_KEYS)) return null;
  const str = (x: unknown): x is string => typeof x === "string";
  const count = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
  if (!str(v.repository) || !str(v.branch) || !str(v.tip) || !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(v.tip)) return null;
  if (!(CI_OUTCOMES as readonly unknown[]).includes(v.outcome)) return null;
  if (v.reason !== null && !(CI_REASONS as readonly unknown[]).includes(v.reason)) return null;
  if ((v.outcome === "unverified") !== (v.reason !== null)) return null;
  if (!(v.exitCode === null || (typeof v.exitCode === "number" && Number.isSafeInteger(v.exitCode)))) return null;
  if (!str(v.output) || Buffer.byteLength(v.output, "utf8") > CI_OUTPUT_MAX + 16) return null;
  if (!count(v.seconds) || !str(v.finishedAt) || !Number.isFinite(Date.parse(v.finishedAt))) return null;
  // Un vert n'a ni code d'échec ni sortie : ce qu'un autre programme écrirait ici n'est pas le résultat de l'hôte.
  if (v.outcome === "green" && (v.exitCode !== 0 || v.output !== "")) return null;
  if (v.outcome === "red" && (v.exitCode === null || v.exitCode === 0)) return null;
  return v as unknown as CiResult;
}

export function parseCiState(v: unknown): CiState | null {
  if (!isObj(v)) return null;
  if ((v.state === "none" || v.state === "running") && hasExactly(v, ["state"])) return { state: v.state };
  if (v.state === "done" && hasExactly(v, ["state", "result"])) {
    const result = parseCiResult(v.result);
    return result === null ? null : { state: "done", result };
  }
  return null;
}

const MASK = "[removed]";
// La sortie d'une commande que le code du ticket peut écrire, donnée à une mission de correctif comme une donnée :
// sans séquence d'échappement ni caractère de contrôle (hors saut de ligne et tabulation), sans secret que forge a
// donné, sans caractère qui change le sens de lecture (bidirectionnel, largeur nulle), et bornée à `max` octets, les
// derniers, sur une limite de ligne. `[…]` en tête dit qu'il manque le début.
export function cleanCiOutput(raw: string, secrets: readonly string[], max: number = CI_OUTPUT_MAX): string {
  let t = raw
    // Les séquences OSC (titre, lien), CSI (couleur, curseur) et les autres échappements, avant les caractères de contrôle.
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g, "")
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]?/g, "")
    .replace(/\u001b[@-Z\\-_]?/g, "")
    // Un retour chariot redessine une ligne (barre de progression) : la ligne devient une ligne.
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/[​-‏‪-‮⁠-⁤⁦-⁩﻿�]/g, "")
    // La classe d'invisibles du dépôt (étiquettes Unicode, sélecteurs de variation…) : INVISIBLE, pas HIDDEN, qui
    // retirerait aussi le saut de ligne et la tabulation.
    .replace(INVISIBLE, "");
  for (const s of secrets) if (s !== "") t = t.split(s).join(MASK);
  t = t.replace(/\n{3,}/g, "\n\n").trim();
  if (Buffer.byteLength(t, "utf8") <= max) return t;
  // Les derniers octets, repris à une limite de caractère puis de ligne.
  const tail = Buffer.from(t, "utf8").subarray(-max).toString("utf8").replace(/^�+/, "");
  const nl = tail.indexOf("\n");
  const kept = nl >= 0 && nl < tail.length - 1 ? tail.slice(nl + 1) : tail;
  return `[…]\n${kept}`;
}
