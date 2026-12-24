// Le script de préparation d'un projet, pour les tests de l'hôte (T-169) : un dossier de l'humain, son archive écrite comme
// le poste l'écrira, et la règle de l'exécution (le faux `incus` répond à l'appel du script par la ligne au nonce).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeArchive } from "../../shared/src/workstation-api/briefs-archive.ts";
import { installPrepareArchive, type PrepareScript } from "../../host/src/services/project/prepare-script.ts";
import type { ExecRule } from "./fake-context.ts";

// Pose le script du projet dans le dossier de configuration de l'hôte (sous `scratch`, un dossier du test).
export function installScript(scratch: string, files: Record<string, string>): PrepareScript {
  const src = join(scratch, `script-${Math.random()}`);
  for (const [p, data] of Object.entries(files)) {
    mkdirSync(join(src, p, ".."), { recursive: true });
    writeFileSync(join(src, p), data);
  }
  const tar = join(scratch, `${Math.random()}.tar`);
  writeArchive(tar, src, Object.keys(files));
  return installPrepareArchive(tar).script;
}

// Ce que le faux script rend, par exécuteur : son code de sortie, sa sortie, ses secondes ; `cut` : l'appel est coupé (délai de l'hôte).
export type Played = { code?: number; output?: string; seconds?: number; cut?: boolean; wrongCode?: boolean };

// La règle qui répond à l'appel du script d'un exécuteur (la ligne au nonce de la CI) ; `ran` reçoit les noms joués, dans l'ordre.
export function scriptRule(play: (executor: string) => Played, ran: string[] = []): ExecRule {
  return {
    match: "forge-prepare-",
    reply: (argv) => {
      const nonce = argv.find((a) => a.startsWith("forge-prepare-"))!;
      const executor = argv[argv.indexOf("exec") + 1]!;
      ran.push(executor);
      const p = play(executor);
      if (p.cut) return { code: 1, stdout: p.output ?? "", timedOut: true };
      const code = p.code ?? 0;
      return { code: p.wrongCode ? 0 : code, stdout: `${p.output ?? ""}\n${nonce} ${code} ${p.seconds ?? 7}\n` };
    },
  };
}
