// Le lanceur de processus du client des adaptateurs (protocol.ts, ExecContext),
// pour l'orchestrateur : il tourne dans le contrôle et n'importe que node:* et
// ses dossiers. Un appel lance l'exécutable, lui donne `input` sur stdin, et
// le tue au bout de `timeoutMs`.
//
// L'adaptateur a son propre groupe de processus (`detached`) : au délai, ou au-delà
// de la taille permise, tout le groupe est tué, et la promesse se résout sur
// `exit` sans attendre la fin des flux. Un petit-enfant resté bloqué (un `curl`
// qui garde stdout ouvert) ne retient donc jamais le tour.
import { spawn } from "node:child_process";
import type { ExecContext } from "./adapter-protocol.ts";

// Ce qu'un adaptateur peut écrire au plus sur chaque flux : au-delà, il est tué.
const OUTPUT_MAX = 16 * 1024 * 1024;

export const spawnExec: ExecContext = {
  exec(argv, opts = {}) {
    return new Promise((resolve) => {
      const child = spawn(argv[0]!, argv.slice(1), {
        cwd: opts.cwd,
        // `env` s'ajoute à l'environnement hérité (PATH…).
        env: opts.env ? { ...process.env, ...opts.env } : process.env,
        stdio: ["pipe", "pipe", "pipe"],
        detached: true,
      });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let tooLarge = false;
      let done = false;
      const killGroup = () => {
        try {
          if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
        } catch {
          // Le groupe a déjà fini.
        }
      };
      const finish = (code: number) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        // Un flux qu'un petit-enfant tiendrait encore n'est plus attendu.
        child.stdout.destroy();
        child.stderr.destroy();
        resolve({ code, stdout, stderr, ...(timedOut ? { timedOut } : {}), ...(tooLarge ? { tooLarge } : {}) });
      };
      const timer = opts.timeoutMs === undefined ? undefined : setTimeout(() => {
        timedOut = true;
        killGroup();
      }, opts.timeoutMs);
      const cap = () => {
        if (stdout.length + stderr.length <= OUTPUT_MAX || tooLarge) return;
        tooLarge = true;
        killGroup();
      };
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (d: string) => { if (!tooLarge) stdout += d; cap(); });
      child.stderr.on("data", (d: string) => { if (!tooLarge) stderr += d; cap(); });
      // Un exécutable absent ou non exécutable : un échec, jamais une exception.
      child.on("error", (e) => { stderr += String(e); finish(127); });
      // Tué (délai, taille) : la main revient à la sortie du processus direct.
      child.on("exit", (code) => { if (timedOut || tooLarge) finish(code ?? 137); });
      child.on("close", (code) => finish(code ?? 1));
      child.stdin.on("error", () => {});
      child.stdin.end(opts.input ?? "");
    });
  },
};
