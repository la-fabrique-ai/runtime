// Verbe → handler : chacun, la fonction d'aujourd'hui déplacée derrière la table.
import { PROTOCOL } from "../../../shared/src/workstation-api/envelope.ts";
import { hostUptimeMs } from "../services/sessions/pilot-deadline.ts";
import { VERBS } from "../../../shared/src/workstation-api/verbs.ts";
import type { Handlers } from "./server.ts";
import { actionsOf } from "./actions.ts";
import { readBriefSets, readBrief, readProjectVerb, readRevision, readStatus, readTicket, readTickets } from "./reads.ts";
import { gesture } from "./ticket-workflow.ts";
import { pilotMessages, pilotOpen, pilotSend, pilotStart } from "./pilot.ts";
import { readAgents, writeAgents } from "./agents.ts";
import { readLaunch, writeLaunch } from "./launch.ts";
import { abandonExecutorBranch, readExecutorBranch } from "./executors.ts";

// Ce que rend hello : ni projet ni état, seulement ce que ce forge sait de lui-même.
export const helloData = (commit: string | null) => ({ protocol: PROTOCOL as 1, commit, verbs: Object.keys(VERBS) });

const expiresAt = (deadline: number) => hostUptimeMs() + (deadline - Date.now()) - 5_000;

export const HANDLERS: Handlers = {
  // Le serveur répond à hello lui-même, avec le commit de la release, sans projet.
  "hello": async () => helloData(null),
  "status": (ctx, p) => readStatus(ctx, p),
  "tickets.list": (ctx, p, params) => readTickets(ctx, p, params),
  "ticket.read": async (ctx, p, params) => {
    const data = await readTicket(ctx, p, params);
    return { ...data, actions: actionsOf(data) };
  },
  "ticket.revision": (ctx, _p, params) => readRevision(ctx, params),
  "brief.read": async (_ctx, p, params) => readBrief(p, params),
  "briefs.list": async (_ctx, p) => readBriefSets(p),
  "project.read": (ctx) => readProjectVerb(ctx),
  // Le clone d'un exécuteur : ce qu'il porte, et l'abandon de sa branche (irréversible, sur la pointe lue).
  "executor.branch": (ctx, p, params) => readExecutorBranch(ctx, p, params),
  "executor.abandon": (ctx, p, params) => abandonExecutorBranch(ctx, p, params),
  // Chaque geste : son op au canal réservé, ses paramètres comme champs.
  "ticket.new": (ctx, p, params, by, deadline) => gesture(ctx, p, "new", params, by, { deadline }),
  "ticket.prepare": (ctx, p, params, by, deadline) => gesture(ctx, p, "prepare", params, by, { deadline }),
  "ticket.note": (ctx, p, params, by, deadline) => gesture(ctx, p, "note", params, by, { deadline }),
  "ticket.tell": (ctx, p, params, by, deadline) => gesture(ctx, p, "tell", params, by, { deadline }),
  "ticket.spec-request": (ctx, p, params, by, deadline) => gesture(ctx, p, "spec-request", params, by, { deadline }),
  "ticket.request-change": (ctx, p, params, by, deadline) => gesture(ctx, p, "request-change", params, by, { deadline }),
  "ticket.approve": (ctx, p, params, by, deadline) => gesture(ctx, p, "approve", params, by, { deadline }),
  "ticket.cancel": (ctx, p, params, by, deadline) => gesture(ctx, p, "cancel", params, by, { deadline }),
  "ticket.depends-add": (ctx, p, params, by, deadline) => gesture(ctx, p, "depends-add", params, by, { deadline }),
  "ticket.depends-remove": (ctx, p, params, by, deadline) => gesture(ctx, p, "depends-remove", params, by, { deadline }),
  "ticket.priority": (ctx, p, params, by, deadline) => gesture(ctx, p, "priority", params, by, { deadline }),
  "ticket.retry": (ctx, p, params, by, deadline) => gesture(ctx, p, "retry", params, by, { deadline }),
  "request.answer": (ctx, p, params, by, deadline) => gesture(ctx, p, "answer", params, by, { deadline }),
  // Le Pilote : son délai sur l'horloge de l'hôte, 5 s avant la fin du budget, pour
  // que la réponse parte avant le timeout du serveur.
  "pilot.messages": (ctx) => pilotMessages(ctx),
  "pilot.send": (ctx, _p, params, _by, deadline) => pilotSend(ctx, params, expiresAt(deadline)),
  "pilot.start": (ctx, p, params, _by, deadline) => pilotStart(ctx, p, params, expiresAt(deadline)),
  "pilot.open": (ctx, p, params, _by, deadline) => pilotOpen(ctx, p, params, expiresAt(deadline)),
  // Les réglages des agents.
  "agents.read": (ctx, _p, params) => readAgents(ctx, params),
  "agents.write": (ctx, _p, params) => writeAgents(ctx, params),
  // La liste de lancement du projet.
  "launch.read": () => readLaunch(),
  "launch.write": (_ctx, _p, params) => writeLaunch(params),
};
