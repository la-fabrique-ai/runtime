// La pause de la squad (Squad IA V2 du Studio) : mise en pause dans le Studio, elle empêche
// l'orchestrateur de démarrer un nouveau ticket ; un ticket déjà commencé continue.
//
// La boucle du Studio lit `paused` dans `GET /api/v1/backlogs/{backlog}/squad` et garde la
// réponse dans l'état de l'orchestrateur : après un redémarrage, la dernière lecture vaut
// jusqu'à la suivante. Sans aucune lecture encore (premier démarrage), la squad compte
// comme en pause : aucun ticket ne démarre avant de savoir. Une lecture qui échoue garde
// l'état connu, un 404 (backlog renommé ou supprimé) aussi, avec un problème : « pas de pause »
// ne se déduit que d'une réponse qui le dit, jamais d'une erreur.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { StudioSettings } from "../../../../shared/src/ticket/studio-source.ts";
import type { ImportResult } from "./bridge.ts";
import { backlogNotFound } from "./backlog-issue.ts";
import { object, readStudioCredential, StudioError, studioRequest } from "../../../../shared/src/studio-http.ts";

export class SquadPause {
  readonly file: string;
  private value: boolean;
  private known = false;
  constructor(file: string) {
    this.file = file;
    try {
      this.value = object(JSON.parse(readFileSync(file, "utf8"))).paused === true;
      this.known = true;
    } catch {
      this.value = false;
    }
  }

  paused(): boolean {
    return this.value || !this.known;
  }

  set(paused: boolean): void {
    if (this.known && paused === this.value) return;
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = join(dirname(this.file), `.squad-pause.tmp-${randomUUID()}`);
    writeFileSync(tmp, JSON.stringify({ paused }) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(tmp, this.file);
    this.value = paused;
    this.known = true;
  }
}

const POLL_MS = 30_000;

export function createSquadPauseRead(
  settings: StudioSettings, pause: SquadPause, send = fetch,
  log: (line: string) => void = (line) => console.log(`[orchestrator] studio squad: ${line}`),
): (signal?: AbortSignal) => Promise<ImportResult> {
  return async (signal) => {
    let token: string;
    try {
      token = readStudioCredential(settings.credential);
    } catch {
      return { problems: ["Studio squad: cannot read the token file. Run forge team up."], retryAfterMs: POLL_MS };
    }
    try {
      const reply = await studioRequest(new URL(`/api/v1/backlogs/${settings.backlog}/squad`, settings.origin), token, send, signal);
      const paused = object(reply.squad).paused;
      const now = paused !== null && paused !== undefined;
      if (now !== pause.paused()) log(now ? "paused in Le Studio: no new ticket starts" : "resumed in Le Studio");
      pause.set(now);
      return { problems: [], retryAfterMs: POLL_MS };
    } catch (error) {
      const e = error instanceof StudioError ? error : new StudioError("unexpected error. The squad's pause will be read again.");
      if (e.status === 404) return { problems: [`Studio squad: ${backlogNotFound(settings)}`], retryAfterMs: POLL_MS };
      if (e.status === 429) return { problems: [`Studio squad: ${e.message}`], quota: true, retryAfterMs: e.retryAfterMs || 60_000 };
      return { problems: [`Studio squad: ${e.message}`], retryAfterMs: POLL_MS };
    }
  };
}
