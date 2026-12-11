// Les questions de forge sur la machine de l'humain, par @clack/prompts (design de la petite CLI, §7).
// Le seul fichier qui importe clack (tests/import-rule.test.ts) : shared/ construit le contexte, le
// moteur de la console importe des services de la machine sans passer par le lanceur, et l'hôte
// n'a d'autre dépendance que zod. Tout est dessiné sur stderr ; sans terminal, rien n'est demandé.
import { confirm, isCancel, password, select, text } from "@clack/prompts";
import type { Prompt } from "../../../shared/src/system/context.ts";

type MaybeTTY = NodeJS.ReadableStream & { isTTY?: boolean };

export function createClackPrompt(input: MaybeTTY = process.stdin): Prompt {
  // Une question abandonnée (Ctrl-C, Échap) rend null, comme une absence de terminal.
  function answered<T>(value: T | symbol): T | null {
    return isCancel(value) || typeof value === "symbol" ? null : value;
  }
  const output = process.stderr;
  return {
    async pick(label, items) {
      if (items.length === 0 || !input.isTTY) return null;
      return answered<number>(await select<number>({ message: label, options: items.map((item, i) => ({ value: i + 1, label: item })), output }));
    },
    async ask(label) {
      if (!input.isTTY) return null;
      const value = answered<string>(await text({ message: label, output }));
      return value === null || value.trim() === "" ? null : value.trim();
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
