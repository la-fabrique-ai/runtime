// La complétion de la machine de l'humain : une copie de celle de l'hôte (commands/completion.ts),
// jusqu'au chantier 3 (décision 5). Le même script, le chemin de son propre cli/forge. Sur cette
// machine il n'y a pas d'Incus : `repos` n'y a jamais rien listé, et n'importe pas le code de
// l'hôte qui lit les containers (plan des sous-projets, écart 7).
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Context } from "../../../shared/src/system/context.ts";
import { ForgeError } from "../../../shared/src/system/context.ts";

const USAGE = "Usage: forge completion bash|repos";

// Chemin absolu du shim `cli/forge`. import.meta.url designe forge.ts ;
// le shim est son voisin, et c'est lui l'executable.
export const FORGE_BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "cli", "forge");

// La fonction emise appelle forge par CHEMIN ABSOLU, jamais par son nom. Un
// `eval "$(forge completion bash)"` place dans un .bashrc avant la ligne qui
// definit l'alias (ou qui ajoute forge au PATH) ne produit rien du tout, et
// `eval ""` ne definit aucune fonction : la complétion retombe alors
// silencieusement sur les noms de fichiers. Ancrer le chemin supprime cette
// dependance a l'ordre, et rend la fonction independante de la maniere dont
// `forge` est resolu au moment de la complétion.
export function completionScript(forgeBin: string): string {
  return `_forge_completions() {
  local cur cmd
  cur="\${COMP_WORDS[COMP_CWORD]}"
  cmd="\${COMP_WORDS[1]}"

  if [ "$COMP_CWORD" -eq 1 ]; then
    COMPREPLY=($(compgen -W "setup stop delete list egress image team pilot api completion" -- "$cur"))
    return
  fi

  case "$cmd" in
    stop|delete)
      case "$COMP_CWORD" in
        2) COMPREPLY=($(compgen -W "$(${forgeBin} completion repos 2>/dev/null)" -- "$cur")) ;;
        3) COMPREPLY=($(compgen -W "--force" -- "$cur")) ;;
      esac
      ;;
    egress)
      case "$COMP_CWORD" in
        2) COMPREPLY=($(compgen -W "log $(${forgeBin} completion repos 2>/dev/null)" -- "$cur")) ;;
        3)
          if [ "\${COMP_WORDS[2]}" = "log" ]; then
            COMPREPLY=($(compgen -W "$(${forgeBin} completion repos 2>/dev/null)" -- "$cur"))
          else
            COMPREPLY=($(compgen -W "strict open" -- "$cur"))
          fi
          ;;
      esac
      ;;
    image)      [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W "build" -- "$cur")) ;;
    api)        [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W "serve" -- "$cur")) ;;
    team)       [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W "converge assign release status sync" -- "$cur")) ;;
    completion) [ "$COMP_CWORD" -eq 2 ] && COMPREPLY=($(compgen -W "bash repos" -- "$cur")) ;;
  esac
  return 0
}
complete -F _forge_completions forge`;
}

export async function cmdCompletion(
  ctx: Context,
  sub: string | undefined,
): Promise<number> {
  if (sub === "bash") {
    ctx.out(completionScript(FORGE_BIN));
    return 0;
  }

  // Aucun container ici : rien à lister, comme quand l'hôte n'en a aucun.
  if (sub === "repos") return 0;

  throw new ForgeError(USAGE);
}
