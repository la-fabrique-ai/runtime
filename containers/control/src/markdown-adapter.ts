// The Markdown ticket base as an adapter: the example of an adapter executable,
// and the test bench of the protocol (docs/connector.md). One run answers one
// request: one JSON line on stdin, one JSON line on stdout, exit 0. The ticket
// base is the folder given as argument; `--prefix` sets the prefix of the
// ticket ids it creates (T by default).
// Usage: node containers/control/src/markdown-adapter.ts <folder> [--prefix <p>]
// It imports only node:* and containers/control/src/tickets/, like the orchestrator.
import { openMarkdownBase } from "./tickets/markdown-base.ts";
import { ConnectorError } from "../../../shared/src/ticket/model.ts";
import { serveLine } from "./tickets/adapter-protocol.ts";

const USAGE = "usage: markdown-adapter.ts <folder> [--prefix <p>]";

// The first line of stdin, without its newline: one request per run.
async function readLine(): Promise<string> {
  let text = "";
  for await (const chunk of process.stdin) {
    text += chunk as string;
    const nl = text.indexOf("\n");
    if (nl >= 0) return text.slice(0, nl);
  }
  return text;
}

async function main(argv: string[]): Promise<number> {
  const [dir, flag, prefix, ...rest] = argv;
  if (dir === undefined || rest.length > 0 || (flag !== undefined && (flag !== "--prefix" || prefix === undefined))) {
    process.stderr.write(`${USAGE}\n`);
    return 64;
  }
  process.stdin.setEncoding("utf8");
  const line = await readLine();
  let reply: string;
  try {
    reply = await serveLine(openMarkdownBase(dir, prefix === undefined ? {} : { prefix }), line);
  } catch (e) {
    // The base cannot be opened (no such folder, a bad prefix): a refusal on
    // the protocol, never a stack trace.
    reply = JSON.stringify({ ok: false, error: e instanceof ConnectorError ? e.message : "internal error" });
  }
  process.stdout.write(`${reply}\n`);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
