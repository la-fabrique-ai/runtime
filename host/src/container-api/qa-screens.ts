// T-232 : « ce ticket change un écran », décidé par l'hôte sur les FICHIERS DU DIFF de la pile contre sa base et sur le réglage
// `screens` du dépôt (shared/src/config/screens.ts) : jamais sur le compte rendu d'un développeur ni sur un texte de la QA. Le diff
// se lit dans le miroir d'équipe (git de l'hôte, sans configuration, chemins littéraux, sortie bornée) ; un git qui ne répond pas ne
// dit rien (null) : l'hôte ne marque alors rien et ne refuse rien.
import { changesScreen, type ScreensSetting } from "../../../shared/src/config/screens.ts";
import type { Context } from "../../../shared/src/system/context.ts";
import { HOST_GIT_CWD } from "../services/git/mirror.ts";

const GIT_MS = 20_000;
const OUTPUT_MAX = 4 * 1024 * 1024;
const FULL_SHA = /^[0-9a-f]{40,64}$/;

// Les fichiers que la pile change : entre l'endroit où `tip` se sépare de `baseTip` et `tip`. Les deux sont des commits que l'appelant a lus
// dans les miroirs. `originObjects` : les objets du miroir d'origine, où vit la base. null quand git ne répond pas.
export async function stackFiles(ctx: Context, team: string, originObjects: string, baseTip: string, tip: string): Promise<string[] | null> {
  const env = {
    GIT_TERMINAL_PROMPT: "0", GIT_LITERAL_PATHSPECS: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ALTERNATE_OBJECT_DIRECTORIES: originObjects,
  };
  const git = (...args: string[]) => ctx.exec(["git", `--git-dir=${team}`, ...args], { cwd: HOST_GIT_CWD, env, timeoutMs: GIT_MS, maxOutputBytes: OUTPUT_MAX });
  const fork = await git("merge-base", baseTip, tip);
  const from = fork.stdout.trim();
  if (fork.code !== 0 || fork.timedOut || fork.tooLarge || !FULL_SHA.test(from)) return null;
  const diff = await git("diff", "--name-only", "--no-renames", "-z", from, tip);
  if (diff.code !== 0 || diff.timedOut || diff.tooLarge) return null;
  return diff.stdout.split("\0").filter((x) => x !== "");
}

// La décision : vrai quand un fichier du diff est sous un dossier d'écran déclaré ; null quand le diff n'a pas pu être lu.
export async function stackChangesScreen(
  ctx: Context, screens: ScreensSetting | undefined, team: string, originObjects: string, baseTip: string, tip: string,
): Promise<boolean | null> {
  if (screens === undefined) return false;
  const files = await stackFiles(ctx, team, originObjects, baseTip, tip);
  return files === null ? null : changesScreen(screens, files);
}
