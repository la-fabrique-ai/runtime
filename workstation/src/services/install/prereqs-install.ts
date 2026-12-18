// Ce qui manque, installé après un oui (spec first-install, §3) : Homebrew
// pour ce qu'il sait installer, une seule question qui montre toute la
// commande ; pour le reste, ce que l'humain fait lui-même, puis « Done? »,
// et forge regarde de nouveau. Rien qui demande sudo n'est jamais lancé :
// la commande est écrite.
import type { Context } from "../../../../shared/src/system/context.ts";
import type { AgentKind } from "../../../../shared/src/config/agent.ts";
import { columnWidths, formatRow } from "../../../../shared/src/system/table.ts";
import { allPrerequisites, type HostKind, type Prerequisite } from "./prereqs.ts";

export function printPrerequisites(ctx: Context, list: Prerequisite[]): void {
  const rows = list.map((p) => [
    p.label,
    p.state === "present" ? "present" : p.state === "old" ? "too old" : p.required ? "missing" : "missing (optional)",
    p.found ?? "-",
    p.needs ? `needs ${p.needs}` : "",
  ]);
  const widths = columnWidths(rows);
  for (const r of rows) ctx.err(formatRow(r, widths, "  ").trimEnd());
}

const lacking = (list: Prerequisite[]) => list.filter((p) => p.state !== "present");

export async function installMissing(
  ctx: Context, list: Prerequisite[], kind: HostKind, platform: NodeJS.Platform = process.platform, agent: AgentKind = "claude",
): Promise<Prerequisite[]> {
  let current = list;
  if (lacking(current).length === 0) return current;

  const hasBrew = (await ctx.exec(["brew", "--version"])).code === 0;
  const formulae = hasBrew ? [...new Set(lacking(current).flatMap((p) => (p.brew ? [p.brew] : [])))] : [];
  if (formulae.length) {
    const command = ["brew", "install", ...formulae];
    if ((await ctx.prompt.pick(`Install what Homebrew can? It runs: ${command.join(" ")}`, ["yes", "no"])) === 1) {
      const code = await ctx.attach(command);
      if (code !== 0) ctx.err(`${command.join(" ")} failed (exit code ${code}).`);
      current = await allPrerequisites(ctx, kind, platform, agent);
    }
  }

  for (;;) {
    const rest = lacking(current);
    const required = rest.filter((p) => p.required);
    const shown = required.length ? rest : rest.filter((p) => !p.required);
    if (shown.length) {
      ctx.err(required.length ? "Still to do on this machine:" : "Optional:");
      for (const p of shown) {
        const [first, ...more] = (p.manual ?? "").split("\n");
        ctx.err(`  - ${p.label}: ${first}`);
        for (const m of more) ctx.err(`    ${m}`);
      }
    }
    if (required.length === 0) return current;
    if ((await ctx.prompt.pick("Done?", ["check again", "stop"])) !== 1) return current;
    current = await allPrerequisites(ctx, kind, platform, agent);
    printPrerequisites(ctx, current);
  }
}
