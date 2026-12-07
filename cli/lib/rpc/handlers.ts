// Verbe → handler. Les tâches suivantes du plan remplacent chaque bouchon par la
// fonction d'aujourd'hui, déplacée derrière la table.
import { PROTOCOL, RpcError } from "../protocol/envelope.ts";
import { VERBS, type VerbName } from "../protocol/verbs.ts";
import type { Handler, Handlers } from "./server.ts";
import { actionsOf } from "./actions.ts";
import { readBrief, readRevision, readStatus, readTicket, readTickets } from "./reads.ts";

// Ce que rend hello : ni projet ni état, seulement ce que ce forge sait de lui-même.
export const helloData = (commit: string | null) => ({ protocol: PROTOCOL as 1, commit, verbs: Object.keys(VERBS) });

const stub = <V extends VerbName>(verb: V): Handler<V> => async () => {
  throw new RpcError("internal", `${verb} is not implemented yet`);
};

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
  "ticket.new": stub("ticket.new"),
  "ticket.prepare": stub("ticket.prepare"),
  "ticket.note": stub("ticket.note"),
  "ticket.tell": stub("ticket.tell"),
  "ticket.spec-request": stub("ticket.spec-request"),
  "ticket.request-change": stub("ticket.request-change"),
  "ticket.approve": stub("ticket.approve"),
  "ticket.cancel": stub("ticket.cancel"),
  "ticket.retry": stub("ticket.retry"),
  "request.answer": stub("request.answer"),
  "pilot.messages": stub("pilot.messages"),
  "pilot.send": stub("pilot.send"),
  "pilot.start": stub("pilot.start"),
  "pilot.open": stub("pilot.open"),
};
