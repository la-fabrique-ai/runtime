// Le seam injecté : tout ce que le CLI fait au monde extérieur passe par ici,
// ce qui permet aux tests de le remplacer sans pty ni stub sur le PATH.
import { createReadStream, createWriteStream } from "node:fs";
import { spawn } from "node:child_process";
import { constants } from "node:os";
import { createPrompt } from "./prompt.ts";
import { INSTRUCTION_MAX } from "../container-api/missions.ts";
import { printableText } from "../safe-text/printable.ts";

// `timedOut` : présent, et vrai, seulement quand `timeoutMs` a coupé la commande.
// `tooLarge` : présent, et vrai, seulement quand `maxOutputBytes` l'a coupée.
export type ExecResult = { code: number; stdout: string; stderr: string; timedOut?: boolean; tooLarge?: boolean };
// `cwd` absent : le répertoire courant de forge, hérité. `timeoutMs` : au-delà,
// la commande est tuée (voir run).
// `inputFile` : l'entrée lue d'un fichier ; `stdoutFile` : la sortie écrite dans
// un fichier (stdout reste alors vide). Pour des octets, une archive par exemple,
// qui ne passent jamais par une chaîne.
export type ExecOptions = {
  input?: string; env?: Record<string, string>; cwd?: string; timeoutMs?: number; inputFile?: string; stdoutFile?: string;
  // With timeoutMs, also check a host deadline that counts time spent suspended.
  expired?: () => boolean;
  // Des variables héritées à retirer de l'environnement de l'enfant (l'agent SSH d'un fetch par clé de déploiement).
  unsetEnv?: string[];
  // Au-delà de ce nombre d'octets lus (stdout, fichier de sortie compris, et
  // stderr ensemble), le groupe de l'enfant est tué comme pour un délai : le
  // résultat porte `tooLarge` et ce qui a été lu jusque-là (#347 : un
  // programme dans une VM peut répondre sans fin).
  maxOutputBytes?: number;
};
// `onStdoutLine` : la sortie du programme passe par un tuyau, ligne à ligne ; une ligne que le rappel prend (vrai) n'est
// pas écrite sur la sortie du processus, les autres passent telles quelles. Absent : la sortie est héritée, comme toujours.
export type AttachOptions = { env?: Record<string, string>; cwd?: string; onStdoutLine?: (line: string) => boolean };

export type Prompt = {
  // Le numéro affiché que l'utilisateur a choisi, de 1 à items.length (pas
  // un index : items[n - 1]), ou null sans terminal ni réponse.
  // `initial` : le numéro sur lequel la sélection s'ouvre (la valeur en place) ; une réponse vide le prend.
  pick(label: string, items: string[], initial?: number): Promise<number | null>;
  ask(label: string): Promise<string | null>;
  // Comme `ask`, mais une réponse vide rend "" : null reste l'annulation (Ctrl-C) ou l'absence de terminal.
  // Absente : `ask`, où la réponse vide et l'annulation se confondent.
  askRaw?(label: string): Promise<string | null>;
  askSecret(label: string): Promise<string | null>;
  // Oui ou non : null sans terminal, ou quand la question est abandonnée (Ctrl-C).
  confirm(label: string): Promise<boolean | null>;
  // Un texte de plusieurs lignes écrit dans l'éditeur de l'humain ($VISUAL ou $EDITOR) : null sans terminal,
  // sans éditeur, ou quand il est abandonné. Absente : pas d'éditeur proposé.
  edit?(label: string, initial?: string): Promise<string | null>;
  // Une pause d'au plus `ms` qu'une touche abrège : vrai quand une touche l'a finie. Absente : une pause simple.
  waitKey?(ms: number): Promise<boolean>;
};

// Un programme gardé ouvert, parlé ligne à ligne (la session de `forge-host rpc --session`, docs/reading.md) :
// `send` écrit une ligne sur son entrée, `close` ferme son entrée et l'arrête. `onExit` : une fois, quand il
// a fini (ou n'a pas pu démarrer), avec son code. Il ne retient jamais la boucle d'évènements.
export type Stream = { send(line: string): void; close(): void };
export type StreamHandlers = { onLine(line: string): void; onExit(code: number): void };

export type Context = {
  // Absente : pas de programme gardé ouvert (les tests, une commande qui n'en a pas besoin).
  stream?(argv: string[], on: StreamHandlers): Stream;
  exec(argv: string[], opts?: ExecOptions): Promise<ExecResult>;
  attach(argv: string[], opts?: AttachOptions): Promise<number>;
  prompt: Prompt;
  out(line: string): void;
  err(line: string): void;
  // Une attente courte entre deux regards sur un état ; les tests la rendent
  // immédiate. Absente : setTimeout.
  sleep?(ms: number): Promise<void>;
};

// Erreur métier : le message est affiché tel quel par forge.ts, préfixé une
// seule fois par "Error: ".
export class ForgeError extends Error {}

// Le bash original tournait sous `set -e` : n'importe quelle étape mutante en
// échec interrompait la commande. Cette fonction restaure ce fail-fast pour
// chaque appel qui MODIFIE quelque chose (incus start/stop/delete/config set,
// git worktree add/remove, fetch…). Elle vit ici, à côté d'ExecResult et de
// ForgeError dont elle dépend, plutôt que dans un module dédié : toute la
// couche commandes importe déjà context.ts, aucun nouvel arc d'import.
//
// `ctx.exec` CAPTURE stderr là où bash en héritait : sans réinjecter
// `r.stderr` dans le message, le diagnostic d'incus/git — la seule chose que
// l'opérateur pouvait lire en bash — serait perdu.
//
// Les sondes (test -e, show-ref, rev-parse, ps) ne passent JAMAIS par ici :
// leur code de sortie est une réponse, pas une panne.
// Ce qu'une commande a répondu, dans un refus que l'humain lit : la commande a
// pu tourner dans une instance, et dans une VM l'agent, root, choisit le
// programme. Imprimable (aucune séquence d'échappement) et coupé.
const ANSWER_MAX = 1000;
export function answerText(text: string): string {
  const t = printableText(text.trim());
  return t.length > ANSWER_MAX ? `${t.slice(0, ANSWER_MAX)}…` : t;
}

export async function mustSucceed(step: string, result: Promise<ExecResult>): Promise<ExecResult> {
  const r = await result;
  // Un appel borné (#347) : le dire, plutôt qu'un code 124 ou 125 sans raison.
  if (r.tooLarge) throw new ForgeError(`${step}: the answer was larger than its bound, stopped`);
  if (r.timedOut) throw new ForgeError(`${step} timed out`);
  if (r.code !== 0) {
    throw new ForgeError(`${step} failed: ${answerText(r.stderr) || `exit code ${r.code}`}`);
  }
  return r;
}

// Un appel lancé avec `timeoutMs` : un délai dépassé devient un refus qui
// nomme l'étape ; sinon le résultat, tel quel, que l'appelant tranche.
export async function inTime(step: string, timeoutMs: number | undefined, result: Promise<ExecResult>): Promise<ExecResult> {
  const r = await result;
  if (r.timedOut) throw new ForgeError(`${step} timed out after ${(timeoutMs ?? 0) / 1000} s`);
  return r;
}

// Le code de sortie d'un enfant, à la manière du shell : tué par un signal, il
// vaut 128 + le numéro du signal. Jamais 0 : git (upload-pack) croirait à un
// succès.
function exitCode(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) return code;
  return 128 + (signal ? constants.signals[signal] : 0);
}

// Ne rejette jamais sur un code non nul : plusieurs sondes (show-ref, test -e,
// pkill) se servent du code de sortie comme réponse. Un binaire absent est
// rapporté de la même façon, par un code non nul.
//
// Avec `timeoutMs`, l'enfant a son propre groupe de processus, et passé ce
// délai tout le groupe est tué (SIGKILL) : l'enfant et ce qu'il a lancé, git
// et son ssh par exemple. Le seul enfant ne suffirait pas : un petit-enfant
// qui garde stdout ou stderr ouvert retiendrait la fin de la commande. Le
// résultat porte alors le code 124, celui de timeout(1), et `timedOut`. Un
// délai en Node plutôt que timeout(1), absent d'un macOS sans coreutils.
// `maxOutputBytes` arrête le groupe de la même façon ; le code est alors 125.
function childEnv(opts: ExecOptions): NodeJS.ProcessEnv {
  if (!opts.env && !opts.unsetEnv) return process.env;
  const env = { ...process.env, ...opts.env };
  for (const k of opts.unsetEnv ?? []) delete env[k];
  return env;
}

function run(argv: string[], opts: ExecOptions = {}): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = spawn(argv[0], argv.slice(1), {
      stdio: ["pipe", "pipe", "pipe"],
      // Les variables en plus se superposent à l'environnement hérité (PATH…).
      env: childEnv(opts),
      cwd: opts.cwd,
      detached: opts.timeoutMs !== undefined || opts.maxOutputBytes !== undefined,
    });
    let timedOut = false;
    let tooLarge = false;
    // Le fichier d'entrée n'a pas pu être lu : la commande ne doit pas réussir sur une entrée vide ou coupée (un secret vide).
    let inputFailed = false;
    const stop = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // Le groupe a déjà fini.
      }
    };
    const expire = () => {
      timedOut = true;
      stop();
    };
    let read = 0;
    const count = (n: number) => {
      read += n;
      if (opts.maxOutputBytes !== undefined && read > opts.maxOutputBytes && !tooLarge) {
        tooLarge = true;
        stop();
      }
    };
    const timer = opts.timeoutMs === undefined ? undefined : setTimeout(expire, opts.timeoutMs);
    // Node timers pause during Linux suspend. Check promptly on wake even if
    // the in-flight child keeps its pipes open and the normal timeout remains.
    const watch = opts.timeoutMs !== undefined && opts.expired ? setInterval(() => {
      try { if (opts.expired?.()) expire(); }
      catch { expire(); }
    }, 500) : undefined;
    let stdout = "";
    let stderr = "";
    // setEncoding AVANT toute concaténation : sans lui les chunks arrivent en
    // Buffer et `stdout += c` décode chacun isolément, ce qui casse tout
    // caractère multi-octets à cheval sur une frontière de chunk (messages de
    // commit accentués remontés par wip.ts) et corrompt un `incus list -f json`
    // de plus de 64 Ko — JSON.parse échouerait alors en silence.
    const written = opts.stdoutFile === undefined ? null : createWriteStream(opts.stdoutFile, { mode: 0o600 });
    const flushed = written === null ? Promise.resolve() : new Promise<void>((done) => {
      written.on("close", () => done());
      written.on("error", (e) => { stderr += String(e); done(); });
    });
    if (written !== null) {
      child.stdout.on("data", (c: Buffer) => count(c.length));
      child.stdout.pipe(written);
    } else {
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (c: string) => {
        if (tooLarge) return;
        stdout += c;
        count(Buffer.byteLength(c));
      });
    }
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (c: string) => {
      if (tooLarge) return;
      stderr += c;
      count(Buffer.byteLength(c));
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      clearInterval(watch);
      resolve({ code: 127, stdout, stderr: String(e) });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      clearInterval(watch);
      void flushed.then(() => resolve(
        tooLarge ? { code: 125, stdout, stderr, tooLarge }
          : timedOut ? { code: 124, stdout, stderr, timedOut }
            : inputFailed ? { code: 1, stdout, stderr }
              : { code: exitCode(code, signal), stdout, stderr }));
    });
    // Un enfant qui sort sans lire son entrée : son code dit déjà l'échec.
    child.stdin.on("error", () => {});
    if (opts.inputFile !== undefined) createReadStream(opts.inputFile).on("error", (e) => { stderr += String(e); inputFailed = true; child.stdin.end(); }).pipe(child.stdin);
    else if (opts.input !== undefined) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}

// Hérite du terminal au lieu de capturer : c'est le cas de l'agent et
// d'ansible-playbook. L'agent doit rester la cible directe de `incus exec`,
// sinon SIGWINCH n'atteint jamais le client au redimensionnement. opts.env se
// superpose à l'environnement hérité ; opts.cwd absent : celui de forge.
function attach(argv: string[], opts?: AttachOptions): Promise<number> {
  return new Promise((resolve) => {
    const filter = opts?.onStdoutLine;
    const child = spawn(argv[0], argv.slice(1), {
      stdio: filter === undefined ? "inherit" : ["inherit", "pipe", "inherit"],
      env: opts?.env ? { ...process.env, ...opts.env } : process.env,
      cwd: opts?.cwd,
    });
    if (filter !== undefined) {
      let rest = "";
      child.stdout!.setEncoding("utf8");
      child.stdout!.on("data", (c: string) => {
        rest += c;
        for (let nl = rest.indexOf("\n"); nl !== -1; nl = rest.indexOf("\n")) {
          const line = rest.slice(0, nl);
          rest = rest.slice(nl + 1);
          if (!filter(line)) process.stdout.write(`${line}\n`);
        }
      });
      child.stdout!.on("end", () => { if (rest !== "" && !filter(rest)) process.stdout.write(rest); });
    }
    child.on("error", () => resolve(127));
    child.on("close", (code, signal) => resolve(exitCode(code, signal)));
  });
}

function stream(argv: string[], on: StreamHandlers): Stream {
  const child = spawn(argv[0], argv.slice(1), { stdio: ["pipe", "pipe", "ignore"], env: process.env });
  child.unref();
  (child.stdin as unknown as { unref?: () => void }).unref?.();
  (child.stdout as unknown as { unref?: () => void }).unref?.();
  let rest = "";
  let done = false;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (c: string) => {
    rest += c;
    for (let nl = rest.indexOf("\n"); nl !== -1; nl = rest.indexOf("\n")) {
      const line = rest.slice(0, nl);
      rest = rest.slice(nl + 1);
      if (line.trim() !== "") on.onLine(line);
    }
  });
  const finish = (code: number) => {
    if (done) return;
    done = true;
    on.onExit(code);
  };
  child.stdin.on("error", () => {});
  child.on("error", () => finish(127));
  child.on("close", (code, signal) => finish(exitCode(code, signal)));
  return {
    send: (line) => { if (!done) child.stdin.write(`${line}\n`); },
    close: () => {
      try { child.stdin.end(); } catch { /* déjà fermée */ }
      setTimeout(() => { try { child.kill("SIGTERM"); } catch { /* fini */ } }, 2_000).unref();
    },
  };
}

export function createContext(): Context {
  return {
    stream,
    exec: run,
    attach,
    prompt: createPrompt(),
    out: (line) => process.stdout.write(line + "\n"),
    err: (line) => process.stderr.write(line + "\n"),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

// L'entrée standard d'une commande de l'hôte (forge team assign, shipped, peer-comments… ; décision 10).
export async function readStdin(): Promise<string> {
  // Un terminal ne donne pas de consigne : le dire plutôt qu'attendre sans rien afficher.
  if (process.stdin.isTTY) throw new ForgeError("the instruction is read from stdin: forge team assign <executor> <sub-task> < instruction.md");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += (chunk as Buffer).length;
    if (size > INSTRUCTION_MAX) throw new ForgeError(`the instruction is longer than ${INSTRUCTION_MAX} bytes.`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}
