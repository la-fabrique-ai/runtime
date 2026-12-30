import { readFileSync } from "node:fs";
// Contexte scripté pour les tests unitaires. `exec` répond selon une table de
// règles ordonnée (première correspondance gagnante, comme un routeur), et
// `prompt` sert une file de réponses préparées.
import type { AttachOptions, Context, ExecOptions, ExecResult, Prompt } from "../../shared/src/system/context.ts";
import type { FakeIncus } from "./fake-incus.ts";

// Les tests unitaires n'héritent jamais de la session herdr du shell qui les lance.
for (const k of ["HERDR_ENV", "HERDR_BIN_PATH", "HERDR_PANE_ID", "HERDR_SOCKET_PATH", "HERDR_CONFIG_PATH"]) {
  delete process.env[k];
}

// `respond` : appelé avec les options de l'appel (un fichier d'entrée à lire, un
// fichier de sortie à écrire), pour un appel qui échange des octets.
// `input` : la règle ne prend qu'un appel dont l'entrée contient ce texte (le verbe d'une requête de `forge rpc`).
export type ExecRule = {
  match: string; input?: string; code?: number; stdout?: string; stderr?: string; timedOut?: boolean;
  respond?: (opts: ExecOptions | undefined, argv: string[]) => void;
  // La réponse calculée de l'appel (un nonce lu de l'argv, par exemple) ; elle l'emporte sur `code`, `stdout`, `stderr` et `timedOut`.
  reply?: (argv: string[], opts: ExecOptions | undefined) => { code?: number; stdout?: string; stderr?: string; timedOut?: boolean };
};

export type FakeOptions = {
  rules?: ExecRule[];
  answers?: (number | string | boolean | null)[];
  tty?: boolean;
  // Vrai : le faux prompt offre un éditeur (`edit`), qui rend la prochaine réponse texte.
  editor?: boolean | "unchanged";
  // Faux incus à état : reçoit tout appel `incus …` qu'aucune règle n'a pris,
  // par exec comme par attach.
  incus?: FakeIncus;
  // Code de sortie rendu par attach (ansible-playbook, agent) ; 0 par défaut.
  attachCode?: number;
  // Codes par commande : la première règle dont `match` est une sous-chaîne de
  // l'argv joint donne son `code` (0 si absent) ; sinon le faux incus pour un
  // appel `incus …`, sinon attachCode.
  attachRules?: ExecRule[];
};

export type FakeContext = Context & {
  calls: string[][];
  // Aligné index à index sur `calls` : execOptions[i] sont les options passées
  // à l'appel exec qui a produit calls[i]. Séparé de `calls` (et non fusionné
  // dedans) pour ne rien casser des tests existants qui indexent `calls`.
  execOptions: (ExecOptions | undefined)[];
  // Appels à attach avec leurs options (env) ; l'argv reste aussi dans `calls`.
  attachCalls: { argv: string[]; opts?: AttachOptions }[];
  out_lines: string[];
  err_lines: string[];
};

export function fakeContext(opts: FakeOptions = {}): FakeContext {
  const rules = opts.rules ?? [];
  const answers = [...(opts.answers ?? [])];
  const tty = opts.tty ?? true;
  const calls: string[][] = [];
  const execOptions: (ExecOptions | undefined)[] = [];
  const attachCalls: { argv: string[]; opts?: AttachOptions }[] = [];
  const out_lines: string[] = [];
  const err_lines: string[] = [];

  // The shared SSH connections ssh keeps (-fN opens one, -O exit closes it, -O check asks), by destination:
  // a master is there unless an -O exit closed it. A rule of the test comes first.
  const closed = new Set<string>();
  const masters = new Set<string>();
  const exec = async (argv: string[], callOpts?: ExecOptions): Promise<ExecResult> => {
    // The door's `ssh -O check` (workstation/src/services/host/gate.ts) precedes every ssh to a host: it is not a
    // call a test counts. A host's master is there unless an -O exit closed it.
    // (The admin's own checks carry a ControlPath option and keep the rule below.)
    const isCheck = argv.length === 4 && argv[0] === "ssh" && argv[1] === "-O" && argv[2] === "check";
    if (isCheck) return { code: closed.has(argv.at(-1)!) ? 255 : 0, stdout: "", stderr: "" };
    calls.push(argv);
    execOptions.push(callOpts);
    const joined = argv.join(" ");
    for (const rule of rules) {
      if (joined.includes(rule.match) && (rule.input === undefined || (callOpts?.input ?? "").includes(rule.input))) {
        rule.respond?.(callOpts, argv);
        if (rule.reply !== undefined) {
          const r = rule.reply(argv, callOpts);
          return { code: r.code ?? 0, stdout: r.stdout ?? "", stderr: r.stderr ?? "", ...(r.timedOut ? { timedOut: true } : {}) };
        }
        return { code: rule.code ?? 0, stdout: rule.stdout ?? "", stderr: rule.stderr ?? "", ...(rule.timedOut ? { timedOut: true } : {}) };
      }
    }
    if (argv[0] === "ssh") {
      const dest = argv.at(-1)!;
      if (argv.includes("-fN")) { closed.delete(dest); masters.add(dest); return { code: 0, stdout: "", stderr: "" }; }
      if (argv.includes("-O") && argv[argv.indexOf("-O") + 1] === "check") return { code: masters.has(dest) ? 0 : 255, stdout: "", stderr: "" };
      if (argv.includes("-O") && argv[argv.indexOf("-O") + 1] === "exit") { closed.add(dest); masters.delete(dest); return { code: 0, stdout: "", stderr: "" }; }
    }
    // Après les règles : un test peut toujours forcer la réponse d'un appel
    // précis, le faux à état répond au reste.
    if (opts.incus && argv[0] === "incus") return opts.incus.run(argv.slice(1), callOpts?.input ?? (callOpts?.inputFile === undefined ? undefined : readFileSync(callOpts.inputFile, "utf8")));
    return { code: 0, stdout: "", stderr: "" };
  };

  const prompt: Prompt = {
    async pick(label, items, initial) {
      err_lines.push(`${label}> [${items.join(" | ")}]${initial === undefined ? "" : ` (opens on ${initial})`}`);
      if (!tty) return null;
      const a = answers.shift();
      if (typeof a !== "number") return null;
      // Le vrai pick ne rend qu'un numéro affiché, de 1 à N : une réponse
      // scriptée hors de ces bornes est une erreur du test, pas une réponse.
      if (!Number.isInteger(a) || a < 1 || a > items.length) {
        throw new Error(`fake pick "${label}": answer ${a} is not between 1 and ${items.length}`);
      }
      return a;
    },
    async ask(label) {
      err_lines.push(`${label}> `);
      if (!tty) return null;
      const a = answers.shift();
      // Like the real ask: an empty answer is null, the same as a cancel.
      return typeof a === "string" && a.trim() !== "" ? a : null;
    },
    // Like the real askRaw: an empty answer is "", only no terminal or no scripted answer is a cancel.
    async askRaw(label) {
      err_lines.push(`${label}> `);
      if (!tty) return null;
      const a = answers.shift();
      return typeof a === "string" ? a.trim() : null;
    },
    // "unchanged": an editor that hands the file back as it was (code without -w).
    ...(opts.editor ? { async edit(label: string, initial?: string) {
      err_lines.push(`${label} (editor)> `);
      if (!tty) return null;
      if (opts.editor === "unchanged") return initial ?? "";
      const a = answers.shift();
      return typeof a === "string" ? a : null;
    } } : {}),
    async askSecret(label) {
      err_lines.push(`${label}: `);
      if (!tty) return null;
      const a = answers.shift();
      return typeof a === "string" ? a : null;
    },
    async confirm(label) {
      err_lines.push(`${label} [y/N]> `);
      if (!tty) return null;
      const a = answers.shift();
      return typeof a === "boolean" ? a : null;
    },
    // Une pause sans temps ; une touche quand la prochaine réponse scriptée est "key".
    async waitKey() {
      if (answers[0] !== "key") return false;
      answers.shift();
      return true;
    },
  };

  const fake: FakeContext = {
    exec,
    sleep: async () => {},
    attach: async (argv, attachOpts) => {
      calls.push(argv);
      attachCalls.push({ argv, opts: attachOpts });
      const joined = argv.join(" ");
      const rule = (opts.attachRules ?? []).find((r) => joined.includes(r.match));
      // Un programme lancé avec `onStdoutLine` : les lignes de `stdout` de la règle y passent ; celles qu'il ne prend pas sont la sortie.
      if (rule?.stdout !== undefined) {
        for (const line of rule.stdout.split("\n").filter((l) => l !== "")) if (attachOpts?.onStdoutLine?.(line) !== true) out_lines.push(line);
      }
      if (rule) return rule.code ?? 0;
      if (opts.incus && argv[0] === "incus") return opts.incus.run(argv.slice(1)).code;
      return opts.attachCode ?? 0;
    },
    prompt,
    out: (line) => out_lines.push(line),
    err: (line) => err_lines.push(line),
    calls,
    execOptions,
    attachCalls,
    out_lines,
    err_lines,
  };
  return fake;
}
