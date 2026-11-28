// Le lanceur de processus du client des adaptateurs (protocol.ts, ExecContext),
// pour l'orchestrateur : il tourne dans le contrôle et n'importe que node:* et
// ses dossiers. Un appel lance l'exécutable, lui donne `input` sur stdin, et
// le tue au bout de `timeoutMs`.
import { spawn } from "node:child_process";
import type { ExecContext } from "./protocol.ts";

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
      });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let done = false;
      const finish = (code: number) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ code, stdout, stderr, ...(timedOut ? { timedOut } : {}) });
      };
      const timer = opts.timeoutMs === undefined ? undefined : setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, opts.timeoutMs);
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (d: string) => { stdout += d; if (stdout.length > OUTPUT_MAX) child.kill("SIGKILL"); });
      child.stderr.on("data", (d: string) => { stderr += d; if (stderr.length > OUTPUT_MAX) child.kill("SIGKILL"); });
      // Un exécutable absent ou non exécutable : un échec, jamais une exception.
      child.on("error", (e) => { stderr += String(e); finish(127); });
      child.on("close", (code) => finish(code ?? 1));
      child.stdin.on("error", () => {});
      child.stdin.end(opts.input ?? "");
    });
  },
};
