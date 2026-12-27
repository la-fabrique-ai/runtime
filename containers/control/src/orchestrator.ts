import { ExecutorHealth } from "./orchestrator/executor-lost.ts";
// Le processus de l'orchestrateur : un tour toutes les `--poll-seconds`
// secondes, jusqu'à SIGTERM ou SIGINT. Il tourne dans un container et
// n'importe que node:* et ses dossiers (tests/import-rule.test.ts).
import { pollStudio, StudioDemand } from "./studio/bridge.ts";
import { briefColumnsOf } from "./studio/brief-columns.ts";
import { AgentRunQueue, captureAgentRuns } from "./studio/agent-runs.ts";
import { JourneyStore } from "./studio/journey.ts";
import { SquadPause } from "./studio/squad-pause.ts";
import { parseStudioSettings } from "../../../shared/src/ticket/studio-source.ts";
import { asProblem, problemText, type Problem } from "./orchestrator/problems.ts";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openMarkdownBase } from "./tickets/markdown-base.ts";
import { execAdapter } from "./tickets/adapter-protocol.ts";
import { spawnExec } from "./tickets/spawn.ts";
import { socketHost } from "./orchestrator/host-client.ts";
import { serveChannel } from "./orchestrator/channel.ts";
import { clearWaits, convertAllPending, fileCursor, tick, type ErrorRun, type IdleRun, type PrepareFault, type Unreturned } from "./orchestrator/tick.ts";
import { fileControl } from "./orchestrator/consolidation-start.ts";
import { resetLost } from "./orchestrator/lost.ts";
import { fileNotebook } from "./orchestrator/notebook.ts";

export type Args = {
  // La base Markdown (`base`), ou un adaptateur de tickets (`adapter`, son
  // fichier d'identifiants `adapterCredential`) : l'un ou l'autre.
  base: string | null; socket: string; state: string; prefix: string; pollSeconds: number;
  // Le dossier des briefs (plan b) ; null sans lui.
  briefs: string | null;
  channel: string | null; channelGroup: number | null;
  // Le canal réservé aux gestes de l'humain (plan 3d), en 600 ; null : aucun.
  human: string | null;
  studio?: string;
  adapter: string | null; adapterCredential: string | null;
};

// Le temps qu'une passe du Studio demandée par l'humain est attendue : le client
// du canal réservé abandonne à 10 s.
const STUDIO_SYNC_WAIT_MS = 8_000;

const USAGE =
  "usage: orchestrator.ts (--base <dir> | --adapter <executable> [--adapter-credential <file>]) --socket <path> --state <dir> " +
  "[--prefix <p>] [--poll-seconds <n>] [--channel <path> [--channel-group <gid>]] [--human <path>] [--briefs <dir>] [--studio <file>]";

export function parseArgs(argv: string[]): Args {
  const known = ["--base", "--socket", "--state", "--prefix", "--poll-seconds", "--channel", "--channel-group", "--human", "--briefs",
    "--adapter", "--adapter-credential", "--studio"];
  const v = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i]!;
    const val = argv[i + 1];
    if (!known.includes(k) || val === undefined || val === "" || v.has(k)) throw new Error(USAGE);
    v.set(k, val);
  }
  const need = (k: string): string => {
    const x = v.get(k);
    if (x === undefined) throw new Error(`${k} is required\n${USAGE}`);
    return x;
  };
  const raw = v.get("--poll-seconds") ?? "10";
  const pollSeconds = Number(raw);
  if (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(pollSeconds) || pollSeconds < 2) {
    throw new Error(`--poll-seconds must be an integer >= 2\n${USAGE}`);
  }
  const group = v.get("--channel-group");
  if (group !== undefined && (!/^[0-9]{1,9}$/.test(group) || !v.has("--channel"))) {
    throw new Error(`--channel-group must be a numeric gid, with --channel\n${USAGE}`);
  }
  if (v.has("--base") === v.has("--adapter")) throw new Error(`one of --base or --adapter is required, not both\n${USAGE}`);
  if (v.has("--adapter-credential") && !v.has("--adapter")) throw new Error(`--adapter-credential goes with --adapter\n${USAGE}`);
  if (v.has("--studio") && !v.has("--base")) throw new Error(`--studio requires --base\n${USAGE}`);
  return {
    ...(v.has("--studio") && { studio: v.get("--studio")! }),
    base: v.get("--base") ?? null, socket: need("--socket"), state: need("--state"), prefix: v.get("--prefix") ?? "T", pollSeconds,
    briefs: v.get("--briefs") ?? null,
    channel: v.get("--channel") ?? null, channelGroup: group === undefined ? null : Number(group),
    human: v.get("--human") ?? null,
    adapter: v.get("--adapter") ?? null, adapterCredential: v.get("--adapter-credential") ?? null,
  };
}

async function main(): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 64;
  }

  let stopping = false;
  let wake: () => void = () => {};
  // Arrête aussi le canal local.
  const stopChannel = new AbortController();
  const onSignal = (): void => {
    stopping = true;
    stopChannel.abort();
    wake();
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  // Sommeil interrompu par un signal ; un signal déjà reçu l'annule d'emblée.
  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      if (stopping) return resolve();
      const timer = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });

  try {
    mkdirSync(args.state, { recursive: true, mode: 0o700 });
    // Un adaptateur (docs/connector.md) : lancé à chaque appel, son fichier
    // d'identifiants passé par l'environnement ; sinon la base Markdown.
    const markdown = args.base === null ? null : openMarkdownBase(args.base, { prefix: args.prefix });
    const tickets = args.adapter !== null
      ? execAdapter(spawnExec, { argv: [args.adapter], ...(args.adapterCredential === null ? {} : { credentialFile: args.adapterCredential }) })
      : markdown!;
    const host = socketHost(args.socket);
    const cursor = fileCursor(join(args.state, "cursor"));
    // Un curseur d'avant (0660) devient lisible par l'utilisateur forge sur l'hôte.
    try {
      chmodSync(join(args.state, "cursor"), 0o644);
    } catch {}
    // D'où reprend le service : après un contrôle recréé, l'état gardé sur l'hôte.
    const from = cursor.read();
    console.log(`[orchestrator] state: after event ${from.after}${from.seen.length > 0 ? `, seen ${from.seen.join(",")}` : ""}`);
    // Les problèmes du dernier tour, que le canal local sert.
    let lastProblems: Problem[] = [];
    // T-28.2 : les tickets retenus par un miroir que l'hôte rafraîchit seul, du dernier tour.
    let lastMirrorWaits = new Map<string, string>();
    let studioProblems: Problem[] = [];
    const problems = () => [...lastProblems, ...studioProblems];
    // Une passe du Studio demandée par l'humain (forge start), servie par la boucle.
    const studioDemand = args.studio && markdown ? new StudioDemand() : null;
    // Les passages d'agents à déclarer au Studio (agent-runs.ts), gardés dans l'état.
    const agentRuns = args.studio && markdown ? new AgentRunQueue(join(args.state, "studio-agent-runs")) : null;
    // Le trajet de chaque tâche du Studio (journey.ts), gardé dans l'état.
    const journey = args.studio && markdown ? new JourneyStore(join(args.state, "studio-journey")) : null;
    // La pause de la squad dans le Studio (squad-pause.ts) : aucun nouveau ticket ne démarre.
    const pause = args.studio && markdown ? new SquadPause(join(args.state, "studio-squad.json")) : null;
    const begun = new Set<string>();
    // Le carnet (T-113) : dans l'état de l'orchestrateur, que nul agent n'écrit ni ne monte.
    const notebook = fileNotebook(join(args.state, "notebook"));
    const consolidation = fileControl(join(args.state, "consolidation.json"));
    // Les propositions de suite encore en attente deviennent des entrées, une fois (retentée tant qu'une passe n'a pas fini).
    let converted = false;
    const studio = args.studio && markdown
      ? pollStudio(args.studio, markdown, host.base, stopChannel.signal, lines => {
          const previous = new Set(studioProblems.map(problemText));
          studioProblems = lines.map(line => asProblem(line, "studio-import"));
          for (const line of lines) if (!previous.has(line)) console.log(`[orchestrator] problem: ${line}`);
        }, fetch, args.briefs === null ? undefined : { store: args.briefs, stateFile: join(args.state, "studio-briefs.json"), host }, studioDemand!,
        agentRuns!, journey!, pause!)
      : Promise.resolve();
    // Les sous-tâches refusées par l'hôte, l'instant où les retenter, et pourquoi
    // (redit à chaque tour) ; ticket.retry les oublie par le canal réservé.
    const refusals = new Map<string, number>();
    const why = new Map<string, Problem>();
    const unreturned = new Map<string, Unreturned>();
    const errors = new Map<string, ErrorRun>();
    const idle = new Map<string, IdleRun>();
    const qaStopping = new Map<string, number>();
    const settled = new Set<string>();
    const mergeChecked = new Map<string, number>();
    const ciBusy = new Map<string, { executor: string; until: number }>();
    const prep = new Map<string, PrepareFault>();
    // T-183 : le compte des pertes de chaque exécuteur et son écartement ; en mémoire, un redémarrage repart de zéro (l'écartement vient plus tard).
    const health = new ExecutorHealth();
    // Le canal local, à côté de la boucle (sans --channel, aucun : les tests de la partie 1).
    let channel: Promise<void> = Promise.resolve();
    if (args.channel !== null) {
      channel = serveChannel({
        tickets, problems, mirrorWaits: () => lastMirrorWaits, log: (line) => console.log(`[orchestrator] channel: ${line}`), briefs: args.briefs, host, notebook,
      }, { path: args.channel, group: args.channelGroup }, stopChannel.signal);
      // Un canal qui ne s'ouvre pas arrête le processus : systemd le relance.
      channel.catch((e) => {
        // Quitter une fois la ligne écrite : process.exit() n'attend pas un journal lent.
        process.stderr.write(`[orchestrator] fatal: channel: ${e instanceof Error ? e.message : String(e)}\n`, () => process.exit(1));
      });
    }
    // Le canal réservé : les mêmes dépendances, les verbes de l'humain.
    let human: Promise<void> = Promise.resolve();
    if (args.human !== null) {
      human = serveChannel({
        tickets, problems, mirrorWaits: () => lastMirrorWaits, log: (line) => console.log(`[orchestrator] human: ${line}`), briefs: args.briefs, host, notebook, consolidation,
        // Le compte des pannes gardé sur le ticket d'abord (T-138), puis les attentes en mémoire : un tour qui passe entre les deux ne remet rien de côté.
        retry: async (id) => (await resetLost(tickets, id)) + clearWaits(refusals, why, id, unreturned, errors),
        // Sous les 10 s du client du canal réservé.
        ...(studioDemand && { studioSync: () => studioDemand.request(STUDIO_SYNC_WAIT_MS) }),
        ...(studioDemand && args.briefs !== null && { briefColumns: briefColumnsOf(args.studio!, join(args.state, "studio-briefs.json"), STUDIO_SYNC_WAIT_MS) }),
      }, { path: args.human, group: null, verbs: "human" }, stopChannel.signal);
      human.catch((e) => {
        // Quitter une fois la ligne écrite : process.exit() n'attend pas un journal lent.
        process.stderr.write(`[orchestrator] fatal: reserved channel: ${e instanceof Error ? e.message : String(e)}\n`, () => process.exit(1));
      });
    }
    // Les problèmes du tour précédent : une ligne identique n'est imprimée
    // qu'une fois, jusqu'à ce que l'ensemble change.
    let previous = new Set<string>();
    // Depuis quand chaque mission tenue n'annonce aucun état de session.
    const silent = new Map<string, number>();
    // T-12 : quand chaque ticket qui en attend d'autres les a vus tous `done`.
    const satisfied = new Map<string, number>();
    // Depuis quand chaque mission tenue a une session `working`.
    const working = new Map<string, number>();
    // Une tâche du Studio : un ticket importé ou exporté sous la config du pont.
    const studioTicket = (ticket: string): boolean => {
      try {
        const { origin } = parseStudioSettings(JSON.parse(readFileSync(args.studio!, "utf8")), "Studio");
        return markdown!.studioTargets(origin).some((t) => t.ticket === ticket);
      } catch {
        return false;
      }
    };
    // Les passages fermés d'un tour sont lus à côté de la boucle, un tour après l'autre :
    // ni la lecture d'une session ni le Studio ne retardent le tour suivant.
    let reporting: Promise<void> = Promise.resolve();
    while (!stopping) {
      if (!converted) {
        try {
          const n = await convertAllPending(tickets, notebook);
          converted = true;
          if (n > 0) console.log(`[orchestrator] notebook: ${n} entries from pending follow-up proposals`);
        } catch (e) {
          console.log(`[orchestrator] notebook: conversion of pending proposals will be retried: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      const r = await tick({ tickets, host, cursor, notebook, consolidation, refusals, why, silent, working, unreturned, errors, idle, qaStopping, settled, mergeChecked, ciBusy, prep, health, satisfied, briefs: args.briefs, ...(pause && { paused: () => pause.paused(), begun }) });
      lastProblems = r.problems;
      lastMirrorWaits = new Map(r.mirrorWaits.map((w) => [w.ticket, w.text]));
      for (const a of r.assigned) console.log(`[orchestrator] assigned ${a.subtask} to ${a.executor}`);
      for (const s of r.completed) console.log(`[orchestrator] completed ${s}`);
      for (const s of r.recovered) console.log(`[orchestrator] recovered ${s}`);
      for (const q of r.qa) console.log(`[orchestrator] qa ${q.ticket}: ${q.verdict}`);
      if (agentRuns && r.closedRuns.length > 0) {
        const closed = r.closedRuns;
        reporting = reporting
          .then(() => captureAgentRuns(host, agentRuns, closed, studioTicket, (line) => console.log(`[orchestrator] studio agent runs: ${line}`), journey ?? undefined))
          .catch(() => {});
      }
      const now = new Set(r.problems.map(problemText));
      for (const p of now) if (!previous.has(p)) console.log(`[orchestrator] problem: ${p}`);
      previous = now;
      await sleep(args.pollSeconds * 1000);
    }
    await channel;
    await human;
    await studio;
    await reporting;
    return 0;
  } catch (e) {
    console.error(`[orchestrator] fatal: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

// `import.meta.main` n'existe pas dans toutes les versions de Node (VM, image).
const isMain = import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) process.exitCode = await main();
