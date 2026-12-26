// Les questions de forge sur la machine de l'humain, par @clack/prompts (design de la petite CLI, §7).
// Le seul fichier qui importe clack (tests/import-rule.test.ts) : shared/ construit le contexte, le
// moteur de la console importe des services de la machine sans passer par le lanceur, et l'hôte
// n'a d'autre dépendance que zod. Tout est dessiné sur stderr ; sans terminal, rien n'est demandé.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { confirm, isCancel, password, select, text } from "@clack/prompts";
import type { Prompt } from "../../../shared/src/system/context.ts";

type MaybeTTY = NodeJS.ReadableStream & { isTTY?: boolean };

export function createClackPrompt(input: MaybeTTY = process.stdin): Prompt {
  // Une question abandonnée (Ctrl-C, Échap) rend null, comme une absence de terminal.
  function answered<T>(value: T | symbol): T | null {
    return isCancel(value) || typeof value === "symbol" ? null : value;
  }
  const output = process.stderr;
  // Le reste d'un collage de plusieurs lignes, arrivé après la première fin de ligne : jeté, jamais lu
  // comme la réponse du menu suivant.
  async function dropPasted(): Promise<void> {
    const tty = input as NodeJS.ReadStream;
    if (!input.isTTY || typeof tty.resume !== "function") return;
    const drop = () => undefined;
    tty.on("data", drop);
    tty.resume();
    await new Promise((r) => setTimeout(r, 50));
    tty.off("data", drop);
    tty.pause();
  }
  return {
    async pick(label, items, initial) {
      if (items.length === 0 || !input.isTTY) return null;
      return answered<number>(await select<number>({
        message: label, options: items.map((item, i) => ({ value: i + 1, label: item })), output,
        ...(initial === undefined ? {} : { initialValue: initial }),
      }));
    },
    async ask(label) {
      if (!input.isTTY) return null;
      const value = answered<string>(await text({ message: label, output }));
      await dropPasted();
      return value === null || value.trim() === "" ? null : value.trim();
    },
    async askRaw(label) {
      if (!input.isTTY) return null;
      const value = answered<string>(await text({ message: label, output }));
      await dropPasted();
      return value === null ? null : value.trim();
    },
    // L'éditeur de l'humain sur un fichier temporaire (mode 600, dossier neuf) : le texte entier, sans collage.
    async edit(label, initial) {
      const editor = process.env.VISUAL || process.env.EDITOR;
      if (!input.isTTY) return null;
      if (!editor) { process.stderr.write("no editor is defined: $VISUAL and $EDITOR are empty\n"); return null; }
      const dir = await mkdtemp(join(tmpdir(), "forge-answer-"));
      const file = join(dir, "answer.md");
      try {
        await writeFile(file, initial ?? "", { mode: 0o600 });
        process.stderr.write(`${label}: editing in ${editor}\n`);
        // L'éditeur est une commande du shell de l'humain (« code -w », « vim -u NONE »).
        const code = await new Promise<number>((resolve) => {
          const c = spawn("sh", ["-c", `${editor} "$1"`, "sh", file], { stdio: "inherit" });
          c.on("error", () => resolve(1));
          c.on("close", (n) => resolve(n ?? 1));
        });
        if (code !== 0) process.stderr.write(`the editor exited with code ${code}\n`);
        return code === 0 ? await readFile(file, "utf8") : null;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    async askSecret(label) {
      if (!input.isTTY) return null;
      const value = answered<string>(await password({ message: label, output }));
      return value === null || value === "" ? null : value;
    },
    // Le terminal en mode brut le temps de la pause : une touche la finit (Ctrl-C aussi). Sans terminal, une pause simple.
    async waitKey(ms) {
      const tty = input as NodeJS.ReadStream;
      if (!input.isTTY || typeof tty.setRawMode !== "function") {
        await new Promise((r) => setTimeout(r, ms));
        return false;
      }
      return new Promise<boolean>((resolve) => {
        const done = (key: boolean) => {
          clearTimeout(timer);
          tty.off("data", onKey);
          tty.setRawMode(false);
          tty.pause();
          resolve(key);
        };
        const onKey = () => done(true);
        const timer = setTimeout(() => done(false), ms);
        tty.setRawMode(true);
        tty.resume();
        tty.on("data", onKey);
      });
    },
    async confirm(label) {
      if (!input.isTTY) return null;
      // « No » d'abord : un Entrée tapé trop vite ne supprime ni n'annule rien.
      return answered<boolean>(await confirm({ message: label, initialValue: false, output }));
    },
  };
}
