// Le client du canal réservé (plan 3d) : l'hôte le lance dans le contrôle sous
// l'utilisateur de l'orchestrateur, seul à pouvoir ouvrir la socket. Une
// requête JSON sur stdin, envoyée telle quelle ; la ligne de réponse sur
// stdout. Sortie 0 : acceptée ; 1 : refusée, son message sur stderr ; 2 : la
// socket ne répond pas. N'importe que node:* et le chemin de la socket (tests/import-rule.test.ts).
// Usage : node human-client.ts [<socket>]
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { HUMAN_SOCKET } from "../../../shared/src/container-api/reserved-channel.ts";

// 90 s : « ce ticket est fusionné » relit chaque branche dans le dépôt de l'hôte (T-72) ; l'hôte borne l'appel.
const TIMEOUT_MS = 90_000;
const INPUT_MAX = 2_097_152;

async function readStdin(): Promise<string> {
  let text = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    text += chunk as string;
    if (text.length > INPUT_MAX) break;
  }
  return text;
}

// La réponse du canal, ou null quand la socket ne répond pas.
function ask(path: string, line: string): Promise<string | null> {
  return new Promise((resolve) => {
    let buf = "";
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(v);
    };
    const socket = connect(path);
    const timer = setTimeout(() => finish(null), TIMEOUT_MS);
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${line}\n`));
    socket.on("data", (chunk: string) => {
      buf += chunk;
      const nl = buf.indexOf("\n");
      if (nl >= 0) finish(buf.slice(0, nl));
    });
    socket.on("error", () => finish(null));
    socket.on("close", () => finish(buf === "" ? null : buf));
  });
}

async function main(argv: string[]): Promise<number> {
  const path = argv[0] ?? HUMAN_SOCKET;
  const input = (await readStdin()).trim();
  // Une seule ligne de JSON : le canal lit jusqu'au premier saut de ligne.
  let line: string;
  try {
    line = JSON.stringify(JSON.parse(input));
  } catch {
    process.stderr.write("the request on stdin is not valid JSON\n");
    return 1;
  }
  const reply = await ask(path, line);
  if (reply === null) {
    process.stderr.write(`the orchestrator's reserved channel (${path}) does not answer\n`);
    return 2;
  }
  process.stdout.write(`${reply}\n`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply);
  } catch {
    process.stderr.write("the orchestrator's reply is not valid JSON\n");
    return 2;
  }
  const r = parsed as { ok?: unknown; error?: unknown };
  if (r.ok === true) return 0;
  process.stderr.write(`${typeof r.error === "string" ? r.error : "refused"}\n`);
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
