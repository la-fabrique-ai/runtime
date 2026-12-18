// Les variables d'environnement d'un dépôt pour la prévisualisation (T-46) : des fichiers (un emplacement dans
// le dépôt, ses variables) et des variables sans fichier, exportées à toutes les étapes et services. Des valeurs
// de test : l'hôte les garde chez lui (preview-env.json, mode 600), et seul le container d'aperçu les reçoit, le
// temps d'un lancement. L'emplacement vient de l'humain mais s'écrit dans un clone qu'un agent a rempli : relatif,
// sans `..`, sans `.git` ; les liens se refusent dans le container (containers/common/forge-preview-env).
import { z } from "zod";

// Un seul segment : lettres, chiffres, `.`, `_`, `-` ; ni `.` ni `..` ni `.git` (toute casse).
const segment = z.string().regex(/^[A-Za-z0-9._-]{1,100}$/).refine((s) => s !== "." && s !== ".." && s.toLowerCase() !== ".git", "no ., .. or .git");
export const envPath = z.string().max(200).refine((s) => s.split("/").every((x) => segment.safeParse(x).success),
  "a path inside the repository, such as apps/api/.env: no .., no .git, no leading or empty segment");

// Les noms de forge : le jeton de l'agent, l'identité, ses propres variables (comme parseDotenv, côté hôte).
const REFUSED = new Set(["CLAUDE_CODE_OAUTH_TOKEN", "HOME", "PATH", "USER"]);
const varName = z.string().max(100).regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "letters, digits and underscores, not starting with a digit")
  .refine((s) => !REFUSED.has(s) && !s.startsWith("FORGE_"), "this variable is forge's own");
// Une valeur : une ligne, sans caractère de contrôle ; écrite telle quelle (hors `${FORGE_PREVIEW_URL_<port>}`).
const value = z.string().max(2000).refine((s) => !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(s), "one line, without control characters");

export const envVar = z.strictObject({ name: varName, value });
const vars = z.array(envVar).max(100).refine((v) => new Set(v.map((x) => x.name)).size === v.length, "a variable is given twice");

export const previewEnvFile = z.strictObject({ path: envPath, vars });
export const previewEnvSchema = z.strictObject({
  files: z.array(previewEnvFile).max(10).refine((f) => new Set(f.map((x) => x.path)).size === f.length, "a file is given twice"),
  vars,
});
export type PreviewEnv = z.infer<typeof previewEnvSchema>;
export type PreviewEnvFile = z.infer<typeof previewEnvFile>;

// Un dépôt déclaré du projet : le nom devient une clé de fichier, jamais un chemin.
export const repositoryName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/, "a repository of the project");

export function parsePreviewEnv(v: unknown): { env: PreviewEnv } | { error: string } {
  const r = previewEnvSchema.safeParse(v);
  if (r.success) return { env: r.data };
  const i = r.error.issues[0];
  // Jamais la valeur fautive : elle peut être un secret mal rangé.
  return { error: i === undefined ? "the variables are malformed" : `${i.path.length ? i.path.map(String).join(".") + ": " : ""}${i.message}` };
}
